import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const {
  NO_SIGNATURE_PROMPT_RULE,
  hasTrailingEmailSignOff,
  parseEmailAddressList,
  stripTrailingEmailSignOff,
} = await import("../src/lib/outreach/email-format.ts");
const { buildRawMimeMessage } = await import("../src/lib/outreach/gmail/client.ts");
const { dispatchApprovedDraft } = await import("../src/lib/outreach/executor.ts");
const { generatePersonalizedOutreach } = await import("../src/lib/agents/outreach.ts");

test("stripTrailingEmailSignOff removes closing sign-offs and company signatures while preserving substantive text", () => {
  const cases = [
    [
      "Hi Priya,\n\nWould a quick 10-minute look be helpful this week?\n\nBest regards,\nClientWeb",
      "Hi Priya,\n\nWould a quick 10-minute look be helpful this week?",
    ],
    [
      "Hi Team,\n\nHappy to share a tailored walkthrough.\n\nThanks and regards,\nShubham\nClientWeb Team",
      "Hi Team,\n\nHappy to share a tailored walkthrough.",
    ],
    [
      "Hi Aman,\n\nOpen to a quick note on this?\n\nRegards,",
      "Hi Aman,\n\nOpen to a quick note on this?",
    ],
    [
      "Hi Sara,\n\nLet me know if Thursday works.\n\nBest,\nClientWeb",
      "Hi Sara,\n\nLet me know if Thursday works.",
    ],
    [
      "Hi Rahul,\n\nClientWeb helps teams respond faster without losing prior conversation context. Worth a brief chat this week?",
      "Hi Rahul,\n\nClientWeb helps teams respond faster without losing prior conversation context. Worth a brief chat this week?",
    ],
  ];

  for (const [input, expected] of cases) {
    assert.equal(stripTrailingEmailSignOff(input, "ClientWeb"), expected);
  }

  assert.equal(hasTrailingEmailSignOff("Hi,\n\nWorth a chat?\n\nBest,\nClientWeb", "ClientWeb"), true);
  assert.equal(hasTrailingEmailSignOff("Hi,\n\nWorth a chat?", "ClientWeb"), false);
});

test("NO_SIGNATURE_PROMPT_RULE is wired into both outreach and reply-intelligence prompts", () => {
  const outreachSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/agents/outreach.ts"),
    "utf8",
  );
  const replySrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/agents/reply-intelligence.ts"),
    "utf8",
  );
  assert.ok(outreachSrc.includes("NO_SIGNATURE_PROMPT_RULE"));
  assert.ok(replySrc.includes("NO_SIGNATURE_PROMPT_RULE"));
  assert.ok(NO_SIGNATURE_PROMPT_RULE.includes("Do not append a sign-off"));
});

test("parseEmailAddressList parses valid CC/BCC lists, deduplicates, and rejects invalid/injected entries", () => {
  const parsed = parseEmailAddressList(
    "Alice <alice@example.com>, bob@example.com; alice@example.com, bad-email\r\nBcc:evil@x.com",
    10,
  );
  assert.deepEqual(parsed.emails, ["alice@example.com", "bob@example.com"]);
  assert.ok(parsed.invalid.length >= 1);
});

test("MIME builder sends exact edited body with CC/BCC headers and single Gmail signature (zero duplicates)", () => {
  const editedBody = "Hi Dr. Mehta,\n\nNoticed your clinic takes WhatsApp enquiries across 3 branches. Would a quick 10-minute look be helpful?";
  const sigHtml = `<p><strong>Shubham</strong> | ClientWeb</p>`;

  const built = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    to: "desk@clinic.in",
    cc: ["ops@clinic.in", "manager@clinic.in"],
    bcc: ["archive@clientweb.in"],
    subject: "Edited subject line",
    body: editedBody,
    plainSignature: "Shubham | ClientWeb",
    htmlSignature: sigHtml,
  });
  assert.equal(built.signatureAppended, true);
  const decoded = Buffer.from(built.raw, "base64url").toString("utf8");
  assert.ok(decoded.includes("Cc: ops@clinic.in, manager@clinic.in"));
  assert.ok(decoded.includes("Bcc: archive@clientweb.in"));
  assert.ok(decoded.includes("Subject: Edited subject line"));
  assert.ok(decoded.includes("Noticed your clinic takes WhatsApp enquiries across 3 branches."));
  assert.equal((decoded.match(/class="gmail_signature"/g) ?? []).length, 1);

  // When user manually pasted their signature inside the body, do NOT append a duplicate
  const manualSig = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    to: "desk@clinic.in",
    subject: "Edited subject line",
    body: `${editedBody}\n\nShubham | ClientWeb`,
    plainSignature: "Shubham | ClientWeb",
    htmlSignature: sigHtml,
  });
  assert.equal(manualSig.signatureAppended, false);
});

