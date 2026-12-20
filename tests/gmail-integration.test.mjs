import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

const {
  encryptOAuthToken,
  decryptOAuthToken,
  createGmailOAuthState,
  verifyGmailOAuthState,
} = await import("@/lib/outreach/gmail/crypto");
const {
  GMAIL_REQUIRED_SCOPES,
  buildGmailAuthorizationUrl,
  exchangeGmailAuthCode,
  refreshGmailAccessToken,
  getGmailProfile,
  getGmailSendAsSignature,
  htmlSignatureToPlainText,
  bodyAlreadyContainsSignature,
  buildRawMimeMessage,
  sendGmailMessage,
  extractPlainTextFromGmailPayload,
  listGmailHistoryAddedMessages,
  sanitizeHeaderValue,
} = await import("@/lib/outreach/gmail/client");
const { matchInboundMessageToThread } = await import("@/lib/outreach/gmail/sync");
const { runGmailReplySyncDiagnostic } = await import("@/lib/outreach/gmail/diagnostic");
const { GMAIL_SELF_TEST_SUBJECT, sendGmailSelfTestEmail } = await import(
  "@/lib/outreach/gmail/test-email"
);
const { dispatchApprovedDraft } = await import("@/lib/outreach/executor");
const { resetExecutionSchemaCache } = await import("@/lib/db/schema-capabilities");

const TEST_KEY_HEX = crypto.randomBytes(32).toString("hex");
const ALT_KEY_HEX = crypto.randomBytes(32).toString("hex");

test("AES-256-GCM token encryption round-trips securely and fails closed on tampering", () => {
  const secret = "1//0g_fake_refresh_token_value_for_unit_test";
  const env1 = encryptOAuthToken(secret, TEST_KEY_HEX);
  const env2 = encryptOAuthToken(secret, TEST_KEY_HEX);
  assert.ok(env1.startsWith("v1:"));
  assert.notEqual(env1, env2, "Fresh random IV required per encryption");
  assert.equal(decryptOAuthToken(env1, TEST_KEY_HEX), secret);
  assert.equal(decryptOAuthToken(env2, TEST_KEY_HEX), secret);

  assert.throws(() => decryptOAuthToken(env1, ALT_KEY_HEX));
  assert.throws(() => decryptOAuthToken(`${env1}x`, TEST_KEY_HEX));
  assert.throws(() => encryptOAuthToken(secret, "too-short"));
  assert.throws(() => decryptOAuthToken("plaintext-token", TEST_KEY_HEX));
});

test("OAuth CSRF state signing binds userId, businessId, nonce, and expiry", () => {
  const { state, nonce } = createGmailOAuthState(
    { userId: "admin-1", businessId: "biz-1" },
    { keyOverride: TEST_KEY_HEX, ttlSeconds: 300 },
  );
  const valid = verifyGmailOAuthState(state, nonce, { keyOverride: TEST_KEY_HEX });
  assert.equal(valid?.userId, "admin-1");
  assert.equal(valid?.businessId, "biz-1");

  // Wrong nonce, wrong key, tampered state, or expired state must all fail closed
  assert.equal(verifyGmailOAuthState(state, "wrong-nonce", { keyOverride: TEST_KEY_HEX }), null);
  assert.equal(verifyGmailOAuthState(state, nonce, { keyOverride: ALT_KEY_HEX }), null);
  assert.equal(verifyGmailOAuthState(`${state}a`, nonce, { keyOverride: TEST_KEY_HEX }), null);

  const expired = createGmailOAuthState(
    { userId: "admin-1", businessId: "biz-1" },
    { keyOverride: TEST_KEY_HEX, ttlSeconds: -10 },
  );
  assert.equal(verifyGmailOAuthState(expired.state, expired.nonce, { keyOverride: TEST_KEY_HEX }), null);
});

