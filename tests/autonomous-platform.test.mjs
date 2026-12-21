import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const { selectModelForTask } = await import("@/lib/ai/models");
const { estimateModelCostUsd } = await import("@/lib/ai/pricing");
const { callStructuredAI } = await import("@/lib/ai/provider");
const { planCampaignFromPrompt, interpretFollowUpInstruction } = await import("@/lib/agents/planner");
const { evaluateLeadQualification } = await import("@/lib/agents/qualification");
const { generatePersonalizedOutreach, validateOutreachClaims } = await import("@/lib/agents/outreach");
const { classifyProspectReply } = await import("@/lib/agents/reply-intelligence");
const { embedPlanInNotes, extractPlanFromNotes } = await import("@/lib/agents/orchestrator");
const { runBrowserResearch } = await import("@/lib/agents/browser-research");
const { createUnsubscribeToken, verifyUnsubscribeToken } = await import("@/lib/outreach/unsubscribe");
const { sendEmailViaResend, verifyResendWebhookSignature } = await import("@/lib/outreach/email-provider");
const { checkLinkedInDraftConstraints, validateLinkedInProfileUrl } = await import("@/lib/outreach/linkedin");
const { evaluateWhatsAppSendCompliance } = await import("@/lib/outreach/whatsapp");
const { normalizeExecutionScoringWeights } = await import("@/lib/config/rubric");

test("Model routing separates economical extraction/reply models from strong reasoning models", () => {
  const fast = selectModelForTask("extraction");
  const reply = selectModelForTask("reply_classification");
  const planning = selectModelForTask("planning");
  const personal = selectModelForTask("personalization");
  assert.equal(fast.tier, "fast");
  assert.equal(reply.tier, "fast");
  assert.equal(planning.tier, "strong");
  assert.equal(personal.tier, "strong");
  assert.ok((estimateModelCostUsd("openai/gpt-oss-120b", 1000, 500) ?? 0) > 0);
  assert.ok((estimateModelCostUsd("openai/gpt-oss-20b", 1000, 500) ?? 0) > 0);
  assert.equal(estimateModelCostUsd("unknown/model", 1000, 500), null);
});

test("callStructuredAI validates output, retries transient 500s, and tracks tokens", async () => {
  let calls = 0;
  const result = await callStructuredAI({
    task: "extraction",
    apiKeyOverride: "test-key",
    maxRetries: 1,
    validate: (raw) =>
      raw && typeof raw === "object" && typeof raw.name === "string"
        ? { ok: true, value: { name: raw.name } }
        : { ok: false, error: "missing name" },
    userPayload: { test: true },
    systemPrompt: "return json",
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return new Response("err", { status: 500 });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '```json\n{"name":"Plum"}\n```' } }],
          usage: { prompt_tokens: 120, completion_tokens: 30 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.equal(result.data.name, "Plum");
  assert.equal(result.usage.promptTokens, 120);
  assert.equal(result.usage.completionTokens, 30);

  const uncfg = await callStructuredAI({
    task: "extraction",
    apiKeyOverride: null,
    systemPrompt: "x",
    userPayload: {},
    validate: () => ({ ok: true, value: {} }),
  });
  assert.equal(uncfg.ok, false);
  assert.equal(uncfg.errorCode, "unconfigured");
});

