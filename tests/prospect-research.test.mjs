import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { buildAssessment, buildOutreachDrafts, SCORE_WEIGHTS } =
  await import("@/lib/research/assessment");
const { estimateGroqCostUsd } = await import("@/lib/config/groq-pricing");
const { parseProspectCsv } = await import("@/lib/discovery/providers/csv");
const { normalizeProspectCandidate } = await import("@/lib/discovery/normalizer");

const sources = [{
  url: "https://example.com/",
  text: "Our store sells face serums and moisturisers. Contact our customer care team for order returns. Shop online for delivery across India.",
}];

test("research keeps only quotes present in the supplied source", () => {
  const result = buildAssessment({
    facts: [
      { topic: "products", quote: "Our store sells face serums and moisturisers.", source_index: 0 },
      { topic: "whatsapp", quote: "Contact us on WhatsApp any time.", source_index: 0 },
    ],
    scores: {
      relevance: { rating: 5, fact_indexes: [0], reason: "Product fit." },
      whatsapp_opportunity: { rating: 5, fact_indexes: [1], reason: "Existing channel." },
    },
  }, sources);
  assert.equal(result.facts.length, 1);
  assert.equal(result.components.relevance, 20);
  assert.equal(result.components.whatsapp_opportunity, 0);
  assert.equal(result.confidence, "low");
  assert.ok(result.unknowns.some(value => value.includes("whatsapp")));
});

test("potential WhatsApp opportunities are capped without an observed channel", () => {
  const result = buildAssessment({
    facts: [{ topic: "support", quote: "Contact our customer care team for order returns.", source_index: 0 }],
    scores: {
      whatsapp_opportunity: { rating: 5, fact_indexes: [0], reason: "Support questions could be handled." },
      contactability: { rating: 5, fact_indexes: [0], reason: "Support exists." },
    },
  }, sources);
  assert.equal(result.components.whatsapp_opportunity, 8);
  assert.equal(result.components.contactability, 0);
  assert.equal(Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0), 100);
});

test("drafts use a sourced detail and require facts", () => {
  const input = { prospectName: "Example", senderBusiness: "ClientWeb", opportunity: "order questions" };
  assert.deepEqual(buildOutreachDrafts({ ...input, facts: [] }), []);
  const drafts = buildOutreachDrafts({
    ...input,
    facts: [{ topic: "products", quote: "Our store sells face serums.", url: "https://example.com/" }],
  });
  assert.equal(drafts.length, 4);
  assert.deepEqual(drafts.map(d => d.channel), ["email", "linkedin", "linkedin", "other"]);
  assert.ok(drafts.every(d => d.body.includes("Our store sells face serums.")));
});

test("published rate estimates are restricted to the priced model", () => {
  assert.equal(estimateGroqCostUsd("openai/gpt-oss-120b", 1_000_000, 1_000_000), 1.04);
  assert.equal(estimateGroqCostUsd("other-model", 100, 100), null);
});

test("the prepared import parses and preserves source excerpts", async () => {
  const csv = readFileSync("docs/prospect-research/india-d2c-whatsapp-pilot.csv", "utf8");
  const parsed = parseProspectCsv(csv);
  assert.equal(parsed.candidates.length, 34);
  assert.equal(new Set(parsed.candidates.map(candidate => candidate.domain)).size, 34);
  const candidate = parsed.candidates.find(value => value.rawRow?.source_evidence);
  assert.ok(candidate);
  const result = await normalizeProspectCandidate({
    candidate,
    extractedWebsite: null,
    campaignContext: { targetCountry: "India", targetIndustry: null, targetLocation: null, targetBusinessType: null },
    enableAiEnrichment: false,
  });
  assert.equal(result.prospect.discovery_metadata.source_evidence, candidate.rawRow.source_evidence.replace(/\s+/g, " ").trim());
});
