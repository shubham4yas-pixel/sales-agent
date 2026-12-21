import test from "node:test";
import assert from "node:assert/strict";

const {
  DEFAULT_MULTI_INDUSTRY_PORTFOLIO,
  extractGeographyAndLocation,
  getIndustryPlaybook,
  parseMultiIndustryTargets,
} = await import("@/lib/industries/taxonomy");
const { planCampaignFromPrompt } = await import("@/lib/agents/planner");
const { buildDiscoveryQueryPlans } = await import("@/lib/discovery/providers/tavily");
const { evaluateLeadQualification } = await import("@/lib/agents/qualification");
const {
  detectGenericCliches,
  generatePersonalizedOutreach,
  validateOutreachClaims,
} = await import("@/lib/agents/outreach");

test("Multi-industry planner parses dual industries, city locations, and diversifies when unspecified", async () => {
  const dual = parseMultiIndustryTargets(
    "Find 30 healthcare businesses and 30 real estate companies in India",
  );
  assert.equal(dual.length, 2);
  assert.equal(dual[0].industry, "Healthcare");
  assert.equal(dual[0].count, 30);
  assert.equal(dual[1].industry, "Real Estate");
  assert.equal(dual[1].count, 30);

  const dualPlan = await planCampaignFromPrompt({
    prompt:
      "Find 30 healthcare businesses and 30 real estate companies in India that could benefit from ClientWeb. Research their operations, identify founders and relevant decision-makers, find verified business emails, score their potential and prepare personalised sales emails.",
    apiKeyOverride: null,
  });
  assert.equal(dualPlan.spec.desiredProspectCount, 60);
  assert.ok(dualPlan.spec.targetIndustries.includes("Healthcare"));
  assert.ok(dualPlan.spec.targetIndustries.includes("Real Estate"));
  assert.ok((dualPlan.spec.queryPlans?.length ?? 0) >= 4);
  assert.ok(dualPlan.spec.queryPlans?.some((qp) => qp.industry === "Healthcare"));
  assert.ok(dualPlan.spec.queryPlans?.some((qp) => qp.industry === "Real Estate"));

  const eduPlan = await planCampaignFromPrompt({
    prompt: "Find 50 coaching institutes in Delhi NCR and prepare personalised outreach for admissions.",
    apiKeyOverride: null,
  });
  assert.equal(eduPlan.spec.desiredProspectCount, 50);
  assert.equal(eduPlan.spec.targetLocation, "Delhi NCR");
  assert.ok(eduPlan.spec.targetIndustries.includes("Education & Training"));

  const hotelGeo = extractGeographyAndLocation("Find 25 hotels in Bangalore");
  assert.equal(hotelGeo.country, "India");
  assert.equal(hotelGeo.location, "Bangalore");

  const unspecified = await planCampaignFromPrompt({
    prompt: "Find 40 growing businesses that receive lots of customer enquiries and need help responding faster.",
    apiKeyOverride: null,
  });
  assert.ok(unspecified.spec.targetIndustries.length >= DEFAULT_MULTI_INDUSTRY_PORTFOLIO.length);
  assert.equal(unspecified.spec.targetIndustries.includes("E-commerce & D2C"), false);
});

test("Discovery query plans stay industry-native and avoid D2C storefront phrasing", () => {
  const plans = buildDiscoveryQueryPlans({
    businessName: "ClientWeb",
    businessIndustry: "SaaS",
    targetCountries: ["India"],
    targetIndustries: ["Healthcare", "Real Estate"],
    targetCountry: "India",
    targetLocation: "Bangalore",
    targetIndustry: "Healthcare, Real Estate",
    targetBusinessType: null,
    keywords: [],
    maxResults: 40,
  });
  assert.ok(plans.length >= 2);
  assert.ok(plans.some((p) => p.industry === "Healthcare"));
  assert.ok(plans.some((p) => p.industry === "Real Estate"));
  assert.equal(
    plans.some((p) => /shopify|online store|d2c/i.test(p.query)),
    false,
  );
});

