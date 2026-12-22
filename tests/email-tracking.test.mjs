import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const {
  TRACKING_PIXEL_GIF,
  buildTrackedHtmlEmailBody,
  classifyTrackingRequest,
  createTrackingToken,
  detectGmailBounceDsn,
  recordEmailTrackingEvent,
  resolveTrackingSigningSecret,
  validateSafeTrackingRedirectUrl,
  verifyTrackingToken,
} = await import("../src/lib/outreach/tracking.ts");
const { buildEmailTrackingSummaries } = await import(
  "../src/lib/outreach/tracking-summary.ts"
);
const { buildRawMimeMessage } = await import("../src/lib/outreach/gmail/client.ts");
const { dispatchApprovedDraft } = await import("../src/lib/outreach/executor.ts");
const { isPublicPath } = await import("../src/lib/supabase/proxy.ts");
const { resetExecutionSchemaCache } = await import("../src/lib/db/schema-capabilities.ts");

const SECRET = "test-tracking-secret-key-with-plenty-of-entropy-123456";
const ORIGIN = "https://sales-agent-ochre-omega.vercel.app";
const BIZ = "11111111-1111-4111-8111-111111111111";
const CAMP = "22222222-2222-4222-8222-222222222222";
const PROSP = "33333333-3333-4333-8333-333333333333";
const DRAFT = "44444444-4444-4444-8444-444444444444";

test("Signed open and click tracking tokens round-trip, enforce kind, expiry, and reject tampering", () => {
  const now = 1_750_000_000;
  const openToken = createTrackingToken(
    { k: "o", tid: "trk-1", bid: BIZ, cid: CAMP, pid: PROSP, did: DRAFT, iat: now },
    { secretOverride: SECRET, ttlDays: 30 },
  );
  assert.ok(openToken);
  const verifiedOpen = verifyTrackingToken(openToken, "o", {
    secretOverride: SECRET,
    nowUnix: now + 60,
  });
  assert.ok(verifiedOpen);
  assert.equal(verifiedOpen.tid, "trk-1");
  assert.equal(verifiedOpen.bid, BIZ);
  assert.equal(verifyTrackingToken(openToken, "c", { secretOverride: SECRET, nowUnix: now + 60 }), null);
  assert.equal(verifyTrackingToken(openToken + "x", "o", { secretOverride: SECRET, nowUnix: now + 60 }), null);
  assert.equal(
    verifyTrackingToken(openToken, "o", { secretOverride: SECRET, nowUnix: now + 31 * 86_400 }),
    null,
  );

  const clickToken = createTrackingToken(
    {
      k: "c",
      tid: "trk-1",
      bid: BIZ,
      cid: CAMP,
      pid: PROSP,
      did: DRAFT,
      u: "https://clientweb.in/demo",
      iat: now,
    },
    { secretOverride: SECRET },
  );
  assert.ok(clickToken);
  const verifiedClick = verifyTrackingToken(clickToken, "c", {
    secretOverride: SECRET,
    nowUnix: now + 60,
  });
  assert.equal(verifiedClick?.u, "https://clientweb.in/demo");
  assert.ok(verifiedClick?.lid);
});

test("Open-redirect guard blocks dangerous, internal, unsubscribe, and tracking URLs", () => {
  assert.equal(validateSafeTrackingRedirectUrl("https://clientweb.in/case-study"), "https://clientweb.in/case-study");
  assert.equal(validateSafeTrackingRedirectUrl("javascript:alert(1)"), null);
  assert.equal(validateSafeTrackingRedirectUrl("data:text/html,<script>x</script>"), null);
  assert.equal(validateSafeTrackingRedirectUrl("http://localhost:3000/secret"), null);
  assert.equal(validateSafeTrackingRedirectUrl("http://127.0.0.1/admin"), null);
  assert.equal(validateSafeTrackingRedirectUrl("http://169.254.169.254/latest/meta-data"), null);
  assert.equal(validateSafeTrackingRedirectUrl("https://user:pass@example.com/"), null);
  assert.equal(validateSafeTrackingRedirectUrl("https://sales-agent-ochre-omega.vercel.app/api/unsubscribe?token=abc"), null);
  assert.equal(validateSafeTrackingRedirectUrl("https://sales-agent-ochre-omega.vercel.app/api/track/open?t=abc"), null);
});