test("Gmail OAuth URL requests minimum necessary scopes with offline refresh access", () => {
  assert.deepEqual([...GMAIL_REQUIRED_SCOPES], [
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/gmail.readonly",
  ]);
  const url = new URL(
    buildGmailAuthorizationUrl({
      clientId: "client-id.apps.googleusercontent.com",
      redirectUri: "https://sales-agent-ochre-omega.vercel.app/api/integrations/gmail/callback",
      state: "signed-state",
      loginHint: "info.clientweb@gmail.com",
    }),
  );
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("include_granted_scopes"), "false");
  assert.equal(url.searchParams.get("login_hint"), "info.clientweb@gmail.com");
  assert.equal(url.searchParams.get("scope"), GMAIL_REQUIRED_SCOPES.join(" "));
});

test("OAuth token exchange, refresh revocation detection, and profile email check", async () => {
  const ex = await exchangeGmailAuthCode({
    code: "auth-code",
    clientId: "cid",
    clientSecret: "csec",
    redirectUri: "https://app.example/cb",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          access_token: "acc-1",
          refresh_token: "ref-1",
          expires_in: 3600,
          scope: GMAIL_REQUIRED_SCOPES.join(" "),
        }),
        { status: 200 },
      ),
  });
  assert.equal(ex.ok, true);
  assert.equal(ex.tokens.refreshToken, "ref-1");

  const revoked = await refreshGmailAccessToken({
    refreshToken: "old-ref",
    clientId: "cid",
    clientSecret: "csec",
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
  });
  assert.equal(revoked.ok, false);
  assert.equal(revoked.revoked, true);

  const profile = await getGmailProfile("acc-1", async () =>
    new Response(JSON.stringify({ emailAddress: "Info.ClientWeb@gmail.com", historyId: "9988" }), {
      status: 200,
    }),
  );
  assert.equal(profile.ok, true);
  assert.equal(profile.emailAddress, "info.clientweb@gmail.com");
  assert.equal(profile.historyId, "9988");
});

test("MIME builder prevents header injection, encodes UTF-8 subjects, and adds threading/unsubscribe headers", () => {
  assert.equal(sanitizeHeaderValue("Hello\r\nBcc: evil@attacker.com"), "Hello Bcc: evil@attacker.com");
  const built = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    fromDisplayName: "ClientWeb Team",
    to: "founder@brand.in",
    subject: "Quick idea — Comet’s WhatsApp\r\nBcc: injected@bad.test",
    body: "Hi Utkarsh,\nWanted to share a quick idea.",
    replyTo: "info.clientweb@gmail.com",
    inReplyTo: "<msg1@mail.gmail.com>",
    references: "<msg1@mail.gmail.com>",
    unsubscribeUrl: "https://sales-agent-ochre-omega.vercel.app/api/unsubscribe?token=abc",
  });
  const decoded = Buffer.from(built.raw, "base64url").toString("utf8");
  assert.equal(built.signatureAppended, false);
  assert.ok(decoded.includes('From: "ClientWeb Team" <info.clientweb@gmail.com>\r\n'));
  assert.ok(decoded.includes("To: founder@brand.in\r\n"));
  assert.ok(decoded.includes("Subject: =?UTF-8?B?"));
  assert.ok(!decoded.includes("\r\nBcc:"));
  assert.ok(decoded.includes("In-Reply-To: <msg1@mail.gmail.com>\r\n"));
  assert.ok(decoded.includes("References: <msg1@mail.gmail.com>\r\n"));
  assert.ok(decoded.includes("List-Unsubscribe: <https://sales-agent-ochre-omega.vercel.app/api/unsubscribe?token=abc>"));
  assert.ok(decoded.includes("List-Unsubscribe-Post: List-Unsubscribe=One-Click"));
});

