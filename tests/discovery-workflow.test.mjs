import test from "node:test";
import assert from "node:assert/strict";

const { parseProspectCsv } = await import("@/lib/discovery/providers/csv");
const { buildManualCandidate, parseUrlBatchInput } = await import(
  "@/lib/discovery/providers/url-batch"
);
const {
  buildTavilySearchQueries,
  TavilyDiscoveryProvider,
} = await import("@/lib/discovery/providers/tavily");
const {
  normalizeDomain,
  normalizeBusinessName,
  matchDuplicateProspectInList,
} = await import("@/lib/discovery/dedup");
const {
  createDiscoveryJob,
  controlDiscoveryJob,
  advanceDiscoveryJobStep,
} = await import("@/lib/discovery/jobs");
const { performReviewProspectDecision } = await import("@/app/actions/prospects");

test("CSV, URL batch, and manual parsers handle quoting, normalization, and deduplication", () => {
  const csv = [
    '\uFEFF"business_name","website","industry","country","location","public_email"',
    '"Aroma Wellness, Inc.","https://www.aromawellness.in/shop?utm=1","D2C Skincare","India","Mumbai","care@aromawellness.in"',
    '"Aroma Duplicate","","D2C","","",""',
    '"Aroma Repeat","https://aromawellness.in/about","D2C","","",""',
  ].join("\n");

  const parsedCsv = parseProspectCsv(csv);
  assert.equal(parsedCsv.rowsParsed, 3);
  assert.equal(parsedCsv.candidates.length, 2);
  assert.equal(parsedCsv.candidates[0]?.domain, "aromawellness.in");
  assert.equal(parsedCsv.candidates[0]?.companyName, "Aroma Wellness, Inc.");

  const batch = parseUrlBatchInput(
    "https://glowcraft.in\nGlow Duplicate | https://www.glowcraft.in/pages/faq\nnot a valid url\n",
    { country: "India", industry: "D2C Beauty" },
  );
  assert.equal(batch.candidates.length, 1);
  assert.equal(batch.candidates[0]?.domain, "glowcraft.in");
  assert.equal(batch.warnings.length, 2);

  const manual = buildManualCandidate({
    businessName: "Veda Teas",
    websiteUrl: "vedateas.in",
    country: "India",
  });
  assert.equal(manual.website, "https://vedateas.in/");
  assert.equal(manual.domain, "vedateas.in");
});

test("Domain normalization and business-scoped duplicate matching prevent false cross-business merges", () => {
  assert.equal(normalizeDomain("https://www.KayaSkin.CO.IN/products?id=1"), "kayaskin.co.in");
  assert.equal(normalizeBusinessName("PureRoots Botanicals Pvt. Ltd."), "pureroots botanicals pvt ltd");

  const existingInBusinessA = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      business_name: "PureRoots Botanicals Pvt Ltd",
      normalized_name: "pureroots botanicals pvt ltd",
      normalized_domain: "pureroots.in",
      country: "India",
    },
  ];

  const domainMatch = matchDuplicateProspectInList(
    { normalizedDomain: "pureroots.in", normalizedName: "pureroots shop", country: "India" },
    existingInBusinessA,
  );
  assert.equal(domainMatch.matchedProspectId, "11111111-1111-4111-8111-111111111111");
  assert.equal(domainMatch.matchedReason, "domain");

  const coreNameMatch = matchDuplicateProspectInList(
    { normalizedDomain: null, normalizedName: "pureroots botanicals", country: "India" },
    existingInBusinessA,
  );
  assert.equal(coreNameMatch.matchedProspectId, "11111111-1111-4111-8111-111111111111");
  assert.equal(coreNameMatch.matchedReason, "name");

  const isolatedBusinessBMatch = matchDuplicateProspectInList(
    { normalizedDomain: "pureroots.in", normalizedName: "pureroots botanicals", country: "India" },
    [],
  );
  assert.equal(isolatedBusinessBMatch.matchedProspectId, null);
});

