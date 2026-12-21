import type { ExecutionScoringWeights } from "@/lib/config/rubric";
import type {
  SalesConfidenceLevel,
  SalesOutreachApproach,
  SalesOutreachChannel,
  SalesReplyClassification,
} from "@/types/database";

export const EVIDENCE_TOPICS = [
  "products",
  "audience",
  "pricing",
  "business_model",
  "ecommerce",
  "sales_channels",
  "support",
  "whatsapp",
  "maturity",
  "growth",
  "contact",
  "leadership",
  "marketing",
] as const;

export type EvidenceTopic = (typeof EVIDENCE_TOPICS)[number];

export interface EvidenceItem {
  topic: EvidenceTopic;
  kind: "verified_fact" | "inference" | "signal" | "unknown";
  claim: string;
  quote: string | null;
  sourceUrl: string | null;
  pageType: string | null;
  httpStatus: number | null;
  confidence: SalesConfidenceLevel;
  retrievedAt: string;
}

export interface CampaignQueryPlan {
  query: string;
  industry: string;
  maxResults: number;
}

export interface CampaignSpec {
  campaignName: string;
  objective: string;
  targetGeography: string;
  targetLocation?: string | null;
  targetIndustries: string[];
  queryPlans?: CampaignQueryPlan[];
  companySizeOrMaturity: string | null;
  targetRoles: string[];
  productOrService: string;
  problemsToIdentify: string[];
  desiredProspectCount: number;
  preferredChannels: SalesOutreachChannel[];
  searchQueries: string[];
  exclusions: string[];
  minQualificationScore: number;
  additionalInstructions: string | null;
  scoringWeights: ExecutionScoringWeights;
}

export interface ExecutionPlanStep {
  key:
    | "plan"
    | "discover"
    | "research"
    | "decision_makers"
    | "qualify"
    | "draft"
    | "awaiting_approval"
    | "execute";
  label: string;
  agent: string;
  status: "pending" | "running" | "completed" | "blocked" | "paused" | "skipped";
  detail: string;
}

export interface PlannedCampaignResult {
  spec: CampaignSpec;
  missingCriticalDetails: string[];
  steps: ExecutionPlanStep[];
  summary: string;
  usedAi: boolean;
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number | null;
}

export interface FollowUpInstructionIntent {
  actionType:
    | "pause"
    | "resume"
    | "cancel"
    | "filter_prospects"
    | "reprioritize"
    | "update_roles"
    | "rewrite_drafts"
    | "update_min_score"
    | "discover_more"
    | "add_context";
  summary: string;
  minScore?: number | null;
  targetRoles?: string[];
  rewriteInstruction?: string | null;
  exclusionRule?: string | null;
  priorityRule?: string | null;
  newIndustries?: string[];
  requestedCount?: number | null;
  prioritizeVerifiedEmail?: boolean;
  excludeAlreadyContacted?: boolean;
  usedAi: boolean;
}

export interface BrowserPageResult {
  requestedUrl: string;
  finalUrl: string;
  pageType: "homepage" | "about" | "contact" | "faq" | "policy" | "team" | "products" | "other";
  httpStatus: number;
  title: string | null;
  metaDescription: string | null;
  textExcerpt: string;
  emails: string[];
  phones: string[];
  socialLinks: Array<{ platform: string; url: string }>;
  whatsappDetected: boolean;
  whatsappSignals: string[];
  ecommerceSignals: string[];
  supportChannels: string[];
  pricingHints: string[];
  growthSignals: string[];
  leadershipMentions: Array<{ name: string; role: string; quote: string; sourceUrl: string }>;
  fetchedAt: string;
  fetchMethod: "http_ssrf_safe" | "remote_browser";
  fetchError: string | null;
}

export interface BrowserResearchReport {
  primaryUrl: string;
  normalizedDomain: string | null;
  pages: BrowserPageResult[];
  failedUrls: Array<{ url: string; reason: string }>;
  companyLinkedInUrl: string | null;
  allEmails: string[];
  allPhones: string[];
  ecommerceStack: string[];
  supportChannels: string[];
  whatsappDetected: boolean;
  whatsappSignals: string[];
  pricingHints: string[];
  growthSignals: string[];
  leadershipMentions: Array<{ name: string; role: string; quote: string; sourceUrl: string }>;
  socialLinks: Record<string, string>;
  retrievedAt: string;
}

export interface DiscoveredDecisionMaker {
  fullName: string | null;
  designation: string;
  company: string;
  publicProfileUrl: string | null;
  publicBusinessEmail: string | null;
  publicBusinessPhone: string | null;
  sourceUrl: string | null;
  verificationStatus: "verified" | "unavailable";
  confidence: SalesConfidenceLevel;
  evidenceQuote: string | null;
  isPrimary: boolean;
  notes: string | null;
}

export interface QualificationDimensionScore {
  dimension: keyof ExecutionScoringWeights;
  weight: number;
  score: number;
  rating: number;
  reason: string;
  evidenceIndexes: number[];
}

export interface QualificationResult {
  totalScore: number;
  priorityTier: "high" | "medium" | "low";
  confidence: SalesConfidenceLevel;
  qualificationStatus: "qualified" | "low_confidence" | "pending_research" | "unqualified";
  dimensions: Record<keyof ExecutionScoringWeights, QualificationDimensionScore>;
  strongestOpportunity: string;
  recommendedUseCase: string;
  potentialObjections: string[];
  nextAction: string;
  reasoning: string;
  weightsSnapshot: ExecutionScoringWeights;
}

export interface CompanyResearchDossier {
  businessName: string;
  websiteUrl: string;
  summary: string;
  productsAndServices: string | null;
  targetCustomers: string | null;
  businessModel: string | null;
  pricingInfo: string | null;
  ecommerceInfrastructure: string[];
  supportChannels: string[];
  whatsappStatus: "detected_support" | "detected_mention" | "not_detected";
  whatsappSignals: string[];
  companyLinkedInUrl: string | null;
  verifiedFacts: EvidenceItem[];
  inferences: string[];
  unknowns: string[];
  growthSignals: string[];
  communicationChallenges: string[];
  automationOpportunities: string[];
  decisionMakers: DiscoveredDecisionMaker[];
  qualification: QualificationResult;
  sourceUrls: string[];
  failedAttempts: Array<{ url: string; reason: string }>;
  searchStatus: "used" | "not_configured" | "unavailable";
  aiModel: string | null;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number | null;
  researchedAt: string;
}

export interface GeneratedOutreachDraft {
  channel: SalesOutreachChannel;
  approach: SalesOutreachApproach;
  messageType: "initial" | "connection_note" | "follow_up_1" | "follow_up_2";
  subject: string | null;
  body: string;
  verifiedDetailReferenced: string;
  evidenceSourceUrl: string | null;
  businessCapabilityReferenced: string;
  targetRole: string | null;
  targetName: string | null;
  targetProfileUrl: string | null;
  targetEmail: string | null;
  targetEmailVerified: boolean;
  claimsValidated: boolean;
  warnings: string[];
}

export interface ReplyClassificationResult {
  classification: SalesReplyClassification;
  confidence: SalesConfidenceLevel;
  rationale: string;
  objections: string[];
  recommendedNextAction: string;
  suggestedFollowupDraft: string | null;
  haltFollowups: boolean;
  suppressContact: boolean;
  classifiedBy: "deterministic" | "groq" | "deterministic+groq";
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number | null;
}

export function isSafeRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function compactText(value: string, maxLen = 500): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trim()}…` : cleaned;
}