test("Tracked HTML body wraps body links, preserves signature & plain text, and embeds 1x1 pixel", () => {
  const plainBody = "Hi Priya,\n\nSee how we help at https://clientweb.in/demo.\n\nBest,\nShubham";
  const unsubUrl = `${ORIGIN}/api/unsubscribe?token=tok123`;
  const tracked = buildTrackedHtmlEmailBody({
    plainBody,
    context: { trackingId: "trk-abc", businessId: BIZ, campaignId: CAMP, prospectId: PROSP, draftId: DRAFT, sentAtUnix: 1_750_000_000 },
    originOverride: ORIGIN,
    secretOverride: SECRET,
  });
  assert.equal(tracked.trackingEnabled, true);
  assert.equal(tracked.linksTracked, 1);
  assert.ok(tracked.pixelUrl?.startsWith(`${ORIGIN}/api/track/open?t=`));
  assert.ok(tracked.htmlBody.includes(`${ORIGIN}/api/track/click?t=`));

  const sigHtml = `<p><strong>Shubham</strong> | <a href="https://clientweb.in">ClientWeb</a></p>`;
  const built = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    to: "priya@example.com",
    subject: "Quick idea",
    body: plainBody,
    htmlBody: tracked.htmlBody,
    htmlSignature: sigHtml,
    unsubscribeUrl: unsubUrl,
    trackingPixelUrl: tracked.pixelUrl,
  });
  assert.equal(built.signatureAppended, true);
  const decoded = Buffer.from(built.raw, "base64url").toString("utf8");
  assert.ok(decoded.includes("multipart/alternative"));
  // Plain-text part stays clean with original URL (no click redirect wrapper)
  assert.ok(decoded.includes("https://clientweb.in/demo."));
  assert.ok(decoded.includes(sigHtml));
  // Unsubscribe URL is NEVER wrapped in click tracking
  assert.ok(decoded.includes(`href="${unsubUrl}"`));
  assert.ok(decoded.includes(`width="1" height="1"`));
  assert.equal(TRACKING_PIXEL_GIF.slice(0, 6).toString("ascii"), "GIF89a");
});

test("classifyTrackingRequest separates Apple MPP, image proxies, scanners, immediate prefetch, and likely-human hits", () => {
  const sentAt = 1_750_000_000;

  const apple = classifyTrackingRequest({
    userAgent: "Mozilla/5.0",
    sentAtUnix: sentAt,
    nowUnix: sentAt + 120,
    kind: "open",
  });
  assert.equal(apple.category, "apple_mpp_proxy");
  assert.equal(apple.isAutomated, true);
  assert.equal(apple.isLikelyHuman, false);

  const gProxy = classifyTrackingRequest({
    userAgent: "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)",
    sentAtUnix: sentAt,
    nowUnix: sentAt + 300,
    kind: "open",
  });
  assert.equal(gProxy.category, "google_image_proxy");
  assert.equal(gProxy.isProxy, true);
  assert.equal(gProxy.isLikelyHuman, false);

  const scanner = classifyTrackingRequest({
    userAgent: "Barracuda/EmailSecurity",
    sentAtUnix: sentAt,
    nowUnix: sentAt + 300,
    kind: "click",
  });
  assert.equal(scanner.category, "security_scanner");
  assert.equal(scanner.isAutomated, true);

  const tooFast = classifyTrackingRequest({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15",
    sentAtUnix: sentAt,
    nowUnix: sentAt + 3,
    kind: "open",
  });
  assert.equal(tooFast.category, "prefetched_immediately");
  assert.equal(tooFast.isAutomated, true);

  const human = classifyTrackingRequest({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Chrome/131.0.0.0",
    sentAtUnix: sentAt,
    nowUnix: sentAt + 120,
    kind: "open",
  });
  assert.equal(human.category, "standard_client");
  assert.equal(human.isLikelyHuman, true);
});