test("Gmail signature retrieval is read-only, preserves HTML + plain text, and avoids duplicate signatures", async () => {
  const htmlSig = '<div><b>Best regards,</b><br>ClientWeb<br><a href="https://clientweb.example">Visit site</a></div>';
  const plainSig = htmlSignatureToPlainText(htmlSig);
  assert.ok(plainSig.includes("Best regards,"));
  assert.ok(plainSig.includes("ClientWeb"));
  assert.ok(plainSig.includes("Visit site (https://clientweb.example)"));

  let methodUsed = null;
  const sigRes = await getGmailSendAsSignature("tok", "info.clientweb@gmail.com", async (url, init) => {
    methodUsed = init?.method;
    assert.ok(String(url).includes("/settings/sendAs/info.clientweb%40gmail.com"));
    return new Response(
      JSON.stringify({
        sendAsEmail: "info.clientweb@gmail.com",
        displayName: "ClientWeb",
        signature: htmlSig,
        isPrimary: true,
      }),
      { status: 200 },
    );
  });
  assert.equal(methodUsed, "GET", "Must never modify Gmail signature settings");
  assert.equal(sigRes.ok, true);
  assert.equal(sigRes.signature.htmlSignature, htmlSig);
  assert.equal(sigRes.signature.displayName, "ClientWeb");

  // Multipart HTML + plain-text MIME output with signature appended once
  const mp = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    to: "founder@brand.in",
    subject: "Hello",
    body: "Hi <script>alert(1)</script> team",
    htmlSignature: htmlSig,
    plainSignature: plainSig,
  });
  assert.equal(mp.signatureAppended, true);
  const mpText = Buffer.from(mp.raw, "base64url").toString("utf8");
  assert.ok(mpText.includes("Content-Type: multipart/alternative;"));
  assert.ok(mpText.includes("Content-Type: text/plain; charset=UTF-8"));
  assert.ok(mpText.includes("Content-Type: text/html; charset=UTF-8"));
  assert.ok(mpText.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "Body HTML must be escaped");
  assert.ok(mpText.includes(htmlSig), "Exact Gmail HTML signature must be preserved");
  assert.ok(mpText.includes("-- \r\nBest regards,"), "Plain-text signature delimiter expected");

  // Duplicate signature prevention in follow-ups/replies
  const alreadySignedBody = "Thanks for replying!\n\nBest regards,\nClientWeb\nVisit site (https://clientweb.example)";
  assert.equal(bodyAlreadyContainsSignature(alreadySignedBody, plainSig, htmlSig), true);
  const deduped = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    to: "founder@brand.in",
    subject: "Re: Hello",
    body: alreadySignedBody,
    htmlSignature: htmlSig,
    plainSignature: plainSig,
  });
  assert.equal(deduped.signatureAppended, false);
});

