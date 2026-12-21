import test from "node:test";
import assert from "node:assert/strict";

const { getSalesAgentTavilyApiKey, getSalesAgentRuntimeSummary } = await import("@/lib/config/env");
const { callStructuredAI } = await import("@/lib/ai/provider");
const { interpretFollowUpInstruction, planCampaignFromPrompt } = await import("@/lib/agents/planner");
const { generatePersonalizedOutreach } = await import("@/lib/agents/outreach");
const { buildTavilySearchQueries } = await import("@/lib/discovery/providers/tavily");
const { isLiveSearchProvider, listConfiguredSearchProviders } = await import("@/lib/discovery/providers/index");
const { matchInboundMessageToThread } = await import("@/lib/outreach/gmail/sync");
const { runLiveProviderReadinessAudit } = await import("@/lib/server/readiness");

test("env reader strips accidental surrounding quotes without exposing secrets", () => {
  assert.equal(getSalesAgentTavilyApiKey(' "tvly-test-key-123" '), "tvly-test-key-123");
  assert.equal(getSalesAgentTavilyApiKey("'tvly-single-456'"), "tvly-single-456");
  assert.equal(getSalesAgentTavilyApiKey('""'), null);
  assert.equal(getSalesAgentTavilyApiKey("   "), null);

  const summary = getSalesAgentRuntimeSummary();
  assert.equal(Array.isArray(summary.configuredSearchProviders), true);
  assert.equal(typeof summary.gmailConfigured, "boolean");
  assert.equal(typeof summary.resendConfigured, "boolean");
  assert.equal(summary.autoSendEnabled, false);
});

test("Tavily query builder honors multiple planner queries and fallback ordering works", () => {
  const queries = buildTavilySearchQueries({
    businessName: "ClientWeb",
    businessIndustry: "SaaS",
    targetCountries: ["India"],
    targetIndustries: ["Skincare"],
    targetCountry: "India",
    targetLocation: null,
    targetIndustry: "Skincare",
    targetBusinessType: null,
    keywords: [],
    maxResults: 30,
    customQuery: "fallback single query",
    searchQueries: [
      "India D2C skincare brands official website",
      "India skincare online store WhatsApp support",
      "India emerging beauty brands contact",
    ],
  });
  assert.equal(queries.length, 3);
  assert.equal(isLiveSearchProvider("tavily"), true);
  assert.equal(isLiveSearchProvider("serper"), true);
  assert.equal(isLiveSearchProvider("brave"), true);
  assert.equal(isLiveSearchProvider("csv"), false);

  const prevTavily = process.env.SALES_AGENT_TAVILY_API_KEY;
  const prevSerper = process.env.SALES_AGENT_SERPER_API_KEY;
  try {
    process.env.SALES_AGENT_TAVILY_API_KEY = "test-tavily";
    process.env.SALES_AGENT_SERPER_API_KEY = "test-serper";
    const ordered = listConfiguredSearchProviders("serper");
    assert.equal(ordered[0]?.kind, "serper");
    assert.equal(ordered[1]?.kind, "tavily");
  } finally {
    if (prevTavily === undefined) delete process.env.SALES_AGENT_TAVILY_API_KEY;
    else process.env.SALES_AGENT_TAVILY_API_KEY = prevTavily;
    if (prevSerper === undefined) delete process.env.SALES_AGENT_SERPER_API_KEY;
    else process.env.SALES_AGENT_SERPER_API_KEY = prevSerper;
  }
});

test("Planner captures Shopify/local/exclusion prompts and new follow-up intents", async () => {
  const planned = await planCampaignFromPrompt({
    prompt:
      "i want to do outreach to many local businesses who are currently operating through shopify or their own website and need my services. do not look for very highly established companies as of now.",
    apiKeyOverride: null,
  });
  assert.ok(planned.spec.targetIndustries.includes("E-commerce & D2C"));
  assert.ok(planned.spec.searchQueries.some((q) => /shopify/i.test(q)));
  assert.ok(planned.spec.exclusions.length >= 1);
  assert.ok(planned.spec.companySizeOrMaturity);
  assert.ok(planned.spec.searchQueries.length >= 2);

  const discoverMore = await interpretFollowUpInstruction({
    instruction: "Find 20 more companies in skincare",
    apiKeyOverride: null,
  });
  assert.equal(discoverMore.actionType, "discover_more");
  assert.equal(discoverMore.requestedCount, 20);
  assert.ok(discoverMore.newIndustries?.includes("E-commerce & D2C"));

  const excludeContacted = await interpretFollowUpInstruction({
    instruction: "Exclude companies already contacted.",
    apiKeyOverride: null,
  });
  assert.equal(excludeContacted.actionType, "filter_prospects");
  assert.equal(excludeContacted.excludeAlreadyContacted, true);

  const prioEmail = await interpretFollowUpInstruction({
    instruction: "Prioritise companies with verified business email addresses.",
    apiKeyOverride: null,
  });
  assert.equal(prioEmail.actionType, "reprioritize");
  assert.equal(prioEmail.prioritizeVerifiedEmail, true);

  const rewrite = await interpretFollowUpInstruction({
    instruction: "Rewrite all outreach messages in a shorter, more conversational style.",
    apiKeyOverride: null,
  });
  assert.equal(rewrite.actionType, "rewrite_drafts");
});

