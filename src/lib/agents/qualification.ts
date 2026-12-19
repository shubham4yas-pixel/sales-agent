import {
  DEFAULT_EXECUTION_SCORING_WEIGHTS,
  normalizeExecutionScoringWeights,
  type ExecutionScoringWeights,
} from "@/lib/config/rubric";
import {
  compactText,
  isSafeRecord,
  type BrowserResearchReport,
  type DiscoveredDecisionMaker,
  type EvidenceItem,
  type QualificationDimensionScore,
  type QualificationResult,
} from "./types";

const DIMENSION_KEYS: Array<keyof ExecutionScoringWeights> = [
  "product_relevance",
  "whatsapp_opportunity",
  "engagement_complexity",
  "ecommerce_maturity",
  "growth_signals",
  "decision_maker_accessibility",
  "evidence_quality",
];

/**
 * Transparent 100-point Lead Qualification Agent.
 * - Default weights: product_relevance (20), whatsapp_opportunity (20),
 *   engagement_complexity (15), ecommerce_maturity (15), growth_signals (10),
 *   decision_maker_accessibility (10), evidence_quality (10).
 * - Supports per-campaign weight overrides normalized to 100.
 * - Caps scores for prospects lacking verified evidence; never inflates for brand fame.
 */
export function evaluateLeadQualification(input: {
  verifiedFacts: EvidenceItem[];
  browserReport: BrowserResearchReport;
  decisionMakers: DiscoveredDecisionMaker[];
  rawAiScores?: unknown;
  weights?: Partial<ExecutionScoringWeights> | null;
  highThreshold?: number;
  mediumThreshold?: number;
}): QualificationResult {
  const weights = normalizeExecutionScoringWeights(
    input.weights ?? DEFAULT_EXECUTION_SCORING_WEIGHTS,
  );
  const highThreshold = input.highThreshold ?? 75;
  const mediumThreshold = input.mediumThreshold ?? 50;

  const facts = input.verifiedFacts.filter((f) => f.kind === "verified_fact" || f.kind === "signal");
  const distinctTopics = new Set(facts.map((f) => f.topic));
  const rawScores = isSafeRecord(input.rawAiScores) ? input.rawAiScores : {};

  const dimensions = {} as Record<keyof ExecutionScoringWeights, QualificationDimensionScore>;

  const hasNamedDm = input.decisionMakers.some((dm) => Boolean(dm.fullName));
  const hasVerifiedEmail = input.decisionMakers.some((dm) => Boolean(dm.publicBusinessEmail) && dm.verificationStatus === "verified");
  const hasProfileUrl = input.decisionMakers.some((dm) => Boolean(dm.publicProfileUrl));
  const hasAnyContact = hasVerifiedEmail || input.browserReport.allEmails.length > 0 || input.browserReport.allPhones.length > 0;

  for (const dim of DIMENSION_KEYS) {
    const weight = weights[dim];

    if (dim === "evidence_quality") {
      // Pure deterministic evidence score: rewards breadth of distinct verified topics & fetched pages
      const topicRatio = Math.min(1, distinctTopics.size / 6);
      const pageBonus = input.browserReport.pages.length >= 3 ? 0.15 : input.browserReport.pages.length >= 2 ? 0.08 : 0;
      const ratio = Math.min(1, topicRatio * 0.85 + pageBonus);
      const score = facts.length === 0 ? 0 : Math.min(weight, Math.round(ratio * weight));
      const rating = Math.round(ratio * 5 * 10) / 10;
      dimensions[dim] = {
        dimension: dim,
        weight,
        score,
        rating,
        reason:
          facts.length === 0
            ? "No verified source evidence recorded."
            : `${facts.length} verified fact(s) across ${distinctTopics.size} topic(s) from ${input.browserReport.pages.length} fetched official page(s).`,
        evidenceIndexes: facts.slice(0, 6).map((_, i) => i),
      };
      continue;
    }

    if (dim === "decision_maker_accessibility") {
      let ratio = 0;
      const parts: string[] = [];
      if (hasNamedDm) {
        ratio += 0.45;
        parts.push("named decision-maker identified");
      }
      if (hasProfileUrl) {
        ratio += 0.25;
        parts.push("public profile URL found");
      }
      if (hasVerifiedEmail) {
        ratio += 0.3;
        parts.push("public business email verified");
      } else if (hasAnyContact) {
        ratio += 0.2;
        parts.push("public company email/phone available");
      }
      const score = Math.min(weight, Math.round(Math.min(1, ratio) * weight));
      dimensions[dim] = {
        dimension: dim,
        weight,
        score,
        rating: Math.round(Math.min(1, ratio) * 5 * 10) / 10,
        reason: parts.length > 0 ? `Accessible: ${parts.join(", ")}.` : "No public decision-maker or contact email verified.",
        evidenceIndexes: [],
      };
      continue;
    }

    if (dim === "ecommerce_maturity") {
      const stack = input.browserReport.ecommerceStack;
      const pagesCount = input.browserReport.pages.length;
      const hasPricing = input.browserReport.pricingHints.length > 0;
      const rawEntry = isSafeRecord(rawScores[dim]) ? rawScores[dim] : {};
      const validRefs = Array.isArray(rawEntry.fact_indexes)
        ? rawEntry.fact_indexes.filter((i): i is number => typeof i === "number" && Number.isInteger(i) && i >= 0 && i < input.verifiedFacts.length)
        : [];
      let ratio = 0;
      if (stack.length >= 2) ratio += 0.5;
      else if (stack.length === 1) ratio += 0.35;
      if (hasPricing) ratio += 0.2;
      if (pagesCount >= 3) ratio += 0.2;
      if (validRefs.length > 0 && typeof rawEntry.rating === "number" && Number.isFinite(rawEntry.rating)) {
        ratio = Math.max(ratio, Math.min(1, rawEntry.rating / 5));
      }
      const score = facts.length === 0 ? 0 : Math.min(weight, Math.round(Math.min(1, ratio) * weight));
      const detailParts: string[] = [];
      if (stack.length > 0) detailParts.push(`stack detected (${stack.slice(0, 4).join(", ")})`);
      if (hasPricing) detailParts.push("public pricing observed");
      if (pagesCount >= 2) detailParts.push(`${pagesCount} official pages inspected`);
      dimensions[dim] = {
        dimension: dim,
        weight,
        score,
        rating: Math.round(Math.min(1, ratio) * 5 * 10) / 10,
        reason:
          typeof rawEntry.reason === "string" && rawEntry.reason.trim() && validRefs.length > 0
            ? compactText(rawEntry.reason, 280)
            : detailParts.length > 0
              ? `Observed: ${detailParts.join("; ")}.`
              : "Insufficient e-commerce infrastructure evidence.",
        evidenceIndexes: validRefs,
      };
      continue;
    }

    if (dim === "growth_signals") {
      const gs = input.browserReport.growthSignals;
      const rawEntry = isSafeRecord(rawScores[dim]) ? rawScores[dim] : {};
      const validRefs = Array.isArray(rawEntry.fact_indexes)
        ? rawEntry.fact_indexes.filter((i): i is number => typeof i === "number" && Number.isInteger(i) && i >= 0 && i < input.verifiedFacts.length)
        : [];
      let ratio = gs.length >= 3 ? 0.9 : gs.length === 2 ? 0.65 : gs.length === 1 ? 0.4 : 0;
      if (validRefs.length > 0 && typeof rawEntry.rating === "number" && Number.isFinite(rawEntry.rating)) {
        ratio = Math.max(ratio, Math.min(1, rawEntry.rating / 5));
      }
      const score = Math.min(weight, Math.round(Math.min(1, ratio) * weight));
      dimensions[dim] = {
        dimension: dim,
        weight,
        score,
        rating: Math.round(Math.min(1, ratio) * 5 * 10) / 10,
        reason:
          gs.length > 0
            ? compactText(gs.slice(0, 2).join(" | "), 280)
            : typeof rawEntry.reason === "string" && validRefs.length > 0
              ? compactText(rawEntry.reason, 280)
              : "No explicit growth or expansion signals observed on fetched pages.",
        evidenceIndexes: validRefs,
      };
      continue;
    }

    // AI-scored dimensions grounded strictly in verified fact references
    const rawEntry = isSafeRecord(rawScores[dim]) ? rawScores[dim] : {};
    const validRefs = Array.isArray(rawEntry.fact_indexes)
      ? rawEntry.fact_indexes.filter(
          (i): i is number =>
            typeof i === "number" && Number.isInteger(i) && i >= 0 && i < input.verifiedFacts.length,
        )
      : [];
    const aiRating =
      typeof rawEntry.rating === "number" && Number.isFinite(rawEntry.rating)
        ? Math.max(0, Math.min(5, rawEntry.rating))
        : 0;

    let ratio = validRefs.length > 0 ? aiRating / 5 : 0;
    let reason =
      validRefs.length > 0 && typeof rawEntry.reason === "string" && rawEntry.reason.trim()
        ? compactText(rawEntry.reason, 300)
        : "Insufficient cited source evidence.";

    // Deterministic evidence floor/cap rules for truthfulness
    if (dim === "whatsapp_opportunity") {
      if (input.browserReport.whatsappDetected) {
        if (ratio === 0) ratio = 0.75;
        if (!validRefs.length) {
          reason = `Observed WhatsApp signal: ${input.browserReport.whatsappSignals[0]}.`;
        }
      } else {
        // Without observed WhatsApp channel, treat opportunity strictly as hypothesis and cap at 50%
        ratio = Math.min(ratio, 0.5);
        if (validRefs.length > 0 && ratio > 0) {
          reason = `${reason} (Capped: no existing WhatsApp channel confirmed on fetched pages.)`;
        }
      }
    }

    if (dim === "engagement_complexity" && input.browserReport.supportChannels.length >= 3 && ratio < 0.6) {
      ratio = 0.65;
      if (!validRefs.length) {
        reason = `Multiple customer channels observed (${input.browserReport.supportChannels.slice(0, 4).join(", ")}).`;
      }
    }

    const score = Math.min(weight, Math.round(ratio * weight));
    dimensions[dim] = {
      dimension: dim,
      weight,
      score,
      rating: Math.round(ratio * 5 * 10) / 10,
      reason,
      evidenceIndexes: validRefs,
    };
  }

  let totalScore = Object.values(dimensions).reduce((acc, d) => acc + d.score, 0);
  totalScore = Math.max(0, Math.min(100, totalScore));

  // Enforce low-confidence / pending-research gate when evidence is insufficient
  const sufficientEvidence = facts.length >= 3 && distinctTopics.size >= 3;
  let confidence: QualificationResult["confidence"];
  let qualificationStatus: QualificationResult["qualificationStatus"];

  if (facts.length === 0) {
    confidence = "low";
    qualificationStatus = "pending_research";
    totalScore = Math.min(totalScore, 20);
  } else if (!sufficientEvidence) {
    confidence = "low";
    qualificationStatus = "low_confidence";
    totalScore = Math.min(totalScore, 55);
  } else if (distinctTopics.size >= 5 && input.browserReport.pages.length >= 2) {
    confidence = "high";
    qualificationStatus = totalScore >= mediumThreshold ? "qualified" : "unqualified";
  } else {
    confidence = "medium";
    qualificationStatus = totalScore >= mediumThreshold ? "qualified" : "unqualified";
  }

  const priorityTier: QualificationResult["priorityTier"] =
    totalScore >= highThreshold ? "high" : totalScore >= mediumThreshold ? "medium" : "low";

  const hasSupport = distinctTopics.has("support") || input.browserReport.supportChannels.length > 0;
  const hasWhatsapp = input.browserReport.whatsappDetected;
  const strongestOpportunity = hasWhatsapp && hasSupport
    ? "AI-powered WhatsApp responses with business-specific FAQ & customer memory for existing WhatsApp support volume"
    : hasSupport
      ? "Automating repetitive product, order, and return enquiries on WhatsApp with customer conversation context"
      : "Guided product discovery and enquiry handling via WhatsApp Business Cloud API";

  const recommendedUseCase = strongestOpportunity;

  const potentialObjections: string[] = [];
  if (input.browserReport.whatsappSignals.some((s) => /interakt|wati|aisensy|gupshup|gallabox|doubletick|limechat|zoko/i.test(s))) {
    potentialObjections.push("May already use a third-party WhatsApp vendor widget — position AI context & memory differentiation carefully.");
  }
  if (!hasNamedDm) {
    potentialObjections.push("No named founder/marketing leader verified publicly — outreach may need routing via general business inbox or LinkedIn lookup.");
  }
  if (!sufficientEvidence) {
    potentialObjections.push("Limited public evidence retrieved; gather more pages before personalised outreach.");
  }

  const nextAction =
    qualificationStatus === "pending_research"
      ? "Re-run website research or verify alternate public URL."
      : qualificationStatus === "low_confidence"
        ? "Low evidence confidence — review website manually or gather additional public pages before outreach."
        : totalScore >= highThreshold
          ? "Generate personalised outreach drafts and queue for operator approval."
          : totalScore >= mediumThreshold
            ? "Review research unknowns and decide whether to prepare concise outreach."
            : "Deprioritise unless additional fit signals emerge.";

  const reasoning = DIMENSION_KEYS.map(
    (k) => `${k.replace(/_/g, " ")} (${dimensions[k].score}/${dimensions[k].weight}): ${dimensions[k].reason}`,
  ).join("\n");

  return {
    totalScore,
    priorityTier,
    confidence,
    qualificationStatus,
    dimensions,
    strongestOpportunity,
    recommendedUseCase,
    potentialObjections,
    nextAction,
    reasoning,
    weightsSnapshot: weights,
  };
}
