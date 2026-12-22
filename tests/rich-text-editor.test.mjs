import test from "node:test";
import assert from "node:assert/strict";

const {
  emailHtmlToPlainText,
  hasRichEmailMarkup,
  normalizeUserLinkInput,
  plainTextToEmailHtml,
  prepareEmailHtmlForDelivery,
  sanitizeEmailHtml,
  stripTrailingSignOffFromHtml,
  validateSafeEmailHref,
} = await import("../src/lib/outreach/rich-text.ts");
const { buildTrackedFromSanitizedHtml } = await import("../src/lib/outreach/tracking.ts");
const { buildRawMimeMessage } = await import("../src/lib/outreach/gmail/client.ts");
const { dispatchApprovedDraft } = await import("../src/lib/outreach/executor.ts");
const { hasTrailingEmailSignOff } = await import("../src/lib/outreach/email-format.ts");

const SAMPLE_RICH_HTML = [
  '<p>Hi <strong>Dr. Mehta</strong>,</p>',
  '<p style="text-align: center;">We noticed <em>3 clinic branches</em> and <u>online booking</u> — not <s>manual spreadsheets</s>.</p>',
  '<ul><li><p>Handle appointment FAQs</p></li><li><p>Qualify patient enquiries</p></li></ul>',
  '<ol><li><p>Connect your WhatsApp number</p></li><li><p>Review on <a href="https://example.com/demo?src=email&amp;v=2" target="_blank" rel="noopener noreferrer">our demo page</a></p></li></ol>',
  '<p style="text-align: right;">Reach out at <a href="mailto:hello@example.com">hello@example.com</a>.</p>',
].join("");

test("sanitizeEmailHtml preserves required formatting tags and strips dangerous markup/attributes", () => {
  const dirty =
    '<p onclick="alert(1)" style="color:red; text-align: center; background:url(javascript:alert(1))">' +
    '<b>Hello</b> <i>world</i> <u>team</u> <del>old</del>' +
    '<script>alert("xss")</script>' +
    '<iframe src="https://evil.example">evil</iframe>' +
    '<img src="x" onerror="alert(1)">' +
    '<a href="javascript:alert(1)">bad-js</a> ' +
    '<a href="https://safe.example/path?a=1&amp;b=2" onmouseover="steal()">good</a>' +
    '<style>body{display:none}</style>' +
    '</p><p></p><p><br></p>';

  const clean = sanitizeEmailHtml(dirty);

  assert.ok(clean.includes('<p style="text-align: center;">'));
  assert.ok(clean.includes("<strong>Hello</strong>"));
  assert.ok(clean.includes("<em>world</em>"));
  assert.ok(clean.includes("<u>team</u>"));
  assert.ok(clean.includes("<s>old</s>"));
  assert.ok(clean.includes('<a href="https://safe.example/path?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">good</a>'));
  assert.ok(clean.includes("bad-js")); // safe text kept, unsafe href removed
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("<iframe"));
  assert.ok(!clean.includes("<img"));
  assert.ok(!clean.includes("<style"));
  assert.ok(!clean.includes("onclick"));
  assert.ok(!clean.includes("onmouseover"));
  assert.ok(!clean.includes("javascript:"));
  assert.ok(!clean.includes("color:red"));
  assert.ok(!clean.endsWith("<p></p>"));
  assert.ok(!clean.endsWith("<p><br></p>"));
});