test("Qualification does not inflate bare WhatsApp mentions and scores non-ecommerce verticals fairly", () => {
  const bareWaReport = {
    primaryUrl: "https://clinic-a.in",
    normalizedDomain: "clinic-a.in",
    pages: [
      {
        requestedUrl: "https://clinic-a.in",
        finalUrl: "https://clinic-a.in",
        pageType: "homepage",
        httpStatus: 200,
        title: "Clinic A",
        metaDescription: "Clinic",
        textExcerpt: "WhatsApp mentioned in footer.",
        emails: [],
        phones: [],
        socialLinks: [],
        whatsappDetected: true,
        whatsappSignals: ["WhatsApp mentioned in public page text"],
        ecommerceSignals: [],
        supportChannels: [],
        pricingHints: [],
        growthSignals: [],
        leadershipMentions: [],
        fetchedAt: new Date().toISOString(),
        fetchMethod: "http_ssrf_safe",
        fetchError: null,
      },
    ],
    failedUrls: [],
    companyLinkedInUrl: null,
    allEmails: [],
    allPhones: [],
    ecommerceStack: [],
    supportChannels: [],
    whatsappDetected: true,
    whatsappSignals: ["WhatsApp mentioned in public page text"],
    pricingHints: [],
    growthSignals: [],
    leadershipMentions: [],
    socialLinks: {},
    retrievedAt: new Date().toISOString(),
  };

  const bareScored = evaluateLeadQualification({
    industry: "Healthcare",
    verifiedFacts: [
      {
        topic: "whatsapp",
        kind: "signal",
        claim: "WhatsApp mentioned",
        quote: "WhatsApp",
        sourceUrl: "https://clinic-a.in",
        pageType: "homepage",
        httpStatus: 200,
        confidence: "low",
        retrievedAt: new Date().toISOString(),
      },
    ],
    browserReport: bareWaReport,
    decisionMakers: [],
  });
  assert.ok(bareScored.dimensions.whatsapp_opportunity.score <= 7);

  const hospitalReport = {
    ...bareWaReport,
    pages: [
      { ...bareWaReport.pages[0], pageType: "homepage" },
      { ...bareWaReport.pages[0], pageType: "contact", finalUrl: "https://clinic-a.in/appointments" },
      { ...bareWaReport.pages[0], pageType: "team", finalUrl: "https://clinic-a.in/doctors" },
    ],
    allEmails: ["info@clinic-a.in"],
    allPhones: ["+919876543210"],
    supportChannels: ["Email enquiry/support", "Phone enquiry desk", "Appointment / consultation booking"],
    growthSignals: ["Multi-location footprint mentioned: 5 branches"],
    whatsappDetected: false,
    whatsappSignals: [],
  };

  const hospitalScored = evaluateLeadQualification({
    industry: "Healthcare",
    verifiedFacts: [
      { topic: "products", kind: "verified_fact", claim: "Multispeciality care", quote: "Multispeciality", sourceUrl: "https://clinic-a.in", pageType: "homepage", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
      { topic: "support", kind: "verified_fact", claim: "Book an appointment", quote: "Book an appointment", sourceUrl: "https://clinic-a.in/appointments", pageType: "contact", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
      { topic: "leadership", kind: "verified_fact", claim: "Medical Director Dr. Rao", quote: "Medical Director Dr. Rao", sourceUrl: "https://clinic-a.in/doctors", pageType: "team", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
      { topic: "growth", kind: "signal", claim: "5 branches", quote: "5 branches", sourceUrl: "https://clinic-a.in", pageType: "homepage", httpStatus: 200, confidence: "medium", retrievedAt: new Date().toISOString() },
    ],
    browserReport: hospitalReport,
    decisionMakers: [
      {
        fullName: "Dr. Rao",
        designation: "Medical Director",
        company: "Clinic A",
        publicProfileUrl: null,
        publicBusinessEmail: null,
        publicBusinessPhone: null,
        sourceUrl: "https://clinic-a.in/doctors",
        verificationStatus: "unavailable",
        confidence: "medium",
        evidenceQuote: "Medical Director Dr. Rao",
        isPrimary: true,
        notes: null,
      },
    ],
  });
  assert.ok(hospitalScored.dimensions.ecommerce_maturity.score >= 10);
  assert.ok(hospitalScored.recommendedUseCase.startsWith("Healthcare:"));
});

test("Outreach generator writes substantive, industry-tailored, privacy-safe emails without clichés", async () => {
  const sender = {
    name: "ClientWeb",
    products_services: "AI-powered WhatsApp automation over WhatsApp Cloud API",
    value_propositions: "Business-specific responses with customer conversation memory",
    verified_capabilities: ["WhatsApp Business Cloud API Integration", "Customer Conversation Memory"],
  };

  const healthcare = await generatePersonalizedOutreach({
    prospectName: "Sahyadri Care Clinic",
    websiteUrl: "https://sahyadricare.in",
    industry: "Healthcare",
    senderBusiness: sender,
    verifiedFacts: [
      { topic: "support", kind: "verified_fact", claim: "OPD timings 9 AM - 8 PM", quote: "Book an appointment for OPD timings 9 AM - 8 PM", sourceUrl: "https://sahyadricare.in/appointments", pageType: "contact", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
      { topic: "products", kind: "verified_fact", claim: "Dental, skin, and diagnostics", quote: "Dental, skin, and diagnostic packages across 3 centres", sourceUrl: "https://sahyadricare.in/services", pageType: "products", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    ],
    recommendedOpportunity: getIndustryPlaybook("Healthcare").potentialUseCases[0],
    primaryContact: {
      fullName: "Dr. Meera Nair",
      designation: "Medical Director",
      company: "Sahyadri Care Clinic",
      publicProfileUrl: null,
      publicBusinessEmail: null,
      publicBusinessPhone: null,
      sourceUrl: "https://sahyadricare.in/doctors",
      verificationStatus: "unavailable",
      confidence: "medium",
      evidenceQuote: null,
      isPrimary: true,
      notes: null,
    },
    channels: ["email"],
    apiKeyOverride: null,
  });

  const hcEmail = healthcare.drafts.find((d) => d.approach === "business_specific");
  assert.ok(hcEmail);
  const wordCount = hcEmail.body.trim().split(/\s+/).length;
  assert.ok(wordCount >= 115 && wordCount <= 200, `Expected 115-200 words, got ${wordCount}`);
  assert.ok(/non-clinical|privacy/i.test(hcEmail.body));
  assert.equal(validateOutreachClaims(hcEmail.body).safe, true);
  assert.equal(detectGenericCliches(hcEmail.body).length, 0);

  const realEstate = await generatePersonalizedOutreach({
    prospectName: "Deccan Crest Realty",
    websiteUrl: "https://deccancrest.in",
    industry: "Real Estate",
    senderBusiness: sender,
    verifiedFacts: [
      { topic: "products", kind: "verified_fact", claim: "Residential projects", quote: "3 ongoing residential projects in Pune with site visits", sourceUrl: "https://deccancrest.in/projects", pageType: "products", httpStatus: 200, confidence: "high", retrievedAt: new Date().toISOString() },
    ],
    recommendedOpportunity: getIndustryPlaybook("Real Estate").potentialUseCases[0],
    primaryContact: null,
    channels: ["email"],
    apiKeyOverride: null,
  });
  const reEmail = realEstate.drafts.find((d) => d.approach === "business_specific");
  assert.ok(reEmail && /site visit|property enquiries/i.test(`${reEmail.subject} ${reEmail.body}`));

  assert.equal(validateOutreachClaims("Our platform is HIPAA-certified and diagnoses patients").safe, false);
  assert.equal(validateOutreachClaims("Provides legal advice automatically").safe, false);
  assert.ok(detectGenericCliches("I hope this email finds you well. This is a game-changer!").length >= 2);
});