test("detectGmailBounceDsn catches DSN bounces and ignores normal human replies", () => {
  const bounceMsg = {
    id: "b1",
    threadId: "thr-1",
    payload: {
      headers: [
        { name: "From", value: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>" },
        { name: "Subject", value: "Delivery Status Notification (Failure)" },
        { name: "Content-Type", value: "multipart/report; report-type=delivery-status" },
      ],
      mimeType: "text/plain",
      body: {
        data: Buffer.from(
          "Your message wasn't delivered to nonexistent@example.com because the address couldn't be found.\n550 5.1.1 The email account that you tried to reach does not exist.",
        ).toString("base64url"),
      },
    },
  };
  const bounceRes = detectGmailBounceDsn(bounceMsg);
  assert.equal(bounceRes.isBounce, true);
  assert.equal(bounceRes.failedRecipient, "nonexistent@example.com");
  assert.ok(bounceRes.reason.includes("550"));

  const humanMsg = {
    id: "h1",
    threadId: "thr-2",
    payload: {
      headers: [
        { name: "From", value: "Priya <priya@brand.in>" },
        { name: "Subject", value: "Re: Customer enquiry handling" },
      ],
      mimeType: "text/plain",
      body: { data: Buffer.from("Thanks for reaching out — let's talk Thursday.").toString("base64url") },
    },
  };
  assert.equal(detectGmailBounceDsn(humanMsg).isBounce, false);
});

test("recordEmailTrackingEvent deduplicates repeat hits, respects opt-outs, and stores zero raw IP/UA", async () => {
  resetExecutionSchemaCache();
  const activities = [];
  let suppressed = false;

  const mockDb = {
    from(table) {
      const state = { filters: {}, rows: null, payload: null };
      const chain = {
        select() { return chain; },
        eq(col, val) { state.filters[col] = val; return chain; },
        in() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        maybeSingle: async () => {
          if (table === "sales_prospects") {
            return { data: { notes: suppressed ? "[SUPPRESSED:unsubscribed]" : "", lost_reason: null, pipeline_stage: "contacted" }, error: null };
          }
          if (table === "sales_gmail_threads") {
            return { data: { gmail_message_id: "gm-9", gmail_thread_id: "gt-9" }, error: null };
          }
          return { data: null, error: { code: "42P01" } };
        },
        insert: async (row) => {
          if (table === "sales_activities") {
            activities.push(row);
            return { error: null };
          }
          return { error: { code: "42P01" } };
        },
        then(resolve) {
          if (table === "sales_activities") {
            return resolve({ data: activities, error: null });
          }
          if (table === "sales_gmail_threads" || table === "sales_gmail_connections") {
            return resolve({ data: [{ id: "ok" }], error: null });
          }
          return resolve({ data: null, error: { code: "42P01" } });
        },
      };
      return chain;
    },
  };

  const ts = "2026-12-22T09:00:00.000Z";
  const first = await recordEmailTrackingEvent(mockDb, {
    businessId: BIZ,
    campaignId: CAMP,
    prospectId: PROSP,
    draftId: DRAFT,
    trackingId: "trk-9",
    eventType: "opened",
    clientCategory: "standard_client",
    isAutomated: false,
    isProxy: false,
    label: "Unproxied email client (likely human)",
    explanation: "Standard open",
    occurredAt: ts,
  });
  assert.equal(first.recorded, true);
  assert.equal(first.duplicate, false);

  const dup = await recordEmailTrackingEvent(mockDb, {
    businessId: BIZ,
    campaignId: CAMP,
    prospectId: PROSP,
    draftId: DRAFT,
    trackingId: "trk-9",
    eventType: "opened",
    clientCategory: "standard_client",
    isAutomated: false,
    isProxy: false,
    label: "Unproxied email client (likely human)",
    explanation: "Standard open",
    occurredAt: "2026-12-22T09:03:00.000Z",
  });
  assert.equal(dup.recorded, false);
  assert.equal(dup.duplicate, true);
  assert.equal(activities.length, 1);
  assert.equal(activities[0].metadata.gmail_message_id, "gm-9");
  assert.equal(activities[0].metadata.gmail_thread_id, "gt-9");
  assert.equal("ip" in activities[0].metadata, false);
  assert.equal("user_agent" in activities[0].metadata, false);

  suppressed = true;
  const optedOut = await recordEmailTrackingEvent(mockDb, {
    businessId: BIZ,
    campaignId: CAMP,
    prospectId: PROSP,
    draftId: DRAFT,
    trackingId: "trk-9",
    eventType: "clicked",
    clientCategory: "standard_client",
    isAutomated: false,
    isProxy: false,
    label: "Standard browser",
    explanation: "Click",
    targetUrl: "https://clientweb.in",
    occurredAt: "2026-12-22T09:30:00.000Z",
  });
  assert.equal(optedOut.recorded, false);
  assert.equal(optedOut.skippedSuppressed, true);
});

test("buildEmailTrackingSummaries distinguishes Gmail API submission from verified delivery and separates open types", () => {
  const { byDraftId, rollup } = buildEmailTrackingSummaries({
    gmailThreads: [
      {
        draft_id: DRAFT,
        direction: "outbound",
        gmail_message_id: "gm-1",
        gmail_thread_id: "gt-1",
        sender_email: "info.clientweb@gmail.com",
        recipient_email: "priya@brand.in",
        status: "sent",
        sent_at: "2026-12-22T08:00:00.000Z",
        replied_at: null,
      },
    ],
    activities: [
      {
        id: "a1",
        draft_id: DRAFT,
        activity_type: "outreach_logged",
        summary: "Submitted via Gmail API",
        metadata: { provider: "gmail", provider_message_id: "gm-1", gmail_thread_id: "gt-1", tracking_id: "trk-1", tracking_enabled: true },
        occurred_at: "2026-12-22T08:00:00.000Z",
      },
      {
        id: "a2",
        draft_id: DRAFT,
        activity_type: "note",
        summary: "Automated fetch",
        metadata: { event_kind: "email_tracking", tracking_event_type: "opened_automated", label: "Apple Mail Privacy Proxy", is_automated: true, is_proxy: true },
        occurred_at: "2026-12-22T08:00:05.000Z",
      },
      {
        id: "a3",
        draft_id: DRAFT,
        activity_type: "note",
        summary: "Proxy open",
        metadata: { event_kind: "email_tracking", tracking_event_type: "opened_proxy", label: "Google Image Proxy (Gmail)", is_automated: false, is_proxy: true },
        occurred_at: "2026-12-22T08:10:00.000Z",
      },
      {
        id: "a4",
        draft_id: DRAFT,
        activity_type: "note",
        summary: "Human open",
        metadata: { event_kind: "email_tracking", tracking_event_type: "opened", label: "Unproxied client", is_automated: false, is_proxy: false },
        occurred_at: "2026-12-22T08:15:00.000Z",
      },
      {
        id: "a5",
        draft_id: DRAFT,
        activity_type: "note",
        summary: "Click",
        metadata: { event_kind: "email_tracking", tracking_event_type: "clicked", label: "Standard browser", target_url: "https://clientweb.in/demo", is_automated: false, is_proxy: false },
        occurred_at: "2026-12-22T08:16:00.000Z",
      },
    ],
  });

  const s = byDraftId[DRAFT];
  assert.equal(s.deliveryState, "submitted_gmail_api");
  assert.equal(s.deliveredAt, null);
  assert.equal(s.automatedOpenCount, 1);
  assert.equal(s.proxyOpenCount, 1);
  assert.equal(s.humanOpenCount, 1);
  assert.equal(s.clickCount, 1);
  assert.deepEqual(s.clickedUrls, ["https://clientweb.in/demo"]);
  assert.equal(rollup.deliveredVerifiedCount, 0);
  assert.equal(rollup.sentCount, 1);
});

test("Public route allowlist permits tracking pixel and click redirect endpoints only", () => {
  assert.equal(isPublicPath("/api/track/open"), true);
  assert.equal(isPublicPath("/api/track/click"), true);
  assert.equal(isPublicPath("/api/outreach/send"), false);
  assert.equal(isPublicPath("/api/integrations/gmail/status"), false);
});

test("dispatchApprovedDraft injects tracking pixel and records unconfirmed Gmail delivery status", async () => {
  const prevSite = process.env.NEXT_PUBLIC_SITE_URL;
  const prevTrack = process.env.SALES_AGENT_TRACKING_SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = ORIGIN;
  process.env.SALES_AGENT_TRACKING_SECRET = SECRET;

  let capturedSend = null;
  const insertedActivities = [];

  try {
    const db = {
      from(table) {
        const chain = {
          select() { return chain; },
          eq() { return chain; },
          in() { return chain; },
          order() { return chain; },
          limit() { return chain; },
          update() { return chain; },
          upsert() { return chain; },
          insert: async (row) => {
            if (table === "sales_activities") insertedActivities.push(row);
            return { error: null };
          },
          maybeSingle: async () => {
            if (table === "sales_outreach_drafts") {
              return {
                data: {
                  id: DRAFT,
                  business_id: BIZ,
                  campaign_id: CAMP,
                  prospect_id: PROSP,
                  channel: "email",
                  approach: "business_specific",
                  subject: "Quick idea",
                  body: "Hi, see https://clientweb.in for details.",
                  status: "approved",
                  version: 1,
                },
                error: null,
              };
            }
            if (table === "sales_prospects") {
              return {
                data: {
                  id: PROSP,
                  business_name: "Acme Clinic",
                  normalized_domain: "acme.in",
                  public_email: "owner@acme.in",
                  notes: "",
                  lost_reason: null,
                },
                error: null,
              };
            }
            if (table === "sales_decision_makers") {
              return { data: null, error: null };
            }
            return { data: null, error: { code: "42P01" } };
          },
          then(resolve) {
            return resolve({ data: [], error: { code: "42P01" } });
          },
        };
        return chain;
      },
    };

    const res = await dispatchApprovedDraft({
      supabase: db,
      businessId: BIZ,
      campaignId: CAMP,
      prospectId: PROSP,
      draftId: DRAFT,
      actorUserId: "admin-1",
      mode: "send_email",
      emailProvider: "gmail",
      gmailTokenGetterFn: async () => ({
        ok: true,
        accessToken: "fake-token",
        gmailAddress: "info.clientweb@gmail.com",
        lastHistoryId: "100",
      }),
      gmailSignatureGetterFn: async () => ({
        ok: true,
        signature: {
          sendAsEmail: "info.clientweb@gmail.com",
          displayName: "ClientWeb",
          htmlSignature: "<p>ClientWeb Team</p>",
          plainTextSignature: "ClientWeb Team",
          isPrimary: true,
        },
      }),
      gmailSenderFn: async (input) => {
        capturedSend = input;
        return {
          ok: true,
          provider: "gmail",
          messageId: "gm-track-1",
          threadId: "thr-track-1",
          rfcMessageId: "<msg-1@gmail.com>",
          signatureAppended: true,
        };
      },
    });

    assert.equal(res.ok, true);
    assert.ok(res.message.includes("delivery not confirmed"));
    assert.ok(capturedSend.trackingPixelUrl?.startsWith(`${ORIGIN}/api/track/open?t=`));
    assert.ok(capturedSend.htmlBody?.includes(`${ORIGIN}/api/track/click?t=`));
    assert.equal(insertedActivities.length, 1);
    assert.equal(insertedActivities[0].metadata.tracking_enabled, true);
    assert.equal(insertedActivities[0].metadata.links_tracked_count, 1);
    assert.equal(insertedActivities[0].metadata.delivery_confirmation, "api_accepted_not_delivered");
  } finally {
    if (prevSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = prevSite;
    if (prevTrack === undefined) delete process.env.SALES_AGENT_TRACKING_SECRET;
    else process.env.SALES_AGENT_TRACKING_SECRET = prevTrack;
  }
});

test("resolveTrackingSigningSecret fails closed when no secret is configured and migration 005 enforces RLS", () => {
  assert.equal(resolveTrackingSigningSecret(""), null);
  assert.equal(resolveTrackingSigningSecret("short"), null);
  const sql = fs.readFileSync(
    path.join(process.cwd(), "docs/migrations/005_email_tracking.sql"),
    "utf8",
  );
  assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(sql.includes("UNIQUE (business_id, dedupe_key)"));
  assert.ok(sql.includes("public.is_sales_admin()"));
  assert.ok(!/client_ip|raw_ip|user_agent/i.test(sql));
});