test("sanitizeEmailHtml handles nested tags, malformed script tricks, and preserves alignment", () => {
  const tricked = '<scr<script>ipt>alert(1)</script><p align="right">Aligned <strong>text</strong></p>';
  const clean = sanitizeEmailHtml(tricked);
  assert.ok(!clean.includes("<script"));
  assert.ok(clean.includes('<p style="text-align: right;">Aligned <strong>text</strong></p>'));
  assert.equal(validateSafeEmailHref("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(validateSafeEmailHref("https://user:pass@example.com"), null);
  assert.equal(normalizeUserLinkInput("example.com/book"), "https://example.com/book");
  assert.equal(normalizeUserLinkInput("team@clinic.in"), "mailto:team@clinic.in");
  assert.equal(normalizeUserLinkInput("javascript:void(0)"), null);
});

test("plainTextToEmailHtml and emailHtmlToPlainText preserve paragraphs, line breaks, lists, and links", () => {
  const legacyPlain = "Hi Priya,\nLine two\n\nCheck https://clientweb.example/demo.";
  const html = plainTextToEmailHtml(legacyPlain);
  assert.equal(
    html,
    '<p>Hi Priya,<br>Line two</p><p>Check <a href="https://clientweb.example/demo" target="_blank" rel="noopener noreferrer">https://clientweb.example/demo</a>.</p>',
  );
  const backToText = emailHtmlToPlainText(html);
  assert.equal(backToText, "Hi Priya,\nLine two\n\nCheck https://clientweb.example/demo.");

  const richPlain = emailHtmlToPlainText(SAMPLE_RICH_HTML);
  assert.ok(richPlain.includes("Hi Dr. Mehta,"));
  assert.ok(richPlain.includes("• Handle appointment FAQs"));
  assert.ok(richPlain.includes("• Qualify patient enquiries"));
  assert.ok(richPlain.includes("1. Connect your WhatsApp number"));
  assert.ok(richPlain.includes("our demo page (https://example.com/demo?src=email&v=2)"));
  assert.ok(richPlain.includes("hello@example.com"));
  assert.equal(hasRichEmailMarkup(SAMPLE_RICH_HTML), true);
  assert.equal(hasRichEmailMarkup("<p>Plain paragraph</p>"), false);
});

test("stripTrailingSignOffFromHtml removes closing blocks while keeping rich formatting intact", () => {
  const withSignOff =
    "<p>Hi <strong>Maya</strong>,</p>" +
    "<ul><li><p>Automated replies</p></li></ul>" +
    "<p>Worth a quick 10-minute look?</p>" +
    "<p><strong>Best regards,</strong></p>" +
    "<p>ClientWeb</p>";

  const cleaned = stripTrailingSignOffFromHtml(withSignOff, "ClientWeb");
  assert.ok(cleaned.includes("<strong>Maya</strong>"));
  assert.ok(cleaned.includes("<ul><li><p>Automated replies</p></li></ul>"));
  assert.ok(cleaned.includes("Worth a quick 10-minute look?"));
  assert.ok(!/Best regards/i.test(cleaned));
  assert.ok(!/ClientWeb/i.test(cleaned));
  assert.equal(hasTrailingEmailSignOff(emailHtmlToPlainText(cleaned), "ClientWeb"), false);
});

test("buildTrackedFromSanitizedHtml wraps external http(s) links only and leaves mailto/unsubscribe untouched", () => {
  const htmlWithUnsub =
    SAMPLE_RICH_HTML +
    '<p><a href="https://sales-agent.example/api/unsubscribe?t=abc">Unsubscribe</a></p>';

  const tracked = buildTrackedFromSanitizedHtml({
    sanitizedHtml: htmlWithUnsub,
    context: {
      trackingId: "tid-rich-1",
      businessId: "11111111-1111-4111-8111-111111111111",
      campaignId: "22222222-2222-4222-8222-222222222222",
      prospectId: "33333333-3333-4333-8333-333333333333",
      draftId: "44444444-4444-4444-8444-444444444444",
      sentAtUnix: 1700000000,
    },
    originOverride: "https://sales-agent-ochre-omega.vercel.app",
    secretOverride: "test-signing-secret-1234567890",
  });

  assert.equal(tracked.trackingEnabled, true);
  assert.equal(tracked.linksTracked, 1); // ONLY https://example.com/demo?src=email&v=2
  assert.ok(tracked.htmlBody.includes("/api/track/click?t="));
  assert.ok(tracked.htmlBody.includes('href="mailto:hello@example.com"'));
  assert.ok(tracked.htmlBody.includes('href="https://sales-agent.example/api/unsubscribe?t=abc"'));
  assert.ok(tracked.htmlBody.includes("<strong>Dr. Mehta</strong>"));
  assert.ok(tracked.htmlBody.includes("<ul style="));
  assert.ok(tracked.htmlBody.includes("<ol style="));
  assert.ok(tracked.htmlBody.includes("text-align:center;"));
  assert.ok(tracked.htmlBody.includes("text-align:right;"));
});

test("buildTrackedFromSanitizedHtml preserves formatting even when tracking is disabled", () => {
  const tracked = buildTrackedFromSanitizedHtml({
    sanitizedHtml: SAMPLE_RICH_HTML,
    context: {
      trackingId: "tid-rich-off",
      businessId: "11111111-1111-4111-8111-111111111111",
      campaignId: "22222222-2222-4222-8222-222222222222",
      prospectId: "33333333-3333-4333-8333-333333333333",
      draftId: "44444444-4444-4444-8444-444444444444",
    },
    originOverride: null,
    secretOverride: null,
  });

  assert.equal(tracked.trackingEnabled, false);
  assert.equal(tracked.linksTracked, 0);
  assert.ok(tracked.htmlBody.includes("<strong>Dr. Mehta</strong>"));
  assert.ok(tracked.htmlBody.includes("<em>3 clinic branches</em>"));
  assert.ok(tracked.htmlBody.includes('<u style="text-decoration:underline;">online booking</u>'));
  assert.ok(tracked.htmlBody.includes('<s style="text-decoration:line-through;">manual spreadsheets</s>'));
  assert.ok(tracked.htmlBody.includes('href="https://example.com/demo?src=email&amp;v=2"'));
});

test("Gmail MIME and dispatchApprovedDraft send rich HTML + clean plain text with single Gmail signature", async () => {
  const BIZ = "11111111-1111-4111-8111-111111111111";
  const CAMP = "22222222-2222-4222-8222-222222222222";
  const PROSP = "33333333-3333-4333-8333-333333333333";
  const DRAFT = "44444444-4444-4444-8444-444444444444";

  const plainBody = emailHtmlToPlainText(SAMPLE_RICH_HTML);
  const sigHtml = `<p><strong>Shubham</strong> | ClientWeb</p>`;

  const prepared = prepareEmailHtmlForDelivery(SAMPLE_RICH_HTML);
  const mime = buildRawMimeMessage({
    from: "info.clientweb@gmail.com",
    to: "desk@clinic.in",
    subject: "Rich-text formatted email",
    body: plainBody,
    htmlBody: prepared.htmlBody,
    plainSignature: "Shubham | ClientWeb",
    htmlSignature: sigHtml,
  });

  assert.equal(mime.signatureAppended, true);
  const decoded = Buffer.from(mime.raw, "base64url").toString("utf8");
  assert.ok(decoded.includes("Content-Type: multipart/alternative"));
  assert.ok(decoded.includes("Content-Type: text/plain; charset=UTF-8"));
  assert.ok(decoded.includes("Content-Type: text/html; charset=UTF-8"));
  assert.ok(decoded.includes("• Handle appointment FAQs"));
  assert.ok(decoded.includes("<strong>Dr. Mehta</strong>"));
  assert.ok(decoded.includes("<ul style="));
  assert.ok(decoded.includes("<ol style="));
  assert.ok(decoded.includes("text-align:center;"));
  assert.equal((decoded.match(/class="gmail_signature"/g) ?? []).length, 1);

  // Saved HTML in draft_edited activity is picked up automatically even when caller omits htmlBody
  let captured = null;
  const db = {
    from(table) {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        in() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        upsert() { return chain; },
        update() { return chain; },
        insert: async () => ({ error: null }),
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
                subject: "Saved rich draft",
                body: plainBody,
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
                business_name: "Clinic One",
                normalized_domain: "clinicone.in",
                public_email: "desk@clinicone.in",
                notes: "",
                lost_reason: null,
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          if (table === "sales_activities") {
            return resolve({
              data: [
                {
                  metadata: { body_html: SAMPLE_RICH_HTML },
                  occurred_at: "2026-12-22T12:00:00Z",
                },
              ],
              error: null,
            });
          }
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
      lastHistoryId: "1",
    }),
    gmailSignatureGetterFn: async () => ({
      ok: true,
      signature: {
        sendAsEmail: "info.clientweb@gmail.com",
        displayName: "ClientWeb",
        htmlSignature: sigHtml,
        plainTextSignature: "Shubham | ClientWeb",
        isPrimary: true,
      },
    }),
    gmailSenderFn: async (input) => {
      captured = input;
      return {
        ok: true,
        provider: "gmail",
        messageId: "gm-rich-1",
        threadId: "thr-rich-1",
        rfcMessageId: "<rich@gmail.com>",
        signatureAppended: true,
      };
    },
  });

  assert.equal(res.ok, true);
  assert.ok(captured.htmlBody, "Formatted HTML must be passed to Gmail even without tracking env");
  assert.ok(captured.htmlBody.includes("<strong>Dr. Mehta</strong>"));
  assert.ok(captured.htmlBody.includes("<ul style="));
  assert.ok(captured.htmlBody.includes("<ol style="));
  assert.equal(captured.htmlSignature, sigHtml);
});
