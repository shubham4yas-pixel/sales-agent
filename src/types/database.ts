/**
 * Standalone TypeScript definitions for the SalesAgent PostgreSQL schema.
 * Completely independent from any ClientWeb table or function definitions.
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue | undefined }
  | JsonValue[];

export type SalesAdminRole = "owner" | "admin";

export type SalesBusinessStatus = "draft" | "active" | "paused" | "archived";

export type SalesCampaignStatus =
  | "draft"
  | "active"
  | "paused"
  | "completed"
  | "archived";

export type SalesDiscoveryProviderKind =
  | "manual"
  | "csv"
  | "url_batch"
  | "tavily"
  | "serper"
  | "brave";

export type SalesDiscoveryJobStatus =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled";

export type SalesProspectReviewStatus =
  | "pending_review"
  | "approved"
  | "rejected";

export type SalesPipelineStage =
  | "new"
  | "researched"
  | "qualified"
  | "contacted"
  | "responded"
  | "demo_scheduled"
  | "demo_completed"
  | "proposal_sent"
  | "negotiation"
  | "won"
  | "lost"
  | "follow_up_required";

export type SalesPriorityTier = "high" | "medium" | "low";

export type SalesVerificationStatus = "verified" | "unavailable";

export type SalesConfidenceLevel = "high" | "medium" | "low";

export type SalesOutreachChannel =
  | "linkedin"
  | "email"
  | "whatsapp"
  | "instagram"
  | "other";

export type SalesOutreachApproach =
  | "short_direct"
  | "problem_focused"
  | "business_specific"
  | "demo_focused"
  | "follow_up";

export type SalesOutreachDraftStatus =
  | "draft"
  | "edited"
  | "approved"
  | "rejected"
  | "copied";

export type SalesActivityType =
  | "prospect_created"
  | "prospect_approved"
  | "prospect_rejected"
  | "stage_changed"
  | "note"
  | "outreach_logged"
  | "response_received"
  | "demo_scheduled"
  | "demo_completed"
  | "proposal_sent"
  | "followup_scheduled"
  | "followup_completed"
  | "followup_rescheduled"
  | "research_run"
  | "score_run"
  | "draft_generated"
  | "draft_edited"
  | "draft_approved"
  | "draft_rejected"
  | "draft_copied"
  | "duplicate_reviewed";

export type SalesFollowupStatus =
  | "pending"
  | "completed"
  | "rescheduled"
  | "cancelled";

export type ScoringWeights = {
  industry_relevance: number;
  whatsapp_automation_need: number;
  business_size_activity: number;
  identifiable_opportunity: number;
  decision_maker_accessibility: number;
  geographic_commercial_suitability: number;
};

export type PriorityThresholds = {
  high: number;
  medium: number;
};

export type SalesAdminRecord = {
  user_id: string;
  email: string;
  display_name: string | null;
  role: SalesAdminRole;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesBusinessRecord = {
  id: string;
  name: string;
  slug: string;
  description: string;
  website_url: string | null;
  industry: string;
  products_services: string;
  target_customers: string;
  value_propositions: string;
  pricing_summary: string;
  unique_selling_points: string;
  positioning: string;
  supported_countries: string[];
  target_industries: string[];
  ideal_customer_profile: string;
  sales_instructions: string;
  verified_capabilities: JsonValue;
  status: SalesBusinessStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesSettingsRecord = {
  id: string;
  business_id: string | null;
  scope_key: string;
  scoring_weights: ScoringWeights;
  priority_thresholds: PriorityThresholds;
  monthly_ai_budget_usd: number;
  active_discovery_provider: SalesDiscoveryProviderKind;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesCampaignRecord = {
  id: string;
  business_id: string;
  name: string;
  objective: string;
  target_country: string | null;
  target_location: string | null;
  target_industry: string | null;
  target_business_type: string | null;
  search_keywords: string[];
  ideal_customer_profile: string;
  qualification_criteria: string;
  outreach_strategy: string;
  provider: SalesDiscoveryProviderKind;
  status: SalesCampaignStatus;
  candidates_found: number;
  prospects_created: number;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesProspectRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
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
  target_customers: string | null;
  public_email: string | null;
  public_phone: string | null;
  social_profiles: JsonValue;
  channel_signals: JsonValue;
  pipeline_stage: SalesPipelineStage;
  priority: SalesPriorityTier;
  latest_score: number | null;
  currency: string;
  estimated_deal_value: number | null;
  expected_monthly_revenue: number | null;
  lost_reason: string | null;
  source: string;
  source_url: string | null;
  possible_duplicate_of: string | null;
  duplicate_business_id: string | null;
  duplicate_dismissed: boolean;
  last_contact_at: string | null;
  next_followup_at: string | null;
  notes: string | null;
  review_status: SalesProspectReviewStatus;
  reviewed_at: string | null;
  reviewed_by: string | null;
  rejection_reason: string | null;
  discovery_job_id: string | null;
  discovered_at: string;
  discovery_metadata: JsonValue;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesDiscoveryJobRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  provider: SalesDiscoveryProviderKind;
  status: SalesDiscoveryJobStatus;
  query_params: JsonValue;
  cursor_state: JsonValue;
  step_lock_token: string | null;
  step_locked_until: string | null;
  attempt_count: number;
  total_items: number;
  processed_items: number;
  candidates_found: number;
  prospects_created: number;
  duplicates_flagged: number;
  failed_items: number;
  failure_details: JsonValue;
  estimated_cost_usd: number;
  error_message: string | null;
  started_at: string | null;
  paused_at: string | null;
  finished_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesDecisionMakerRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  full_name: string | null;
  designation: string;
  company: string | null;
  public_profile_url: string | null;
  public_business_email: string | null;
  public_business_phone: string | null;
  source_url: string | null;
  verification_status: SalesVerificationStatus;
  confidence: SalesConfidenceLevel;
  is_primary: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesResearchRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  verified_facts: JsonValue;
  reasonable_hypotheses: JsonValue;
  unknown_information: JsonValue;
  communication_challenges: JsonValue;
  automation_opportunities: JsonValue;
  pain_points: JsonValue;
  growth_signals: JsonValue;
  business_fit_summary: string | null;
  source_urls: JsonValue;
  raw_sources_metadata: JsonValue;
  ai_model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  estimated_cost_usd: number | null;
  created_by: string | null;
  researched_at: string;
  created_at: string;
};

export type SalesScoreRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  research_id: string | null;
  total_score: number;
  priority_tier: SalesPriorityTier;
  industry_relevance_score: number;
  automation_need_score: number;
  business_size_score: number;
  identifiable_opportunity_score: number;
  decision_maker_score: number;
  geographic_fit_score: number;
  weights_snapshot: JsonValue;
  reasoning: string;
  strongest_opportunity: string | null;
  potential_objections: JsonValue;
  recommended_use_case: string | null;
  ai_model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  estimated_cost_usd: number | null;
  created_by: string | null;
  scored_at: string;
  created_at: string;
};

export type SalesOutreachDraftRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  decision_maker_id: string | null;
  channel: SalesOutreachChannel;
  approach: SalesOutreachApproach;
  subject: string | null;
  body: string;
  verified_detail_referenced: string | null;
  business_capability_referenced: string | null;
  status: SalesOutreachDraftStatus;
  version: number;
  ai_model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  estimated_cost_usd: number | null;
  approved_at: string | null;
  copied_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesActivityRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  decision_maker_id: string | null;
  draft_id: string | null;
  activity_type: SalesActivityType;
  channel: "linkedin" | "email" | "whatsapp" | "instagram" | "phone" | "other" | null;
  summary: string;
  metadata: JsonValue;
  created_by: string | null;
  occurred_at: string;
  created_at: string;
};

export type SalesFollowupRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  draft_id: string | null;
  due_at: string;
  status: SalesFollowupStatus;
  recommendation_reason: string | null;
  outcome_notes: string | null;
  reschedule_count: number;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Database = {
  public: {
    Tables: {
      sales_admins: {
        Row: SalesAdminRecord;
        Insert: Partial<SalesAdminRecord> & {
          user_id: string;
          email: string;
        };
        Update: Partial<Omit<SalesAdminRecord, "user_id" | "created_at">>;
        Relationships: [];
      };
      sales_businesses: {
        Row: SalesBusinessRecord;
        Insert: Partial<SalesBusinessRecord> & {
          name: string;
          slug: string;
        };
        Update: Partial<Omit<SalesBusinessRecord, "id" | "created_at">>;
        Relationships: [];
      };
      sales_settings: {
        Row: SalesSettingsRecord;
        Insert: Partial<SalesSettingsRecord> & { scope_key: string };
        Update: Partial<Omit<SalesSettingsRecord, "id" | "created_at">>;
        Relationships: [];
      };
      sales_campaigns: {
        Row: SalesCampaignRecord;
        Insert: Partial<SalesCampaignRecord> & {
          business_id: string;
          name: string;
        };
        Update: Partial<Omit<SalesCampaignRecord, "id" | "business_id" | "created_at">>;
        Relationships: [];
      };
      sales_prospects: {
        Row: SalesProspectRecord;
        Insert: Partial<SalesProspectRecord> & {
          business_id: string;
          campaign_id: string;
          business_name: string;
          normalized_name: string;
        };
        Update: Partial<
          Omit<SalesProspectRecord, "id" | "business_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_decision_makers: {
        Row: SalesDecisionMakerRecord;
        Insert: Partial<SalesDecisionMakerRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          designation: string;
        };
        Update: Partial<
          Omit<SalesDecisionMakerRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_research: {
        Row: SalesResearchRecord;
        Insert: Partial<SalesResearchRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
        };
        Update: Partial<
          Omit<SalesResearchRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_scores: {
        Row: SalesScoreRecord;
        Insert: Partial<SalesScoreRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          total_score: number;
          priority_tier: SalesPriorityTier;
          industry_relevance_score: number;
          automation_need_score: number;
          business_size_score: number;
          identifiable_opportunity_score: number;
          decision_maker_score: number;
          geographic_fit_score: number;
          weights_snapshot: JsonValue;
          reasoning: string;
        };
        Update: Partial<
          Omit<SalesScoreRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_outreach_drafts: {
        Row: SalesOutreachDraftRecord;
        Insert: Partial<SalesOutreachDraftRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          channel: SalesOutreachChannel;
          approach: SalesOutreachApproach;
          body: string;
        };
        Update: Partial<
          Omit<SalesOutreachDraftRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_activities: {
        Row: SalesActivityRecord;
        Insert: Partial<SalesActivityRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          activity_type: SalesActivityType;
          summary: string;
        };
        Update: Partial<
          Omit<SalesActivityRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_followups: {
        Row: SalesFollowupRecord;
        Insert: Partial<SalesFollowupRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          due_at: string;
        };
        Update: Partial<
          Omit<SalesFollowupRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_discovery_jobs: {
        Row: SalesDiscoveryJobRecord;
        Insert: Partial<SalesDiscoveryJobRecord> & {
          business_id: string;
          campaign_id: string;
        };
        Update: Partial<
          Omit<SalesDiscoveryJobRecord, "id" | "business_id" | "campaign_id" | "created_at">
        >;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_sales_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