test("callStructuredAI falls back from fast model to strong model on malformed JSON", async () => {
  const modelsCalled = [];
  const result = await callStructuredAI({
    task: "extraction",
    apiKeyOverride: "test-key",
    maxRetries: 0,
    systemPrompt: "return json",
    userPayload: { x: 1 },
    validate: (raw) =>
      raw && typeof raw === "object" && raw.ok === true
        ? { ok: true, value: { ok: true } }
        : { ok: false, error: "bad" },
    fetchImpl: async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}"));
      modelsCalled.push(parsedBody.model);
      if (modelsCalled.length === 1) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "not-json" } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(result.ok, true);
  assert.equal(modelsCalled.length, 2);
  assert.notEqual(modelsCalled[0], modelsCalled[1]);
});

test("generatePersonalizedOutreach filters fallback drafts by requested channels", async () => {
  const out = await generatePersonalizedOutreach({
    prospectName: "Sample Brand",
    websiteUrl: "https://samplebrand.in",
    industry: "Skincare",
    senderBusiness: {
      name: "ClientWeb",
      products_services: "WhatsApp AI assistant",
      value_propositions: "Business-specific WhatsApp AI",
      verified_capabilities: ["WhatsApp Business Cloud API Integration"],
    },
    verifiedFacts: [
      {
        topic: "whatsapp",
        kind: "signal",
        claim: "Direct WhatsApp link listed",
        quote: "wa.me/919876543210",
        sourceUrl: "https://samplebrand.in/contact",
        pageType: "contact",
        httpStatus: 200,
        confidence: "high",
        retrievedAt: new Date().toISOString(),
      },
    ],
    recommendedOpportunity: "FAQ automation",
    primaryContact: null,
    channels: ["email"],
    apiKeyOverride: null,
  });
  assert.ok(out.drafts.length > 0);
  assert.ok(out.drafts.every((d) => d.channel === "email"));
});

test("matchInboundMessageToThread refuses short subject false-positive matches", () => {
  const msg = {
    id: "m_new",
    threadId: "thr_unrelated",
    labelIds: ["INBOX"],
    payload: {
      headers: [
        { name: "From", value: "founder@brand.in" },
        { name: "Subject", value: "Re: Hi there regarding invoice" },
      ],
    },
  };
  const match = matchInboundMessageToThread(msg, "info.clientweb@gmail.com", [
    {
      id: "t1",
      business_id: "b1",
      campaign_id: "c1",
      prospect_id: "p1",
      gmail_message_id: "gm_1",
      gmail_thread_id: "thr_1",
      rfc_message_id: "<rfc-1@gmail.com>",
      recipient_email: "founder@brand.in",
      sender_email: "info.clientweb@gmail.com",
      subject: "Hi",
    },
  ]);
  assert.equal(match, null);
});

test("runLiveProviderReadinessAudit tests live Groq/Tavily responses without leaking keys", async () => {
  const prevEnv = {
    groq: process.env.SALES_AGENT_GROQ_API_KEY,
    tavily: process.env.SALES_AGENT_TAVILY_API_KEY,
    admin: process.env.SALES_AGENT_ADMIN_EMAILS,
    site: process.env.NEXT_PUBLIC_SITE_URL,
  };
  const fakeGroqSecret = "gsk_super_secret_never_leak_999";
  const fakeTavilySecret = "tvly_super_secret_never_leak_888";
  try {
    process.env.SALES_AGENT_GROQ_API_KEY = fakeGroqSecret;
    process.env.SALES_AGENT_TAVILY_API_KEY = fakeTavilySecret;
    process.env.SALES_AGENT_ADMIN_EMAILS = "admin@example.com";
    process.env.NEXT_PUBLIC_SITE_URL = "https://sales-agent.example.com";

    const mockSupabase = {
      from: () => ({
        select: () => ({
          limit: async () => ({ data: [], error: null }),
          then: undefined,
          count: 1,
          error: null,
        }),
      }),
    };
    // Support awaited select with head: true
    mockSupabase.from = () => ({
      select: (_cols, opts) => {
        if (opts?.head) return Promise.resolve({ data: null, count: 1, error: null });
        return { limit: async () => ({ data: [], error: null }) };
      },
    });

    const report = await runLiveProviderReadinessAudit({
      supabase: mockSupabase,
      businessId: null,
      checkSearchApis: true,
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes("api.groq.com")) {
          return new Response(
            JSON.stringify({
              data: [{ id: "openai/gpt-oss-120b" }, { id: "openai/gpt-oss-20b" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (u.includes("api.tavily.com")) {
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes(fakeGroqSecret), false);
    assert.equal(serialized.includes(fakeTavilySecret), false);
    assert.equal(report.checks.find((c) => c.id === "groq")?.status, "ok");
    assert.equal(report.checks.find((c) => c.id === "tavily")?.status, "invalid_key");
    assert.equal(report.overallStatus, "blocked");
  } finally {
    if (prevEnv.groq === undefined) delete process.env.SALES_AGENT_GROQ_API_KEY;
    else process.env.SALES_AGENT_GROQ_API_KEY = prevEnv.groq;
    if (prevEnv.tavily === undefined) delete process.env.SALES_AGENT_TAVILY_API_KEY;
    else process.env.SALES_AGENT_TAVILY_API_KEY = prevEnv.tavily;
    if (prevEnv.admin === undefined) delete process.env.SALES_AGENT_ADMIN_EMAILS;
    else process.env.SALES_AGENT_ADMIN_EMAILS = prevEnv.admin;
    if (prevEnv.site === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = prevEnv.site;
  }
});