test("Tavily provider builds campaign-aware queries and handles missing API key cleanly", async () => {
  const queries = buildTavilySearchQueries({
    businessName: "ClientWeb",
    businessIndustry: "SaaS",
    targetCountries: ["India"],
    targetIndustries: ["D2C E-commerce"],
    targetCountry: "India",
    targetLocation: "Mumbai",
    targetIndustry: "D2C Skincare",
    targetBusinessType: "D2C Brand",
    keywords: ["whatsapp support", "shopify store"],
    maxResults: 30,
  });
  assert.equal(queries.length, 2);
  assert.match(queries[0], /D2C Skincare/);
  assert.match(queries[0], /India/);

  const prevKey = process.env.SALES_AGENT_TAVILY_API_KEY;
  delete process.env.SALES_AGENT_TAVILY_API_KEY;
  try {
    const provider = new TavilyDiscoveryProvider();
    assert.equal(provider.isConfigured(), false);
    await assert.rejects(
      () =>
        provider.search({
          businessName: "ClientWeb",
          businessIndustry: "SaaS",
          targetCountries: ["India"],
          targetIndustries: ["D2C"],
          targetCountry: "India",
          targetLocation: null,
          targetIndustry: "D2C",
          targetBusinessType: null,
          keywords: ["ayurveda"],
          maxResults: 10,
        }),
      /SALES_AGENT_TAVILY_API_KEY/,
    );
  } finally {
    if (prevKey !== undefined) process.env.SALES_AGENT_TAVILY_API_KEY = prevKey;
  }
});

/**
 * In-memory Supabase mock scoped for testing checkpointed job steps, pause/resume,
 * batch isolation on SSRF/failed URLs, duplicate flagging, and strict business isolation.
 */
