import type { SalesOutreachApproach, SalesOutreachChannel } from "@/types/database";

export const FACT_TOPICS = [
  "products", "audience", "sales_channels", "support", "whatsapp", "maturity", "contact",
] as const;
export type FactTopic = (typeof FACT_TOPICS)[number];

export const SCORE_WEIGHTS = {
  relevance: 20,
  whatsapp_opportunity: 20,
  engagement_complexity: 20,
  maturity: 15,
  evidence: 15,
  contactability: 10,
} as const;
export type ScoreDimension = keyof typeof SCORE_WEIGHTS;

export interface ResearchSource {
  url: string;
  text: string;
}

export interface ResearchFact {
  topic: FactTopic;
  quote: string;
  url: string;
}

export interface Assessment {
  facts: ResearchFact[];
  hypotheses: string[];
  unknowns: string[];
  components: Record<ScoreDimension, number>;
  reasons: Record<string, string>;
  total: number;
  confidence: "high" | "medium" | "low";
  nextAction: string;
  opportunity: string;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Only source text that appears verbatim in a fetched page becomes a fact.
 * Scores require references to those facts. Opportunity statements are hypotheses.
 */
export function buildAssessment(raw: unknown, sources: ResearchSource[]): Assessment {
  const response = object(raw);
  const rawFacts = Array.isArray(response.facts) ? response.facts : [];
  const indexedFacts = new Map<number, ResearchFact>();
  const seen = new Set<string>();
  rawFacts.slice(0, 20).forEach((entry, index) => {
    const fact = object(entry);
    const topic = fact.topic;
    const quote = typeof fact.quote === "string" ? compact(fact.quote) : "";
    const sourceIndex = fact.source_index;
    if (!FACT_TOPICS.includes(topic as FactTopic) || quote.length < 12 || quote.length > 300 ||
        typeof sourceIndex !== "number" || !Number.isInteger(sourceIndex)) return;
    const source = sources[sourceIndex];
    if (!source || !compact(source.text).includes(quote) || seen.has(quote)) return;
    if (topic === "whatsapp" && !/whats\s?app/i.test(quote)) return;
    if (topic === "contact" && !/@|(?:\+?\d[\d\s()-]{7,}\d)|contact form/i.test(quote)) return;
    if (topic === "maturity" && !/\b(?:since|founded|years|stores|locations|retail)\b|\b(?:19|20)\d{2}\b/i.test(quote)) return;
    seen.add(quote);
    indexedFacts.set(index, { topic: topic as FactTopic, quote, url: source.url });
  });

  const facts = Array.from(indexedFacts.values());
  const rawScores = object(response.scores);
  const components = {} as Record<ScoreDimension, number>;
  const reasons: Record<string, string> = {};
  for (const dimension of Object.keys(SCORE_WEIGHTS) as ScoreDimension[]) {
    const weight = SCORE_WEIGHTS[dimension];
    if (dimension === "evidence") {
      components[dimension] = Math.min(weight, Math.round(new Set(facts.map(f => f.topic)).size / FACT_TOPICS.length * weight));
      reasons[dimension] = "Based on the number of distinct topics with quoted source evidence.";
      continue;
    }
    const score = object(rawScores[dimension]);
    const refs = Array.isArray(score.fact_indexes)
      ? score.fact_indexes.filter((i): i is number => typeof i === "number" && indexedFacts.has(i))
      : [];
    const topics = refs.map(i => indexedFacts.get(i)!.topic);
    const valid = refs.length > 0 &&
      (dimension !== "contactability" || topics.includes("contact")) &&
      (dimension !== "maturity" || topics.includes("maturity"));
    const rating = typeof score.rating === "number" && Number.isFinite(score.rating)
      ? Math.max(0, Math.min(5, score.rating)) : 0;
    let points = valid ? Math.round((rating / 5) * weight) : 0;
    if (dimension === "whatsapp_opportunity" && !topics.includes("whatsapp")) {
      points = Math.min(points, 8);
    }
    components[dimension] = points;
    reasons[dimension] = valid && typeof score.reason === "string"
      ? compact(score.reason).slice(0, 400)
      : "Insufficient supporting evidence.";
  }

  const total = Object.values(components).reduce((sum, n) => sum + n, 0);
  const topics = new Set(facts.map(f => f.topic));
  const confidence = topics.size >= 5 && topics.has("support") ? "high"
    : topics.size >= 3 ? "medium" : "low";
  const unknowns = FACT_TOPICS.filter(topic => !topics.has(topic)).map(topic => "No verified " + topic + " evidence.");
  const opportunity = topics.has("support")
    ? "common support questions and human handoff"
    : topics.has("sales_channels") ? "shopping questions and order updates"
    : "product questions and human handoff";
  const hypotheses = [
    "A WhatsApp flow for " + opportunity + " may be useful. Confirm the current workflow with the business.",
  ];
  return {
    facts, hypotheses, unknowns, components, reasons, total, confidence, opportunity,
    nextAction: total >= 75
      ? "Review the evidence and prepare outreach drafts."
      : "Review the evidence and resolve the unknowns before outreach.",
  };
}

export interface PreparedDraft {
  channel: SalesOutreachChannel;
  approach: SalesOutreachApproach;
  subject: string | null;
  body: string;
  verifiedDetail: string;
  capability: string;
}

export function buildOutreachDrafts(input: {
  prospectName: string;
  senderBusiness: string;
  facts: ResearchFact[];
  opportunity: string;
}): PreparedDraft[] {
  const fact = input.facts.find(f => f.topic === "products") ??
    input.facts.find(f => f.topic === "support") ?? input.facts[0];
  if (!fact) return [];
  const detail = fact.quote.length > 130 ? fact.quote.slice(0, 130).replace(/\s+\S*$/, "") + "…" : fact.quote;
  const connectionDetail = fact.quote.length > 75
    ? fact.quote.slice(0, 75).replace(/\s+\S*$/, "") + "…" : fact.quote;
  const intro = "I noticed your site mentions “" + detail + "”.";
  const opportunity = "A WhatsApp flow could help with " + input.opportunity + ".";
  const signoff = "Thanks,\n" + input.senderBusiness;
  const common = { verifiedDetail: fact.quote, capability: input.opportunity };
  return [
    {
      ...common, channel: "email", approach: "business_specific",
      subject: "WhatsApp support for " + input.prospectName,
      body: "Hi " + input.prospectName + " team,\n\n" + intro + " " + opportunity +
        "\n\nWould a short conversation about your current process be useful?\n\n" + signoff,
    },
    {
      ...common, channel: "linkedin", approach: "short_direct", subject: null,
      body: "Hi, I noticed " + input.prospectName + " mentions “" + connectionDetail +
        "” on its site. I work with " + input.senderBusiness +
        " on WhatsApp automation. I’d be glad to connect.",
    },
    {
      ...common, channel: "linkedin", approach: "follow_up", subject: null,
      body: "Hi, I wanted to follow up on my note. " + intro + " " + opportunity +
        " Would you be open to a brief chat about your current process?",
    },
    {
      ...common, channel: "other", approach: "problem_focused",
      subject: "Business enquiry for " + input.prospectName,
      body: "Hello " + input.prospectName + " team,\n\n" + intro + " " + opportunity +
        " Could you point me to the right person to discuss this with?\n\n" + signoff,
    },
  ];
}
