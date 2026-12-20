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

export type SalesCampaignPlanStatus =
  | "draft"
  | "planning"
  | "running"
  | "paused"
  | "awaiting_approval"
  | "executing"
  | "completed"
  | "failed"
  | "cancelled";

export type SalesAgentType =
  | "planner"
  | "discovery"
  | "browser_research"
  | "company_research"
  | "decision_maker"
  | "qualification"
  | "outreach"
  | "reply_intelligence"
  | "execution";

export type SalesReplyClassification =
  | "interested"
  | "meeting_requested"
  | "needs_more_info"
  | "not_interested"
  | "no_response"
  | "wrong_contact"
  | "out_of_office"
  | "unsubscribed";

export type SalesOutreachDeliveryStatus =
  | "draft"
  | "queued"
  | "sending"
  | "sent"
  | "delivered"
  | "bounced"
  | "complained"
  | "failed"
  | "suppressed"
  | "manual_sent"
  | "cancelled";

export type SalesSuppressionReason =
  | "unsubscribed"
  | "bounced"
  | "complaint"
  | "not_interested"
  | "wrong_contact"
  | "manual";

export type SalesCampaignPlanRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prompt: string;
  structured_spec: JsonValue;
  execution_plan: JsonValue;
  refinements: JsonValue;
  scoring_weights: JsonValue;
  target_prospect_count: number;
  approval_policy: "approval_required" | "campaign_approved" | "manual_only";
  execution_status: SalesCampaignPlanStatus;
  current_stage: string;
  missing_details: JsonValue;
  execution_summary: string | null;
  min_qualification_score: number;
  paused_at: string | null;
  last_checkpoint_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesAgentJobRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  plan_id: string | null;
  prospect_id: string | null;
  agent_type: SalesAgentType;
  status: SalesDiscoveryJobStatus;
  idempotency_key: string | null;
  input_payload: JsonValue;
  checkpoint_state: JsonValue;
  output_summary: JsonValue;
  lock_token: string | null;
  locked_until: string | null;
  attempt_count: number;
  max_attempts: number;
  total_items: number;
  processed_items: number;
  failed_items: number;
  error_message: string | null;
  next_retry_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesResearchEvidenceRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  research_id: string | null;
  evidence_kind: "verified_fact" | "inference" | "signal" | "unknown";
  topic: string;
  claim: string;
  quote: string | null;
  source_url: string | null;
  page_type: string | null;
  http_status: number | null;
  confidence: SalesConfidenceLevel;
  retrieved_at: string;
  created_at: string;
};

export type SalesOutreachMessageRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  decision_maker_id: string | null;
  draft_id: string | null;
  direction: "outbound" | "inbound";
  channel: SalesOutreachChannel;
  message_type: "initial" | "connection_note" | "follow_up_1" | "follow_up_2" | "reply" | "other";
  recipient_name: string | null;
  recipient_address: string | null;
  recipient_profile_url: string | null;
  recipient_verified: boolean;
  subject: string | null;
  body: string;
  evidence_refs: JsonValue;
  provider: "manual" | "resend" | "gmail" | "linkedin_manual" | "whatsapp_cloud";
  provider_message_id: string | null;
  idempotency_key: string | null;
  approval_status: "pending_approval" | "approved" | "rejected";
  delivery_status: SalesOutreachDeliveryStatus;
  consent_verified: boolean;
  template_name: string | null;
  attempt_count: number;
  error_message: string | null;
  scheduled_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesOutreachEventRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  message_id: string;
  event_type: string;
  provider_event_id: string | null;
  payload: JsonValue;
  occurred_at: string;
  created_at: string;
};

export type SalesConversationReplyRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  message_id: string | null;
  channel: "email" | "linkedin" | "whatsapp" | "instagram" | "phone" | "other";
  sender_address: string | null;
  subject: string | null;
  body: string;
  classification: SalesReplyClassification;
  confidence: SalesConfidenceLevel;
  rationale: string | null;
  objections: JsonValue;
  recommended_next_action: string | null;
  suggested_followup_draft: string | null;
  followups_halted: boolean;
  received_at: string;
  classified_by: string | null;
  created_by: string | null;
  created_at: string;
};

export type SalesSuppressionRecord = {
  id: string;
  business_id: string;
  identifier_type: "email" | "domain" | "phone" | "prospect_id";
  identifier_value: string;
  reason: SalesSuppressionReason;
  source: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
};

export type SalesProviderUsageRecord = {
  id: string;
  business_id: string;
  campaign_id: string | null;
  prospect_id: string | null;
  provider: string;
  task_type: string;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  credits_used: number;
  estimated_cost_usd: number | null;
  latency_ms: number | null;
  ok: boolean;
  error_code: string | null;
  created_at: string;
};