test("Isolated reply-sync diagnostic verifies History API and detects replies on test thread without DB side effects", async () => {
  // Reject malformed thread ID
  const bad = await runGmailReplySyncDiagnostic({
    businessId: "biz-1",
    adminUserId: "admin-1",
    testThreadId: "../../evil?x=1",
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.threadLookupStatus, "invalid_id");

  const diag = await runGmailReplySyncDiagnostic({
    businessId: "biz-1",
    adminUserId: "admin-1",
    testThreadId: "thr_self_test_1",
    tokenGetterFn: async () => ({
      ok: true,
      accessToken: "fake-acc",
      gmailAddress: "info.clientweb@gmail.com",
      lastHistoryId: "2723",
      connection: {
        id: "gc-1",
        business_id: "biz-1",
        gmail_address: "info.clientweb@gmail.com",
        last_history_id: "2723",
      },
    }),
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.endsWith("/profile")) {
        return new Response(JSON.stringify({ emailAddress: "info.clientweb@gmail.com", historyId: "2740" }), { status: 200 });
      }
      if (u.includes("/history?")) {
        return new Response(
          JSON.stringify({
            historyId: "2740",
            history: [{ messagesAdded: [{ message: { id: "gm_reply_2" } }] }],
          }),
          { status: 200 },
        );
      }
      if (u.includes("/threads/thr_self_test_1")) {
        return new Response(
          JSON.stringify({
            id: "thr_self_test_1",
            messages: [
              {
                id: "gm_self_1",
                threadId: "thr_self_test_1",
                labelIds: ["SENT"],
                payload: { headers: [{ name: "From", value: "info.clientweb@gmail.com" }] },
              },
              {
                id: "gm_reply_2",
                threadId: "thr_self_test_1",
                labelIds: ["INBOX"],
                internalDate: String(Date.now()),
                payload: {
                  headers: [
                    { name: "From", value: "Shubham <owner@example.com>" },
                    { name: "Subject", value: "Re: SalesAgent Gmail Integration Test" },
                  ],
                  mimeType: "text/plain",
                  body: {
                    data: Buffer.from("Got the test email!\n\nOn Sun wrote:\n> old", "utf8").toString("base64url"),
                  },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 404 });
    },
  });

  assert.equal(diag.ok, true);
  assert.equal(diag.historyApiStatus, "ok");
  assert.equal(diag.historyAddedMessageCount, 1);
  assert.equal(diag.storedHistoryId, "2723");
  assert.equal(diag.currentProfileHistoryId, "2740");
  assert.equal(diag.threadLookupStatus, "found");
  assert.equal(diag.totalMessagesInThread, 2);
  assert.equal(diag.inboundRepliesDetected, true);
  assert.equal(diag.replies.length, 1);
  assert.equal(diag.replies[0].from, "owner@example.com");
  assert.equal(diag.replies[0].snippet, "Got the test email!");
  assert.equal(diag.sideEffects, "none_read_only");
});

test("sendGmailMessage captures messageId/threadId/Message-ID and retries transient 429", async () => {
  let sendAttempts = 0;
  const result = await sendGmailMessage({
    accessToken: "acc",
    from: "info.clientweb@gmail.com",
    to: "care@brand.in",
    subject: "Hello",
    text: "Body text",
    threadId: "thr_prev",
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.endsWith("/messages/send")) {
        sendAttempts++;
        if (sendAttempts === 1) return new Response("rate limit", { status: 429 });
        return new Response(JSON.stringify({ id: "gm_123", threadId: "thr_prev" }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          payload: { headers: [{ name: "Message-ID", value: "<rfc-123@mail.gmail.com>" }] },
        }),
        { status: 200 },
      );
    },
  });
  assert.equal(sendAttempts, 2);
  assert.equal(result.ok, true);
  assert.equal(result.messageId, "gm_123");
  assert.equal(result.threadId, "thr_prev");
  assert.equal(result.rfcMessageId, "<rfc-123@mail.gmail.com>");

  const badEmail = await sendGmailMessage({
    accessToken: "acc",
    from: "info.clientweb@gmail.com",
    to: "not-an-email",
    subject: "x",
    text: "y",
  });
  assert.equal(badEmail.ok, false);
  assert.equal(badEmail.errorCode, "invalid_recipient");
});

test("Reply matching accurately links campaign replies and skips self-sent or unrelated mail", () => {
  const outbound = [
    {
      id: "t-row-1",
      business_id: "biz-1",
      campaign_id: "camp-1",
      prospect_id: "pros-1",
      gmail_message_id: "gm_out_1",
      gmail_thread_id: "thr_1",
      rfc_message_id: "<orig-1@mail.gmail.com>",
      sender_email: "info.clientweb@gmail.com",
      recipient_email: "founder@comet.in",
      subject: "Quick thought on Comet WhatsApp support",
    },
  ];

  // Match by threadId
  assert.equal(
    matchInboundMessageToThread(
      {
        id: "gm_in_1",
        threadId: "thr_1",
        labelIds: ["INBOX"],
        payload: { headers: [{ name: "From", value: "Utkarsh <founder@comet.in>" }] },
      },
      "info.clientweb@gmail.com",
      outbound,
    )?.matchReason,
    "thread_id",
  );

  // Match by In-Reply-To even if threadId changed
  assert.equal(
    matchInboundMessageToThread(
      {
        id: "gm_in_2",
        threadId: "thr_other",
        labelIds: ["INBOX"],
        payload: {
          headers: [
            { name: "From", value: "founder@comet.in" },
            { name: "In-Reply-To", value: "<orig-1@mail.gmail.com>" },
          ],
        },
      },
      "info.clientweb@gmail.com",
      outbound,
    )?.matchReason,
    "in_reply_to",
  );

  // Skip self-sent messages
  assert.equal(
    matchInboundMessageToThread(
      {
        id: "gm_self",
        threadId: "thr_1",
        labelIds: ["SENT"],
        payload: { headers: [{ name: "From", value: "info.clientweb@gmail.com" }] },
      },
      "info.clientweb@gmail.com",
      outbound,
    ),
    null,
  );

  // Skip unrelated newsletter mail
  assert.equal(
    matchInboundMessageToThread(
      {
        id: "gm_news",
        threadId: "thr_unrelated",
        labelIds: ["INBOX"],
        payload: {
          headers: [
            { name: "From", value: "news@other.com" },
            { name: "Subject", value: "Weekly digest" },
          ],
        },
      },
      "info.clientweb@gmail.com",
      outbound,
    ),
    null,
  );
});

test("Plain-text MIME extractor strips quoted replies and History API handles 404 expiry", async () => {
  const body = "Sounds good! Can we talk Tuesday?\r\n\r\nOn Mon, Dec 20, 2026 at 10:00 AM ClientWeb wrote:\r\n> Original pitch";
  const extracted = extractPlainTextFromGmailPayload({
    mimeType: "multipart/alternative",
    parts: [
      {
        mimeType: "text/plain",
        body: { data: Buffer.from(body, "utf8").toString("base64url") },
      },
    ],
  });
  assert.equal(extracted, "Sounds good! Can we talk Tuesday?");

  const expired = await listGmailHistoryAddedMessages({
    accessToken: "acc",
    startHistoryId: "100",
    fetchImpl: async () => new Response("not found", { status: 404 }),
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.historyExpired, true);
});

function buildFakeSupabase(initial) {
  const state = {
    draft: { ...initial.draft },
    prospect: { ...initial.prospect },
    dm: initial.dm ? { ...initial.dm } : null,
    gmailThreads: [...(initial.gmailThreads ?? [])],
    activities: [],
    followups: [],
  };
  const makeQuery = (table) => {
    const filters = [];
    const chain = {
      select: () => chain,
      eq: (k, v) => { filters.push([k, v]); return chain; },
      in: (k, arr) => { filters.push([k, arr]); return chain; },
      order: () => chain,
      limit: () => chain,
      insert: (row) => {
        if (table === "sales_gmail_threads") state.gmailThreads.push(row);
        if (table === "sales_activities") state.activities.push(row);
        if (table === "sales_followups") state.followups.push(row);
        return Promise.resolve({ error: null });
      },
      upsert: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      update: (patch) => {
        if (table === "sales_outreach_drafts") Object.assign(state.draft, patch);
        if (table === "sales_prospects") Object.assign(state.prospect, patch);
        return chain;
      },
      then: (resolve) => resolve({ data: table === "sales_followups" ? state.followups : [], error: null }),
      maybeSingle: async () => {
        if (table === "sales_outreach_drafts") return { data: state.draft, error: null };
        if (table === "sales_prospects") return { data: state.prospect, error: null };
        if (table === "sales_decision_makers") return { data: state.dm, error: null };
        if (table === "sales_gmail_threads") {
          const idem = filters.find(([k]) => k === "idempotency_key")?.[1];
          const found = idem
            ? state.gmailThreads.find((t) => t.idempotency_key === idem)
            : state.gmailThreads[0];
          return { data: found ?? null, error: null };
        }
        if (table === "sales_suppression_list") {
          return { data: null, error: null };
        }
        return { data: null, error: { code: "42P01", message: "relation does not exist" } };
      },
    };
    return chain;
  };
  return {
    state,
    client: { from: (t) => makeQuery(t) },
  };
}

test("dispatchApprovedDraft supports Gmail, Resend coexistence, follow-up threading, duplicate & suppression guards", async () => {
  resetExecutionSchemaCache();

  // 1. Unapproved draft blocked
  const unapproved = buildFakeSupabase({
    draft: { id: "d1", status: "draft", channel: "email", approach: "business_specific", subject: "Hi", body: "Body", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: null },
  });
  const rUnapp = await dispatchApprovedDraft({
    supabase: unapproved.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d1",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "gmail",
  });
  assert.equal(rUnapp.status, "blocked_unapproved");

  // 2. Duplicate send blocked when draft already copied
  const dup = buildFakeSupabase({
    draft: { id: "d2", status: "copied", channel: "email", approach: "business_specific", subject: "Hi", body: "Body", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: null },
  });
  const rDup = await dispatchApprovedDraft({
    supabase: dup.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d2",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "gmail",
  });
  assert.equal(rDup.status, "duplicate_prevented");

  // 3. Suppressed contact blocked before calling Gmail
  let gmailCalled = false;
  const sup = buildFakeSupabase({
    draft: { id: "d3", status: "approved", channel: "email", approach: "business_specific", subject: "Hi", body: "Body", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: "[SUPPRESSED:unsubscribed] 2026-12-20" },
  });
  const rSup = await dispatchApprovedDraft({
    supabase: sup.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d3",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "gmail",
    gmailSenderFn: async () => { gmailCalled = true; return { ok: true, provider: "gmail", messageId: "m", threadId: "t", rfcMessageId: null }; },
  });
  assert.equal(rSup.status, "suppressed");
  assert.equal(gmailCalled, false);

  // 4. Successful Gmail send records message/thread IDs & marks draft copied
  const okGmail = buildFakeSupabase({
    draft: { id: "d4", status: "approved", channel: "email", approach: "business_specific", subject: "Quick idea", body: "Hello", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: null },
  });
  const rOk = await dispatchApprovedDraft({
    supabase: okGmail.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d4",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "gmail",
    gmailTokenGetterFn: async () => ({
      ok: true,
      accessToken: "tok",
      gmailAddress: "info.clientweb@gmail.com",
      lastHistoryId: "1",
      connection: { id: "gc1", business_id: "b1", gmail_address: "info.clientweb@gmail.com", last_history_id: "1" },
    }),
    gmailSenderFn: async () => ({
      ok: true,
      provider: "gmail",
      messageId: "gm_sent_1",
      threadId: "thr_sent_1",
      rfcMessageId: "<sent-1@mail.gmail.com>",
    }),
  });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.provider, "gmail");
  assert.equal(rOk.providerMessageId, "gm_sent_1");
  assert.equal(rOk.gmailThreadId, "thr_sent_1");
  assert.equal(okGmail.state.draft.status, "copied");
  assert.equal(okGmail.state.activities[0].metadata.gmail_thread_id, "thr_sent_1");

  // 5. Follow-up email auto-threads onto prior Gmail threadId & RFC Message-ID
  let capturedThreadArgs = null;
  const followUp = buildFakeSupabase({
    draft: { id: "d-fu", status: "approved", channel: "email", approach: "follow_up", subject: "Re: Quick idea", body: "Following up!", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: null },
    gmailThreads: [{
      idempotency_key: "sa-b1-d4-v1",
      gmail_message_id: "gm_sent_1",
      gmail_thread_id: "thr_sent_1",
      rfc_message_id: "<sent-1@mail.gmail.com>",
    }],
  });
  const rFu = await dispatchApprovedDraft({
    supabase: followUp.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d-fu",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "gmail",
    gmailTokenGetterFn: async () => ({
      ok: true,
      accessToken: "tok",
      gmailAddress: "info.clientweb@gmail.com",
      lastHistoryId: "1",
      connection: { id: "gc1", business_id: "b1", gmail_address: "info.clientweb@gmail.com", last_history_id: "1" },
    }),
    gmailSenderFn: async (args) => {
      capturedThreadArgs = args;
      return { ok: true, provider: "gmail", messageId: "gm_fu_2", threadId: "thr_sent_1", rfcMessageId: "<fu-2@mail.gmail.com>" };
    },
  });
  assert.equal(rFu.ok, true);
  assert.equal(capturedThreadArgs.threadId, "thr_sent_1");
  assert.equal(capturedThreadArgs.inReplyTo, "<sent-1@mail.gmail.com>");

  // 6. Duplicate send blocked by sales_gmail_threads idempotency key even if draft stayed approved
  const dupIdem = buildFakeSupabase({
    draft: { id: "d4", status: "approved", channel: "email", approach: "business_specific", subject: "Quick idea", body: "Hello", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: null },
    gmailThreads: [{ idempotency_key: "sa-b1-d4-v1", gmail_message_id: "gm_sent_1", gmail_thread_id: "thr_sent_1" }],
  });
  const rDupIdem = await dispatchApprovedDraft({
    supabase: dupIdem.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d4",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "gmail",
  });
  assert.equal(rDupIdem.status, "duplicate_prevented");

  // 7. Resend still works cleanly as selectable alternative
  const okResend = buildFakeSupabase({
    draft: { id: "d5", status: "approved", channel: "email", approach: "business_specific", subject: "Quick idea", body: "Hello", version: 1 },
    prospect: { id: "p1", business_name: "Brand", public_email: "care@brand.in", normalized_domain: "brand.in", notes: null },
  });
  const rResend = await dispatchApprovedDraft({
    supabase: okResend.client,
    businessId: "b1",
    campaignId: "c1",
    prospectId: "p1",
    draftId: "d5",
    actorUserId: "u1",
    mode: "send_email",
    emailProvider: "resend",
    emailSenderFn: async () => ({ ok: true, provider: "resend", messageId: "re_1", status: "sent" }),
  });
  assert.equal(rResend.ok, true);
  assert.equal(rResend.provider, "resend");
  assert.equal(rResend.providerMessageId, "re_1");
});

test("Migration 004 isolates OAuth tokens to service_role and protects threads with RLS", () => {
  const sql = fs.readFileSync(
    path.join(projectRoot, "docs/migrations/004_gmail_integration.sql"),
    "utf8",
  );
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.sales_gmail_connections"));
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.sales_gmail_threads"));
  assert.ok(sql.includes("REVOKE ALL ON TABLE public.sales_gmail_connections FROM PUBLIC, anon, authenticated"));
  assert.ok(sql.includes("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_gmail_connections TO service_role"));
  assert.ok(sql.includes("USING (public.is_sales_admin())"));
  assert.ok(sql.includes("UNIQUE (business_id, idempotency_key)"));
  assert.equal(sql.toLowerCase().includes("drop table"), false);
});

test("Gmail self-test requires confirmation, sends labelled email, and touches zero prospect/campaign/draft/outreach tables", async () => {
  resetExecutionSchemaCache();
  assert.equal(GMAIL_SELF_TEST_SUBJECT, "SalesAgent Gmail Integration Test");

  const touchedTables = [];
  const insertedLogs = [];
  const mockAdmin = {
    from: (table) => {
      touchedTables.push(table);
      const chain = {
        select: () => chain,
        limit: () => Promise.resolve({ data: [], error: null }),
        insert: (row) => {
          if (table === "sales_agent_logs") insertedLogs.push(row);
          return Promise.resolve({ error: null });
        },
      };
      return chain;
    },
  };

  let sendCalled = false;

  // 1. Must reject without explicit confirmation
  const unconfirmed = await sendGmailSelfTestEmail({
    businessId: "biz-1",
    businessName: "ClientWeb",
    adminUserId: "admin-1",
    adminEmail: "owner@example.com",
    recipientEmail: "owner@example.com",
    confirmed: false,
    adminSupabaseOverride: mockAdmin,
    gmailSenderFn: async () => {
      sendCalled = true;
      return { ok: true, provider: "gmail", messageId: "m", threadId: "t", rfcMessageId: null };
    },
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.errorCode, "confirmation_required");
  assert.equal(sendCalled, false);

  // 2. Must reject invalid recipient email
  const badRecipient = await sendGmailSelfTestEmail({
    businessId: "biz-1",
    adminUserId: "admin-1",
    adminEmail: "owner@example.com",
    recipientEmail: "not-an-email",
    confirmed: true,
    adminSupabaseOverride: mockAdmin,
    gmailSenderFn: async () => {
      sendCalled = true;
      return { ok: true, provider: "gmail", messageId: "m", threadId: "t", rfcMessageId: null };
    },
  });
  assert.equal(badRecipient.ok, false);
  assert.equal(badRecipient.errorCode, "invalid_recipient");
  assert.equal(sendCalled, false);

  // 3. Confirmed valid self-test sends exact subject and writes ONLY neutral agent log (null campaign_id & prospect_id)
  let sentPayload = null;
  const ok = await sendGmailSelfTestEmail({
    businessId: "biz-1",
    businessName: "ClientWeb",
    adminUserId: "admin-1",
    adminEmail: "owner@example.com",
    recipientEmail: "Owner@Example.com",
    confirmed: true,
    adminSupabaseOverride: mockAdmin,
    tokenGetterFn: async () => ({
      ok: true,
      accessToken: "fake-acc",
      gmailAddress: "info.clientweb@gmail.com",
      lastHistoryId: "100",
      connection: {
        id: "gc-1",
        business_id: "biz-1",
        gmail_address: "info.clientweb@gmail.com",
        last_history_id: "100",
      },
    }),
    gmailSenderFn: async (args) => {
      sentPayload = args;
      return {
        ok: true,
        provider: "gmail",
        messageId: "gm_test_1",
        threadId: "thr_test_1",
        rfcMessageId: "<test-1@mail.gmail.com>",
        signatureAppended: true,
      };
    },
    signatureGetterFn: async () => ({
      ok: true,
      signature: {
        sendAsEmail: "info.clientweb@gmail.com",
        displayName: "ClientWeb",
        htmlSignature: "<div><b>ClientWeb</b></div>",
        plainTextSignature: "ClientWeb",
        isPrimary: true,
      },
    }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.signatureApplied, true);
  assert.equal(sentPayload.htmlSignature, "<div><b>ClientWeb</b></div>");
  assert.equal(ok.subject, "SalesAgent Gmail Integration Test");
  assert.equal(ok.recipient, "owner@example.com");
  assert.equal(ok.sender, "info.clientweb@gmail.com");
  assert.equal(ok.gmailMessageId, "gm_test_1");
  assert.equal(ok.gmailThreadId, "thr_test_1");
  assert.equal(ok.auditRecorded, "agent_logs");
  assert.equal(sentPayload.subject, "SalesAgent Gmail Integration Test");
  assert.ok(sentPayload.text.includes("automated self-test email"));
  assert.ok(sentPayload.text.includes("did not read, modify, or create any prospect"));

  // Ensure ZERO writes/reads to prospect, campaign, draft, outreach, activity, or thread tables
  const forbiddenMutated = [
    "sales_prospects",
    "sales_campaigns",
    "sales_outreach_drafts",
    "sales_activities",
    "sales_followups",
    "sales_outreach_events",
  ];
  for (const tbl of forbiddenMutated) {
    assert.equal(touchedTables.includes(tbl), false, `Self-test must not touch ${tbl}`);
  }
  assert.equal(insertedLogs.length, 1);
  assert.equal(insertedLogs[0].campaign_id, null);
  assert.equal(insertedLogs[0].prospect_id, null);
  assert.equal(insertedLogs[0].agent_type, "gmail_self_test");
  assert.equal(JSON.stringify(insertedLogs[0]).includes("fake-acc"), false, "Never log access token");

  // 4. Handles send error cleanly
  const failed = await sendGmailSelfTestEmail({
    businessId: "biz-1",
    adminUserId: "admin-1",
    adminEmail: "owner@example.com",
    recipientEmail: "owner@example.com",
    confirmed: true,
    adminSupabaseOverride: mockAdmin,
    tokenGetterFn: async () => ({
      ok: true,
      accessToken: "fake-acc",
      gmailAddress: "info.clientweb@gmail.com",
      lastHistoryId: "100",
      connection: {
        id: "gc-1",
        business_id: "biz-1",
        gmail_address: "info.clientweb@gmail.com",
        last_history_id: "100",
      },
    }),
    gmailSenderFn: async () => ({
      ok: false,
      provider: "gmail",
      errorCode: "rate_limited",
      message: "Gmail API rate limit reached.",
      retryable: true,
    }),
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.errorCode, "send_failed");
});