test("Campaign Planner parses natural-language prompt and contextual follow-up instructions", async () => {
  const plan = await planCampaignFromPrompt({
    prompt:
      "Find 50 Indian D2C skincare and beauty brands. Identify founders and marketing leaders, evaluate WhatsApp automation opportunities, prepare personalised emails and LinkedIn messages.",
    apiKeyOverride: null,
  });
  assert.equal(plan.spec.desiredProspectCount, 50);
  assert.equal(plan.spec.targetGeography, "India");
  assert.ok(plan.spec.targetIndustries.includes("E-commerce & D2C"));
  assert.ok(plan.spec.searchQueries.some((q) => /skincare/i.test(q)));
  assert.ok(plan.spec.preferredChannels.includes("email"));
  assert.ok(plan.spec.preferredChannels.includes("linkedin"));
  assert.equal(plan.steps.length, 8);

  const embedded = embedPlanInNotes("Operator note", {
    prompt: "p",
    spec: plan.spec,
    steps: plan.steps,
    missingDetails: [],
    executionStatus: "awaiting_approval",
    currentStage: "awaiting_approval",
    summary: "ok",
    refinements: [],
    lastCheckpointAt: new Date().toISOString(),
  });
  assert.ok(embedded.includes("Operator note"));
  assert.equal(extractPlanFromNotes(embedded)?.spec.desiredProspectCount, 50);

  assert.equal((await interpretFollowUpInstruction({ instruction: "Pause this campaign", apiKeyOverride: null })).actionType, "pause");
  assert.equal((await interpretFollowUpInstruction({ instruction: "Prepare outreach only for prospects scoring above 75", apiKeyOverride: null })).minScore, 75);
  assert.equal((await interpretFollowUpInstruction({ instruction: "Rewrite the pitches to be shorter", apiKeyOverride: null })).actionType, "rewrite_drafts");
  assert.equal((await interpretFollowUpInstruction({ instruction: "Find founders instead of marketing managers", apiKeyOverride: null })).actionType, "update_roles");
});