export type SalesAgentLogRecord = {
  id: string;
  business_id: string;
  campaign_id: string | null;
  prospect_id: string | null;
  job_id: string | null;
  agent_type: string;
  level: "debug" | "info" | "warn" | "error";
  message: string;
  metadata: JsonValue;
  created_at: string;
};

export type SalesGmailConnectionStatus =
  | "connected"
  | "disconnected"
  | "error"
  | "revoked";

export type SalesGmailConnectionRecord = {
  id: string;
  business_id: string;
  gmail_address: string;
  expected_gmail_address: string | null;
  status: SalesGmailConnectionStatus;
  is_default_sender: boolean;
  scopes: string[];
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  token_expires_at: string | null;
  last_history_id: string | null;
  last_connected_at: string | null;
  last_synced_at: string | null;
  last_sync_error: string | null;
  last_error: string | null;
  connected_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SalesGmailThreadRecord = {
  id: string;
  business_id: string;
  campaign_id: string;
  prospect_id: string;
  draft_id: string | null;
  direction: "outbound" | "inbound";
  gmail_message_id: string;
  gmail_thread_id: string;
  rfc_message_id: string | null;
  idempotency_key: string | null;
  sender_email: string;
  recipient_email: string;
  subject: string | null;
  status: "sent" | "replied" | "bounced" | "unsubscribed";
  sent_at: string;
  replied_at: string | null;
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
      sales_campaign_plans: {
        Row: SalesCampaignPlanRecord;
        Insert: Partial<SalesCampaignPlanRecord> & {
          business_id: string;
          campaign_id: string;
          prompt: string;
        };
        Update: Partial<
          Omit<SalesCampaignPlanRecord, "id" | "business_id" | "campaign_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_agent_jobs: {
        Row: SalesAgentJobRecord;
        Insert: Partial<SalesAgentJobRecord> & {
          business_id: string;
          campaign_id: string;
          agent_type: SalesAgentType;
        };
        Update: Partial<
          Omit<SalesAgentJobRecord, "id" | "business_id" | "campaign_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_research_evidence: {
        Row: SalesResearchEvidenceRecord;
        Insert: Partial<SalesResearchEvidenceRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          topic: string;
          claim: string;
        };
        Update: Partial<
          Omit<SalesResearchEvidenceRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_outreach_messages: {
        Row: SalesOutreachMessageRecord;
        Insert: Partial<SalesOutreachMessageRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          channel: SalesOutreachChannel;
          body: string;
        };
        Update: Partial<
          Omit<SalesOutreachMessageRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_outreach_events: {
        Row: SalesOutreachEventRecord;
        Insert: Partial<SalesOutreachEventRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          message_id: string;
          event_type: string;
        };
        Update: Partial<
          Omit<SalesOutreachEventRecord, "id" | "business_id" | "message_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_conversation_replies: {
        Row: SalesConversationReplyRecord;
        Insert: Partial<SalesConversationReplyRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          channel: "email" | "linkedin" | "whatsapp" | "instagram" | "phone" | "other";
          body: string;
          classification: SalesReplyClassification;
        };
        Update: Partial<
          Omit<SalesConversationReplyRecord, "id" | "business_id" | "prospect_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_suppression_list: {
        Row: SalesSuppressionRecord;
        Insert: Partial<SalesSuppressionRecord> & {
          business_id: string;
          identifier_type: "email" | "domain" | "phone" | "prospect_id";
          identifier_value: string;
          reason: SalesSuppressionReason;
        };
        Update: Partial<
          Omit<SalesSuppressionRecord, "id" | "business_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_provider_usage: {
        Row: SalesProviderUsageRecord;
        Insert: Partial<SalesProviderUsageRecord> & {
          business_id: string;
          provider: string;
          task_type: string;
        };
        Update: Partial<
          Omit<SalesProviderUsageRecord, "id" | "business_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_agent_logs: {
        Row: SalesAgentLogRecord;
        Insert: Partial<SalesAgentLogRecord> & {
          business_id: string;
          agent_type: string;
          message: string;
        };
        Update: Partial<
          Omit<SalesAgentLogRecord, "id" | "business_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_gmail_connections: {
        Row: SalesGmailConnectionRecord;
        Insert: Partial<SalesGmailConnectionRecord> & {
          business_id: string;
          gmail_address: string;
        };
        Update: Partial<
          Omit<SalesGmailConnectionRecord, "id" | "business_id" | "created_at">
        >;
        Relationships: [];
      };
      sales_gmail_threads: {
        Row: SalesGmailThreadRecord;
        Insert: Partial<SalesGmailThreadRecord> & {
          business_id: string;
          campaign_id: string;
          prospect_id: string;
          gmail_message_id: string;
          gmail_thread_id: string;
          sender_email: string;
          recipient_email: string;
        };
        Update: Partial<
          Omit<SalesGmailThreadRecord, "id" | "business_id" | "campaign_id" | "prospect_id" | "created_at">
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
