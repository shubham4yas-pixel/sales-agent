import type {
  SalesDiscoveryJobStatus,
  SalesDiscoveryProviderKind,
  SalesProspectReviewStatus,
} from "@/types/database";

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DiscoveryCandidate {
  dedupeKey: string;
  sourceType: SalesDiscoveryProviderKind;
  companyName: string | null;
  website: string | null;
  domain: string | null;
  industry: string | null;
  country: string | null;
  city: string | null;
  description: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  sourceUrl: string | null;
  rawSnippet: string | null;
  rawRow?: Record<string, string>;
}

export interface SocialLinkEvidence {
  platform: string;
  url: string;
}

export interface ExtractedWebsiteInfo {
  finalUrl: string;
  httpStatus: number;
  title: string | null;
  metaDescription: string | null;
  companyNameHint: string | null;
  emails: string[];
  phones: string[];
  whatsappDetected: boolean;
  whatsappSignals: string[];
  socialLinks: SocialLinkEvidence[];
  industryHint: string | null;
  locationHint: string | null;
  textExcerpt: string;
  fetchedAt: string;
  fetchError: string | null;
}

export interface NormalizedProspectInput {
  business_name: string;
  normalized_name: string;
  website_url: string | null;
  normalized_domain: string | null;
  industry: string | null;
  business_type: string | null;
  country: string | null;
  location: string | null;
  company_size: string | null;
  description: string | null;
  products_services: string | null;
  public_email: string | null;
  public_phone: string | null;
  social_profiles: Record<string, string>;
  channel_signals: {
    whatsapp_detected: boolean;
    whatsapp_signals: string[];
    widget_vendors: string[];
  };
  source: string;
  source_url: string | null;
  discovered_at: string;
  discovery_metadata: Record<string, unknown>;
}

export interface DiscoveryFailureEntry {
  key: string;
  target: string;
  stage: "search" | "fetch" | "normalize" | "persist";
  message: string;
  at: string;
}

export interface DiscoveryJobCursorState {
  stage: "searching" | "processing" | "completed";
  pendingItems: DiscoveryCandidate[];
  processedKeys: string[];
  batchSize: number;
  searchQueries: string[];
  searchExecuted: boolean;
  warnings: string[];
}

export interface DiscoveryQueryPlan {
  query: string;
  industry: string;
  maxResults: number;
}

export interface DiscoveryProviderSearchContext {
  businessName: string;
  businessIndustry: string | null;
  targetCountries: string[];
  targetIndustries: string[];
  targetCountry: string | null;
  targetLocation: string | null;
  targetIndustry: string | null;
  targetBusinessType: string | null;
  keywords: string[];
  maxResults: number;
  customQuery?: string | null;
  searchQueries?: string[];
  queryPlans?: DiscoveryQueryPlan[];
  excludeDomains?: string[];
}

export interface DiscoveryProviderResult {
  provider: SalesDiscoveryProviderKind;
  candidates: DiscoveryCandidate[];
  queriesExecuted: string[];
  warnings: string[];
}

export interface DiscoveryProvider {
  readonly kind: SalesDiscoveryProviderKind;
  isConfigured(): boolean;
  search(context: DiscoveryProviderSearchContext): Promise<DiscoveryProviderResult>;
}

export interface ProspectReviewCounts {
  all: number;
  pending_review: number;
  approved: number;
  rejected: number;
  duplicates: number;
}

export type ProspectQueueFilter =
  | "pending_review"
  | "approved"
  | "rejected"
  | "duplicates"
  | "all";

export interface DiscoveryJobSummary {
  id: string;
  business_id: string;
  campaign_id: string;
  provider: SalesDiscoveryProviderKind;
  status: SalesDiscoveryJobStatus;
  total_items: number;
  processed_items: number;
  candidates_found: number;
  prospects_created: number;
  duplicates_flagged: number;
  failed_items: number;
  failure_details: DiscoveryFailureEntry[];
  estimated_cost_usd: number;
  error_message: string | null;
  started_at: string | null;
  paused_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ReviewDecisionAction = "approve" | "reject" | "keep_duplicate";

export interface ProspectReviewRecordSummary {
  id: string;
  review_status: SalesProspectReviewStatus;
  possible_duplicate_of: string | null;
}