test("Qualification scoring enforces evidence requirements, custom weights, and insufficient-evidence cap", () => {
  const weights = normalizeExecutionScoringWeights({
    product_relevance: 30,
    whatsapp_opportunity: 30,
    engagement_complexity: 10,
    ecommerce_maturity: 10,
    growth_signals: 10,
    decision_maker_accessibility: 5,
    evidence_quality: 5,
  });
  assert.equal(Object.values(weights).reduce((a, b) => a + b, 0), 100);

  const emptyReport = {
    primaryUrl: "https://example.in",
    normalizedDomain: "example.in",
    pages: [],
    failedUrls: [],
    companyLinkedInUrl: null,
    allEmails: [],
    allPhones: [],
    ecommerceStack: [],
    supportChannels: [],
    whatsappDetected: false,
    whatsappSignals: [],
    pricingHints: [],
    growthSignals: [],
    leadershipMentions: [],
    socialLinks: {},
    retrievedAt: new Date().toISOString(),
  };

  const pending = evaluateLeadQualification({
    verifiedFacts: [],
    browserReport: emptyReport,
    decisionMakers: [],
  });
  assert.equal(pending.qualificationStatus, "pending_research");
  assert.ok(pending.totalScore <= 20);

  const richReport = {
    ...emptyReport,
    pages: [
      { requestedUrl: "https://brand.in", finalUrl: "https://brand.in", pageType: "homepage", httpStatus: 200, title: "Brand", metaDescription: "Skincare", textExcerpt: "text", emails: ["care@brand.in"], phones: [], socialLinks: [], whatsappDetected: true, whatsappSignals: ["Direct WhatsApp link (wa.me / api.whatsapp.com)"], ecommerceSignals: ["Shopify", "GoKwik Checkout"], supportChannels: ["Email support", "WhatsApp support/link", "Order tracking portal"], pricingHints: ["₹499 – ₹1299"], growthSignals: ["Available on Nykaa and Amazon"], leadershipMentions: [], fetchedAt: new Date().toISOString(), fetchMethod: "http_ssrf_safe", fetchError: null },
      { requestedUrl: "https://brand.in/contact", finalUrl: "https://brand.in/contact", pageType: "contact", httpStatus: 200, title: "Contact", metaDescription: null, textExcerpt: "contact", emails: ["care@brand.in"], phones: [], socialLinks: [], whatsappDetected: true, whatsappSignals: ["Direct WhatsApp link (wa.me / api.whatsapp.com)"], ecommerceSignals: [], supportChannels: ["Email support"], pricingHints: [], growthSignals: [], leadershipMentions: [], fetchedAt: new Date().toISOString(), fetchMethod: "http_ssrf_safe", fetchError: null },
    ],
    allEmails: ["care@brand.in"],
    ecommerceStack: ["Shopify", "GoKwik Checkout"],
    supportChannels: ["Email support", "WhatsApp support/link", "Order tracking portal"],
    whatsappDetected: true,
    whatsappSignals: ["Direct WhatsApp link (wa.me / api.whatsapp.com)"],
    pricingHints: ["₹499 – ₹1299"],
    growthSignals: ["Available on Nykaa and Amazon"],
  };
  const facts = [
    { topic: "products", kind: "verified_fact", claim: "Sells skincare serums", quote: "skincare serums", sourceUrl: "https://brand.in", pageType: "homepage", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    { topic: "whatsapp", kind: "signal", claim: "Direct WhatsApp link", quote: "wa.me", sourceUrl: "https://brand.in", pageType: "homepage", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    { topic: "support", kind: "verified_fact", claim: "Order tracking and WhatsApp", quote: "WhatsApp", sourceUrl: "https://brand.in/contact", pageType: "contact", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    { topic: "ecommerce", kind: "signal", claim: "Shopify + GoKwik", quote: "Shopify", sourceUrl: "https://brand.in", pageType: "homepage", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    { topic: "growth", kind: "signal", claim: "Omnichannel", quote: "Nykaa", sourceUrl: "https://brand.in", pageType: "homepage", httpStatus: 200, confidence: "medium", retrievedAt: new Date().toISOString() },
  ];
  const scored = evaluateLeadQualification({
    verifiedFacts: facts,
    browserReport: richReport,
    decisionMakers: [{ fullName: "Asha Rao", designation: "Founder", company: "Brand", publicProfileUrl: "https://linkedin.com/in/asha", publicBusinessEmail: null, publicBusinessPhone: null, sourceUrl: "https://brand.in/about", verificationStatus: "unavailable", confidence: "medium", evidenceQuote: "Founded by Asha Rao", isPrimary: true, notes: null }],
    rawAiScores: {
      product_relevance: { rating: 5, reason: "Strong skincare D2C fit", fact_indexes: [0] },
      whatsapp_opportunity: { rating: 4, reason: "Active WhatsApp channel observed", fact_indexes: [1, 2] },
      engagement_complexity: { rating: 4, reason: "Order tracking & multi-channel support", fact_indexes: [2] },
    },
  });
  assert.equal(scored.confidence, "high");
  assert.equal(scored.qualificationStatus, "qualified");
  assert.ok(scored.totalScore >= 70);
});

test("Outreach agent blocks unimplemented integrations (Shopify/BiteSpeed) and fake ROI claims", async () => {
  assert.equal(validateOutreachClaims("Our native Shopify integration doubles conversions").safe, false);
  assert.equal(validateOutreachClaims("Better than BiteSpeed for D2C").safe, false);
  assert.equal(validateOutreachClaims("Guaranteed 30% ROI boost").safe, false);
  assert.equal(validateOutreachClaims("AI-powered WhatsApp assistant with business-specific FAQ responses and customer memory.").safe, true);

  const generated = await generatePersonalizedOutreach({
    prospectName: "Sample Skincare",
    websiteUrl: "https://sampleskin.in",
    industry: "Skincare",
    senderBusiness: {
      name: "ClientWeb",
      products_services: "AI WhatsApp automation",
      value_propositions: "Business-specific WhatsApp AI with customer memory",
      verified_capabilities: ["WhatsApp Business Cloud API Integration", "Customer-Specific Memory"],
    },
    verifiedFacts: [
      { topic: "support", kind: "verified_fact", claim: "WhatsApp support listed", quote: "Reach us on WhatsApp for order help", sourceUrl: "https://sampleskin.in/contact", pageType: "contact", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    ],
    recommendedOpportunity: "FAQ & order enquiry handling",
    primaryContact: null,
    apiKeyOverride: null,
  });
  assert.equal(generated.drafts.length, 4);
  const liNote = generated.drafts.find((d) => d.channel === "linkedin" && d.messageType === "connection_note");
  assert.ok(liNote && liNote.body.length <= 300);
});

test("Reply intelligence deterministically suppresses opt-outs and negative replies", async () => {
  const unsub = await classifyProspectReply({
    replyBody: "Please unsubscribe me and remove me from your mailing list.",
    prospectName: "Acme",
    senderBusinessName: "ClientWeb",
    channel: "email",
    apiKeyOverride: null,
  });
  assert.equal(unsub.classification, "unsubscribed");
  assert.equal(unsub.suppressContact, true);
  assert.equal(unsub.haltFollowups, true);
  assert.equal(unsub.suggestedFollowupDraft, null);

  const meeting = await classifyProspectReply({
    replyBody: "Sounds interesting! Can we book a quick demo call tomorrow?",
    prospectName: "Acme",
    senderBusinessName: "ClientWeb",
    channel: "email",
    apiKeyOverride: null,
  });
  assert.equal(meeting.classification, "meeting_requested");
  assert.equal(meeting.haltFollowups, true);
});

test("Unsubscribe tokens, Resend webhook signatures, LinkedIn & WhatsApp gates fail closed", async () => {
  const secret = "test-unsubscribe-secret-1234567890";
  const token = createUnsubscribeToken(
    { businessId: "b1", prospectId: "p1", email: "Founder@Brand.in" },
    { secretOverride: secret },
  );
  assert.ok(token);
  const verified = verifyUnsubscribeToken(token, { secretOverride: secret });
  assert.equal(verified?.email, "founder@brand.in");
  assert.equal(verifyUnsubscribeToken(token + "tamper", { secretOverride: secret }), null);
  assert.equal(verifyUnsubscribeToken(token, { secretOverride: "wrong-secret-0987654321" }), null);

  const rawBody = JSON.stringify({ type: "email.delivered", data: { email_id: "em_1" } });
  const ts = String(Math.floor(Date.now() / 1000));
  const whKey = crypto.randomBytes(16).toString("base64");
  const expectedSig = crypto
    .createHmac("sha256", Buffer.from(whKey, "base64"))
    .update(`msg_1.${ts}.${rawBody}`)
    .digest("base64");
  assert.equal(
    verifyResendWebhookSignature({
      rawBody,
      svixId: "msg_1",
      svixTimestamp: ts,
      svixSignature: `v1,${expectedSig}`,
      secretOverride: `whsec_${whKey}`,
    }),
    true,
  );
  assert.equal(
    verifyResendWebhookSignature({
      rawBody,
      svixId: "msg_1",
      svixTimestamp: ts,
      svixSignature: `v1,bad`,
      secretOverride: `whsec_${whKey}`,
    }),
    false,
  );

  const uncfgSend = await sendEmailViaResend({
    to: "hi@brand.in",
    subject: "Hello",
    text: "World",
    idempotencyKey: "k1",
    configOverride: { apiKey: null, from: null },
  });
  assert.equal(uncfgSend.ok, false);
  assert.equal(uncfgSend.errorCode, "unconfigured");

  assert.equal(validateLinkedInProfileUrl("https://www.linkedin.com/in/example"), "https://www.linkedin.com/in/example");
  assert.equal(validateLinkedInProfileUrl("https://evil.com/in/example"), null);
  assert.equal(checkLinkedInDraftConstraints({ body: "a".repeat(320), isConnectionNote: true }).ok, false);

  assert.equal(
    evaluateWhatsAppSendCompliance({
      consentVerified: false,
      templateName: "intro",
      recipientPhone: "+919876543210",
      configOverride: { configured: true },
    }).allowed,
    false,
  );
});

test("Browser Research Agent blocks restricted social domains and extracts multi-page ecommerce signals", async () => {
  const blocked = await runBrowserResearch({ websiteUrl: "https://www.linkedin.com/company/test" });
  assert.equal(blocked.pages.length, 0);
  assert.ok(blocked.failedUrls.length > 0);

  const report = await runBrowserResearch({
    websiteUrl: "https://examplebrand.in/",
    maxPages: 2,
    dnsResolver: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes("contact")) {
        return new Response(
          `<html><title>Contact</title><body><p>Email care@examplebrand.in or WhatsApp us at https://wa.me/919876543210. Founded by Meera Nair.</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response(
        `<html><head><title>ExampleBrand</title><meta name="description" content="Natural skincare serums made in India for daily routines." /><script src="https://cdn.shopify.com/app.js"></script></head><body><a href="/pages/contact">Contact</a><a href="https://www.linkedin.com/company/examplebrand">LinkedIn</a><p>Prices from ₹499 to ₹1,299. Available on Nykaa.</p></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    },
  });
  assert.equal(report.pages.length, 2);
  assert.ok(report.ecommerceStack.includes("Shopify"));
  assert.equal(report.whatsappDetected, true);
  assert.equal(report.companyLinkedInUrl, "https://www.linkedin.com/company/examplebrand");
  assert.ok(report.allEmails.includes("care@examplebrand.in"));
  assert.ok(report.leadershipMentions.some((l) => l.name === "Meera Nair"));
});