function createInMemoryDiscoverySupabase(seed) {
  const state = {
    sales_businesses: [...seed.businesses],
    sales_campaigns: [...seed.campaigns],
    sales_discovery_jobs: [...(seed.jobs ?? [])],
    sales_prospects: [...(seed.prospects ?? [])],
    sales_activities: [...(seed.activities ?? [])],
  };

  function makeTableBuilder(tableName) {
    const ctx = {
      filters: [],
      inFilters: [],
      orExpr: null,
      orderCol: null,
      orderAsc: true,
      limitCount: null,
      op: "select",
      insertRows: null,
      updatePatch: null,
    };

    const execute = async () => {
      const rows = state[tableName];

      const matchesRow = (row) => {
        for (const [col, val] of ctx.filters) {
          if (row[col] !== val) return false;
        }
        for (const [col, vals] of ctx.inFilters) {
          if (!vals.includes(row[col])) return false;
        }
        if (ctx.orExpr && tableName === "sales_discovery_jobs") {
          // Supports "step_locked_until.is.null,step_locked_until.lt.<iso>"
          const parts = ctx.orExpr.split(",");
          const nowPart = parts.find((p) => p.startsWith("step_locked_until.lt."));
          const cutoff = nowPart ? nowPart.replace("step_locked_until.lt.", "") : "";
          const valid =
            row.step_locked_until === null ||
            (cutoff && row.step_locked_until < cutoff);
          if (!valid) return false;
        }
        return true;
      };

      if (ctx.op === "insert") {
        const created = ctx.insertRows.map((item, idx) => {
          const id =
            item.id ??
            `${(state[tableName].length + idx + 1).toString().padStart(8, "0")}-1111-4111-8111-111111111111`;
          const full = {
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            failure_details: [],
            duplicates_flagged: 0,
            failed_items: 0,
            prospects_created: 0,
            processed_items: 0,
            candidates_found: 0,
            total_items: 0,
            attempt_count: 0,
            estimated_cost_usd: 0,
            step_lock_token: null,
            step_locked_until: null,
            error_message: null,
            started_at: null,
            paused_at: null,
            finished_at: null,
            possible_duplicate_of: null,
            duplicate_business_id: null,
            duplicate_dismissed: false,
            ...item,
            id,
          };
          state[tableName].push(full);
          return { ...full };
        });
        return {
          data: ctx.singleMode ? created[0] : created,
          error: null,
        };
      }

      if (ctx.op === "update") {
        const updated = [];
        for (let i = 0; i < rows.length; i++) {
          if (matchesRow(rows[i])) {
            rows[i] = { ...rows[i], ...ctx.updatePatch, updated_at: new Date().toISOString() };
            updated.push({ ...rows[i] });
          }
        }
        return {
          data: ctx.singleMode ? (updated[0] ?? null) : updated,
          error: null,
        };
      }

      let matched = rows.filter(matchesRow).map((r) => ({ ...r }));
      if (ctx.orderCol) {
        matched.sort((a, b) =>
          ctx.orderAsc
            ? String(a[ctx.orderCol] ?? "").localeCompare(String(b[ctx.orderCol] ?? ""))
            : String(b[ctx.orderCol] ?? "").localeCompare(String(a[ctx.orderCol] ?? "")),
        );
      }
      if (typeof ctx.limitCount === "number") {
        matched = matched.slice(0, ctx.limitCount);
      }
      if (ctx.singleMode) {
        return { data: matched[0] ?? null, error: null };
      }
      return { data: matched, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(payload) {
        ctx.op = "insert";
        ctx.insertRows = Array.isArray(payload) ? payload : [payload];
        return builder;
      },
      update(patch) {
        ctx.op = "update";
        ctx.updatePatch = patch;
        return builder;
      },
      eq(col, val) {
        ctx.filters.push([col, val]);
        return builder;
      },
      in(col, vals) {
        ctx.inFilters.push([col, vals]);
        return builder;
      },
      or(expr) {
        ctx.orExpr = expr;
        return builder;
      },
      order(col, opts) {
        ctx.orderCol = col;
        ctx.orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n) {
        ctx.limitCount = n;
        return builder;
      },
      single() {
        ctx.singleMode = true;
        return execute();
      },
      maybeSingle() {
        ctx.singleMode = true;
        return execute();
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };

    return builder;
  }

  return {
    state,
    from(tableName) {
      return makeTableBuilder(tableName);
    },
  };
}

test("Checkpointed discovery job handles chunking, pause/resume, SSRF failure isolation, duplicates, and business isolation", async () => {
  const businessA = "aaaaaaaa-1111-4111-8111-111111111111";
  const businessB = "bbbbbbbb-2222-4222-8222-222222222222";
  const campaignA = "cccccccc-3333-4333-8333-333333333333";
  const adminUser = "dddddddd-4444-4444-8444-444444444444";

  const existingInA = "eeeeeeee-5555-4555-8555-555555555555";
  const mockDb = createInMemoryDiscoverySupabase({
    businesses: [
      { id: businessA, name: "ClientWeb", industry: "SaaS", status: "active", supported_countries: ["India"], target_industries: ["D2C"] },
      { id: businessB, name: "AgencyTwo", industry: "Marketing", status: "active", supported_countries: ["USA"], target_industries: ["Retail"] },
    ],
    campaigns: [
      {
        id: campaignA,
        business_id: businessA,
        name: "India D2C Pilot",
        status: "active",
        target_country: "India",
        target_location: null,
        target_industry: "D2C",
        target_business_type: "Online Retail",
        search_keywords: ["whatsapp"],
        candidates_found: 0,
        prospects_created: 0,
      },
    ],
    prospects: [
      {
        id: existingInA,
        business_id: businessA,
        campaign_id: campaignA,
        business_name: "Existing Brand",
        normalized_name: "existing brand",
        normalized_domain: "existingbrand.in",
        country: "India",
        review_status: "approved",
      },
    ],
  });

  // Cross-business campaign check fails closed
  const crossBizCreate = await createDiscoveryJob({
    supabase: mockDb,
    adminUserId: adminUser,
    businessId: businessB,
    campaignId: campaignA,
    provider: "manual",
    candidates: [buildManualCandidate({ businessName: "Test", websiteUrl: "https://test.in" })],
  });
  assert.equal(crossBizCreate.ok, false);
  assert.equal(crossBizCreate.status, 404);

  // Create batch of 6 URLs (batchSize = 5 -> requires 2 steps; includes 1 SSRF & 1 duplicate)
  const batch = parseUrlBatchInput([
    "https://existingbrand.in/products",
    "http://127.0.0.1/secret",
    "https://brandthree.in",
    "https://brandfour.in",
    "https://brandfive.in",
    "https://brandsix.in",
  ].join("\n"));

  const created = await createDiscoveryJob({
    supabase: mockDb,
    adminUserId: adminUser,
    businessId: businessA,
    campaignId: campaignA,
    provider: "url_batch",
    candidates: batch.candidates,
    enableAiEnrichment: false,
  });
  assert.equal(created.ok, true);
  assert.equal(created.job.total_items, 6);

  const fetcher = async (url) => {
    if (url.includes("127.0.0.1")) {
      return {
        finalUrl: url,
        httpStatus: 0,
        title: null,
        metaDescription: null,
        companyNameHint: null,
        emails: [],
        phones: [],
        whatsappDetected: false,
        whatsappSignals: [],
        socialLinks: [],
        industryHint: null,
        locationHint: null,
        textExcerpt: "",
        fetchedAt: new Date().toISOString(),
        fetchError: "Private, loopback, or reserved IP addresses cannot be fetched.",
      };
    }
    return {
      finalUrl: url,
      httpStatus: 200,
      title: `Store ${url}`,
      metaDescription: "Indian D2C brand.",
      companyNameHint: null,
      emails: ["support@brand.in"],
      phones: ["+919876543210"],
      whatsappDetected: true,
      whatsappSignals: ["Direct WhatsApp link (wa.me / api.whatsapp.com)"],
      socialLinks: [],
      industryHint: "Store",
      locationHint: "Mumbai, India",
      textExcerpt: "Welcome to our D2C online store in India.",
      fetchedAt: new Date().toISOString(),
      fetchError: null,
    };
  };

  // Step 1 processes first 5 items without failing batch on SSRF URL
  const step1 = await advanceDiscoveryJobStep({
    supabase: mockDb,
    adminUserId: adminUser,
    jobId: created.job.id,
    businessId: businessA,
    fetchWebsiteFn: fetcher,
  });
  assert.equal(step1.ok, true);
  assert.equal(step1.processedInStep, 5);
  assert.equal(step1.job.status, "running");
  assert.equal(step1.job.failed_items, 1);
  assert.equal(step1.job.prospects_created, 4);
  assert.equal(step1.job.duplicates_flagged, 1);

  // Pause & confirm stepping does nothing while paused
  const paused = await controlDiscoveryJob({
    supabase: mockDb,
    jobId: created.job.id,
    businessId: businessA,
    action: "pause",
  });
  assert.equal(paused.ok, true);
  assert.equal(paused.job.status, "paused");

  const pausedStep = await advanceDiscoveryJobStep({
    supabase: mockDb,
    adminUserId: adminUser,
    jobId: created.job.id,
    businessId: businessA,
    fetchWebsiteFn: fetcher,
  });
  assert.equal(pausedStep.ok, true);
  assert.equal(pausedStep.processedInStep, 0);
  assert.equal(pausedStep.skippedReason, "Job is paused.");

  // Resume & complete remaining 6th item without duplicating earlier items
  const resumed = await controlDiscoveryJob({
    supabase: mockDb,
    jobId: created.job.id,
    businessId: businessA,
    action: "resume",
  });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.job.status, "queued");

  const step2 = await advanceDiscoveryJobStep({
    supabase: mockDb,
    adminUserId: adminUser,
    jobId: created.job.id,
    businessId: businessA,
    fetchWebsiteFn: fetcher,
  });
  assert.equal(step2.ok, true);
  assert.equal(step2.processedInStep, 1);
  assert.equal(step2.job.status, "completed");
  assert.equal(step2.job.prospects_created, 5);
  assert.equal(mockDb.state.sales_prospects.length, 6); // 1 seeded + 5 newly queued

  // Verify composite duplicate constraint invariant & review_status default
  const dupProspect = mockDb.state.sales_prospects.find((p) => p.possible_duplicate_of === existingInA);
  assert.ok(dupProspect);
  assert.equal(dupProspect.duplicate_business_id, businessA);
  assert.equal(dupProspect.review_status, "pending_review");

  // Cross-business review rejection check
  const crossBizReview = await performReviewProspectDecision(
    {
      prospectId: dupProspect.id,
      businessId: businessB,
      decision: "approve",
    },
    { supabase: mockDb, adminUserId: adminUser },
  );
  assert.equal(crossBizReview.ok, false);

  // Authorized approve & reject workflow
  const approved = await performReviewProspectDecision(
    {
      prospectId: dupProspect.id,
      businessId: businessA,
      decision: "approve",
    },
    { supabase: mockDb, adminUserId: adminUser },
  );
  assert.equal(approved.ok, true);
  assert.equal(
    mockDb.state.sales_prospects.find((p) => p.id === dupProspect.id)?.review_status,
    "approved",
  );
  assert.ok(
    mockDb.state.sales_activities.some(
      (a) => a.prospect_id === dupProspect.id && a.activity_type === "prospect_approved",
    ),
  );
});
