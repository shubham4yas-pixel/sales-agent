import type {
  PriorityThresholds,
  SalesDiscoveryProviderKind,
  ScoringWeights,
} from "@/types/database";

export const DEFAULT_SALES_GROQ_MODEL = "openai/gpt-oss-120b";

export const DEFAULT_SCORING_WEIGHTS: Readonly<ScoringWeights> = Object.freeze({
  industry_relevance: 25,
  whatsapp_automation_need: 20,
  business_size_activity: 15,
  identifiable_opportunity: 20,
  decision_maker_accessibility: 10,
  geographic_commercial_suitability: 10,
});

export const DEFAULT_PRIORITY_THRESHOLDS: Readonly<PriorityThresholds> =
  Object.freeze({
    high: 75,
    medium: 50,
  });

export const SUPPORTED_DISCOVERY_MODES: readonly SalesDiscoveryProviderKind[] =
  Object.freeze(["manual", "csv", "url_batch", "tavily"]);

/**
 * Architectural invariant: outreach drafts are reviewed and copied by a human.
 * Automated sending is permanently disabled at the core foundation layer.
 */
export const SALES_AGENT_AUTO_SEND_ENABLED = false as const;

export function sumScoringWeights(weights: ScoringWeights): number {
  return (
    weights.industry_relevance +
    weights.whatsapp_automation_need +
    weights.business_size_activity +
    weights.identifiable_opportunity +
    weights.decision_maker_accessibility +
    weights.geographic_commercial_suitability
  );
}
