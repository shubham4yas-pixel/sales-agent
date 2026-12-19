import type {
  PriorityThresholds,
  SalesDiscoveryProviderKind,
  ScoringWeights,
} from "@/types/database";

export const DEFAULT_SALES_GROQ_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_SALES_GROQ_MODEL_FAST = "openai/gpt-oss-20b";

export const DEFAULT_SCORING_WEIGHTS: Readonly<ScoringWeights> = Object.freeze({
  industry_relevance: 25,
  whatsapp_automation_need: 20,
  business_size_activity: 15,
  identifiable_opportunity: 20,
  decision_maker_accessibility: 10,
  geographic_commercial_suitability: 10,
});

/**
 * 7-dimension 100-point autonomous lead qualification rubric.
 * Every point must be backed by verified source evidence; missing evidence receives zero credit.
 */
export interface ExecutionScoringWeights {
  product_relevance: number;
  whatsapp_opportunity: number;
  engagement_complexity: number;
  ecommerce_maturity: number;
  growth_signals: number;
  decision_maker_accessibility: number;
  evidence_quality: number;
}

export const DEFAULT_EXECUTION_SCORING_WEIGHTS: Readonly<ExecutionScoringWeights> =
  Object.freeze({
    product_relevance: 20,
    whatsapp_opportunity: 20,
    engagement_complexity: 15,
    ecommerce_maturity: 15,
    growth_signals: 10,
    decision_maker_accessibility: 10,
    evidence_quality: 10,
  });

export const DEFAULT_PRIORITY_THRESHOLDS: Readonly<PriorityThresholds> =
  Object.freeze({
    high: 75,
    medium: 50,
  });

export const SUPPORTED_DISCOVERY_MODES: readonly SalesDiscoveryProviderKind[] =
  Object.freeze(["manual", "csv", "url_batch", "tavily", "serper", "brave"]);

/**
 * Architectural invariant: external messages ALWAYS require explicit human approval
 * by default. Silent automated sending is disabled.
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

export function normalizeExecutionScoringWeights(
  input?: Partial<ExecutionScoringWeights> | null,
): ExecutionScoringWeights {
  const base: ExecutionScoringWeights = {
    product_relevance: Math.max(0, Number(input?.product_relevance ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.product_relevance)),
    whatsapp_opportunity: Math.max(0, Number(input?.whatsapp_opportunity ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.whatsapp_opportunity)),
    engagement_complexity: Math.max(0, Number(input?.engagement_complexity ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.engagement_complexity)),
    ecommerce_maturity: Math.max(0, Number(input?.ecommerce_maturity ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.ecommerce_maturity)),
    growth_signals: Math.max(0, Number(input?.growth_signals ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.growth_signals)),
    decision_maker_accessibility: Math.max(0, Number(input?.decision_maker_accessibility ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.decision_maker_accessibility)),
    evidence_quality: Math.max(0, Number(input?.evidence_quality ?? DEFAULT_EXECUTION_SCORING_WEIGHTS.evidence_quality)),
  };

  const sum = Object.values(base).reduce((acc, n) => acc + (Number.isFinite(n) ? n : 0), 0);
  if (sum <= 0) {
    return { ...DEFAULT_EXECUTION_SCORING_WEIGHTS };
  }
  if (sum === 100) {
    return base;
  }

  // Scale proportionally and adjust largest bucket so weights sum to exactly 100
  const keys = Object.keys(base) as Array<keyof ExecutionScoringWeights>;
  const scaled = {} as ExecutionScoringWeights;
  let running = 0;
  let maxKey: keyof ExecutionScoringWeights = "product_relevance";
  for (const key of keys) {
    scaled[key] = Math.round((base[key] / sum) * 100);
    running += scaled[key];
    if (scaled[key] > scaled[maxKey]) maxKey = key;
  }
  scaled[maxKey] += 100 - running;
  return scaled;
}
