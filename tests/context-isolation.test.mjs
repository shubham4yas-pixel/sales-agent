import test from "node:test";
import assert from "node:assert/strict";

const { resolveBusinessAndCampaignSelection } = await import("@/lib/data/context");
const { validateBusinessInput } = await import("@/lib/data/businesses");
const { validateCampaignInput } = await import("@/lib/data/campaigns");
const { performSwitchActiveBusiness, performSwitchActiveCampaign } =
  await import("@/app/actions/context");
const { performCreateCampaign } = await import("@/app/actions/campaigns");
const { performCreateBusiness } = await import("@/app/actions/businesses");

const BIZ_CLIENTWEB = "11111111-1111-4111-8111-111111111111";
const BIZ_AGENCY = "22222222-2222-4222-8222-222222222222";
const CAMP_CW_INDIA = "33333333-3333-4333-8333-333333333333";
const CAMP_AGENCY_US = "44444444-4444-4444-8444-444444444444";

const SAMPLE_BUSINESSES = [
  { id: BIZ_CLIENTWEB, name: "ClientWeb", status: "active" },
  { id: BIZ_AGENCY, name: "Growth Studio", status: "active" },
];

const SAMPLE_CAMPAIGNS = [
  { id: CAMP_CW_INDIA, business_id: BIZ_CLIENTWEB, name: "India WhatsApp", status: "active" },
  { id: CAMP_AGENCY_US, business_id: BIZ_AGENCY, name: "US SaaS Retainers", status: "active" },
];

test("resolveBusinessAndCampaignSelection prevents a campaign from leaking across businesses", () => {
  const resolved = resolveBusinessAndCampaignSelection({
    businesses: SAMPLE_BUSINESSES,
    campaigns: SAMPLE_CAMPAIGNS,
    requestedBusinessId: BIZ_CLIENTWEB,
    requestedCampaignId: CAMP_AGENCY_US,
  });

  assert.equal(resolved.activeBusiness.id, BIZ_CLIENTWEB);
  assert.equal(resolved.businessCampaigns.length, 1);
  assert.equal(resolved.businessCampaigns[0].id, CAMP_CW_INDIA);
  assert.equal(resolved.activeCampaign.id, CAMP_CW_INDIA);
  assert.notEqual(resolved.activeCampaign.id, CAMP_AGENCY_US);
});

test("performSwitchActiveBusiness clears or rebinds campaign cookie to the new business", async () => {
  let savedCookies = null;
  const res = await performSwitchActiveBusiness(BIZ_AGENCY, {
    verifyAdmin: async () => ({ ok: true, message: "ok" }),
    findBusiness: async (id) => (id === BIZ_AGENCY ? { id } : null),
    findDefaultCampaignForBusiness: async () => null,
    findCampaign: async () => null,
    setCookies: async (b, c) => {
      savedCookies = { b, c };
    },
    revalidate: () => {},
  });

  assert.equal(res.ok, true);
  assert.deepEqual(savedCookies, { b: BIZ_AGENCY, c: null });
});

test("performSwitchActiveCampaign blocks cross-business mismatch unless explicit sync is requested", async () => {
  let savedCookies = null;
  const deps = {
    verifyAdmin: async () => ({ ok: true, message: "ok" }),
    findBusiness: async () => null,
    findDefaultCampaignForBusiness: async () => null,
    findCampaign: async (id) =>
      id === CAMP_AGENCY_US
        ? { id: CAMP_AGENCY_US, business_id: BIZ_AGENCY }
        : null,
    setCookies: async (b, c) => {
      savedCookies = { b, c };
    },
    revalidate: () => {},
  };

  const blocked = await performSwitchActiveCampaign(
    {
      rawCampaignId: CAMP_AGENCY_US,
      currentBusinessId: BIZ_CLIENTWEB,
      syncBusinessIfNeeded: false,
    },
    deps,
  );
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /Context isolation violation/i);
  assert.equal(savedCookies, null);

  const synced = await performSwitchActiveCampaign(
    {
      rawCampaignId: CAMP_AGENCY_US,
      currentBusinessId: BIZ_CLIENTWEB,
      syncBusinessIfNeeded: true,
    },
    deps,
  );
  assert.equal(synced.ok, true);
  assert.deepEqual(savedCookies, { b: BIZ_AGENCY, c: CAMP_AGENCY_US });
});

test("performCreateCampaign requires an existing business profile and valid payload", async () => {
  const missingBusiness = await performCreateCampaign(
    {
      business_id: BIZ_CLIENTWEB,
      name: "D2C Pilots",
      status: "active",
    },
    {
      verifyAdmin: async () => ({ ok: true, userId: "admin-1", message: "ok" }),
      verifyBusinessExists: async () => false,
      insertCampaign: async () => ({ data: null, error: null }),
    },
  );
  assert.equal(missingBusiness.ok, false);
  assert.match(missingBusiness.message, /does not exist/i);

  const validBiz = validateBusinessInput({
    name: "Acme Consulting",
    website_url: "example.com",
    supported_countries: "India, Singapore",
    verified_capabilities: "Advisory audits\nPipeline strategy",
  });
  assert.equal(validBiz.ok, true);
  assert.equal(validBiz.data.website_url, "https://example.com/");
  assert.deepEqual(validBiz.data.supported_countries, ["India", "Singapore"]);
  assert.deepEqual(validBiz.data.verified_capabilities, [
    "Advisory audits",
    "Pipeline strategy",
  ]);

  const invalidCamp = validateCampaignInput({
    business_id: "not-a-uuid",
    name: "Q1 Campaign",
  });
  assert.equal(invalidCamp.ok, false);
});

test("Business and campaign mutations sanitize raw database errors and enforce input bounds", async () => {
  const dbLeakAttempt = await performCreateBusiness(
    { name: "ClientWeb" },
    {
      verifyAdmin: async () => ({ ok: true, userId: "admin-1", message: "ok" }),
      insertBusiness: async () => ({
        data: null,
        error: 'duplicate key value violates unique constraint "sales_businesses_slug_key"',
      }),
    },
  );
  assert.equal(dbLeakAttempt.ok, false);
  assert.equal(dbLeakAttempt.message, "Unable to create business profile. Please try again.");
  assert.equal(dbLeakAttempt.message.includes("sales_businesses_slug_key"), false);

  const oversizedText = "x".repeat(4001);
  const longBiz = validateBusinessInput({
    name: "Valid Business",
    description: oversizedText,
  });
  assert.equal(longBiz.ok, false);

  const tooManyCaps = validateBusinessInput({
    name: "Valid Business",
    verified_capabilities: Array.from({ length: 51 }, (_, i) => `Cap ${i}`),
  });
  assert.equal(tooManyCaps.ok, false);

  const longCamp = validateCampaignInput({
    business_id: BIZ_CLIENTWEB,
    name: "Valid Campaign",
    objective: oversizedText,
  });
  assert.equal(longCamp.ok, false);

  const tooManyKeywords = validateCampaignInput({
    business_id: BIZ_CLIENTWEB,
    name: "Valid Campaign",
    search_keywords: Array.from({ length: 51 }, (_, i) => `kw-${i}`),
  });
  assert.equal(tooManyKeywords.ok, false);
});