test("dispatchApprovedDraft sends exact edited recipient, CC, BCC, subject, body, and updates activity & stage", async () => {
  const BIZ = "11111111-1111-4111-8111-111111111111";
  const CAMP = "22222222-2222-4222-8222-222222222222";
  const PROSP = "33333333-3333-4333-8333-333333333333";
  const DRAFT = "44444444-4444-4444-8444-444444444444";

  let captured = null;
  let stageUpdatedTo = null;
  const acts = [];

  const db = {
    from(table) {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        in() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        upsert() { return chain; },
        update(payload) {
          if (table === "sales_prospects" && payload.pipeline_stage) {
            stageUpdatedTo = payload.pipeline_stage;
          }
          return chain;
        },
        insert: async (row) => {
          if (table === "sales_activities") acts.push(row);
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
                subject: "My Manually Edited Subject",
                body: "Manually edited email body ending naturally with a question?",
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
                business_name: "Manya Dental",
                normalized_domain: "manyadental.in",
                public_email: "old@manyadental.in",
                notes: "",
                lost_reason: null,
              },
              error: null,
            };
          }
          if (table === "sales_decision_makers") return { data: null, error: null };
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
    recipientEmailOverride: "new-owner@manyadental.in",
    cc: ["cc1@manyadental.in"],
    bcc: ["bcc@clientweb.in"],
    gmailTokenGetterFn: async () => ({
      ok: true,
      accessToken: "fake-token",
      gmailAddress: "info.clientweb@gmail.com",
      lastHistoryId: "1",
    }),
    gmailSignatureGetterFn: async () => ({
      ok: true,
      signature: {
        sendAsEmail: "info.clientweb@gmail.com",
        displayName: "ClientWeb",
        htmlSignature: "<p>ClientWeb</p>",
        plainTextSignature: "ClientWeb",
        isPrimary: true,
      },
    }),
    gmailSenderFn: async (input) => {
      captured = input;
      return {
        ok: true,
        provider: "gmail",
        messageId: "gm-edit-1",
        threadId: "thr-edit-1",
        rfcMessageId: "<edit@gmail.com>",
        signatureAppended: true,
      };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(captured.to, "new-owner@manyadental.in");
  assert.deepEqual(captured.cc, ["cc1@manyadental.in"]);
  assert.deepEqual(captured.bcc, ["bcc@clientweb.in"]);
  assert.equal(captured.subject, "My Manually Edited Subject");
  assert.equal(captured.text, "Manually edited email body ending naturally with a question?");
  assert.equal(stageUpdatedTo, "contacted");
  assert.equal(acts.length, 1);
  assert.equal(acts[0].metadata.recipient, "new-owner@manyadental.in");
  assert.deepEqual(acts[0].metadata.cc, ["cc1@manyadental.in"]);
  assert.deepEqual(acts[0].metadata.bcc, ["bcc@clientweb.in"]);
  assert.equal(acts[0].metadata.signature_applied, true);
});

test("Fallback outreach generation emits zero trailing sign-offs or company signatures", async () => {
  const result = await generatePersonalizedOutreach({
    prospectName: "Metro Dental Clinic",
    websiteUrl: "https://metrodental.in",
    industry: "Healthcare",
    senderBusiness: {
      name: "ClientWeb",
      products_services: "WhatsApp AI Assistant",
      value_propositions: "Faster replies with customer context",
      verified_capabilities: ["WhatsApp Business Cloud API Integration"],
    },
    verifiedFacts: [
      {
        topic: "support",
        kind: "verified_fact",
        claim: "Offers online appointment booking across 4 clinics",
        quote: "Book your appointment across 4 Bangalore clinics",
        sourceUrl: "https://metrodental.in/contact",
        pageType: "contact",
        httpStatus: 200,
        confidence: "high",
        retrievedAt: "2026-12-22T00:00:00Z",
      },
    ],
    recommendedOpportunity: "Appointment enquiry handling",
    primaryContact: null,
    channels: ["email"],
    apiKeyOverride: null,
    fetchImpl: async () => new Response("offline", { status: 503 }),
  });

  assert.ok(result.drafts.length >= 1);
  for (const d of result.drafts) {
    assert.equal(hasTrailingEmailSignOff(d.body, "ClientWeb"), false, `Unexpected sign-off in: ${d.body}`);
    assert.ok(!/\bBest,\s*ClientWeb\b/i.test(d.body));
    assert.ok(!/\bRegards,\s*$/im.test(d.body));
  }
});
