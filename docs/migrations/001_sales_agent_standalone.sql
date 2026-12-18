-- =============================================================================
-- SalesAgent Standalone: Independent Multi-Business Schema & Admin-Only RLS
-- File: docs/migrations/001_sales_agent_standalone.sql
--
-- Security & Isolation Guarantees:
--   1. 100% standalone schema with ZERO dependencies on any external project's
--      database tables, roles, or authorization functions.
--   2. Dedicated `public.sales_admins` allowlist and `public.is_sales_admin()`
--      predicate (`SECURITY DEFINER`, fails closed when empty or unverified).
--   3. `PUBLIC` and `anon` have ZERO privileges on every table.
--   4. Multi-business isolation is enforced both logically (`business_id`,
--      `campaign_id`) and relationally via composite foreign keys
--      `(campaign_id, business_id)` and `(prospect_id, business_id)`.
--
-- IMPORTANT: Review carefully and execute manually in the NEW SalesAgent
-- Supabase project's SQL Editor. Do NOT execute against ClientWeb's database.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Scoped `updated_at` Trigger Helper
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_sales_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_sales_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_sales_updated_at() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Standalone Administrator Allowlist (`service_role` only)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE
    CONSTRAINT chk_sales_admins_email_lowercase CHECK (
      email = lower(trim(email)) AND length(email) > 3
    ),
  display_name text,
  role text NOT NULL DEFAULT 'admin'
    CHECK (role IN ('owner', 'admin')),
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sales_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_admins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_admins TO service_role;

CREATE OR REPLACE FUNCTION public.is_sales_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.sales_admins sa
      WHERE sa.user_id = auth.uid()
        AND sa.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.is_sales_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_sales_admin() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Business Profiles (`sales_businesses`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  website_url text,
  industry text NOT NULL DEFAULT '',
  products_services text NOT NULL DEFAULT '',
  target_customers text NOT NULL DEFAULT '',
  value_propositions text NOT NULL DEFAULT '',
  pricing_summary text NOT NULL DEFAULT '',
  unique_selling_points text NOT NULL DEFAULT '',
  positioning text NOT NULL DEFAULT '',
  supported_countries text[] NOT NULL DEFAULT ARRAY['India'],
  target_industries text[] NOT NULL DEFAULT '{}',
  ideal_customer_profile text NOT NULL DEFAULT '',
  sales_instructions text NOT NULL DEFAULT '',
  verified_capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sales_businesses_status_created
  ON public.sales_businesses (status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Standalone Settings (Global defaults + optional per-business overrides)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid UNIQUE REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  scope_key text NOT NULL UNIQUE,
  scoring_weights jsonb NOT NULL DEFAULT '{
    "industry_relevance": 25,
    "whatsapp_automation_need": 20,
    "business_size_activity": 15,
    "identifiable_opportunity": 20,
    "decision_maker_accessibility": 10,
    "geographic_commercial_suitability": 10
  }'::jsonb,
  priority_thresholds jsonb NOT NULL DEFAULT '{
    "high": 75,
    "medium": 50
  }'::jsonb,
  monthly_ai_budget_usd numeric(10, 2) NOT NULL DEFAULT 25.00
    CHECK (monthly_ai_budget_usd >= 0),
  active_discovery_provider text NOT NULL DEFAULT 'manual'
    CHECK (active_discovery_provider IN ('manual', 'csv', 'url_batch')),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_sales_settings_scope_consistency CHECK (
    (business_id IS NULL AND scope_key = 'global') OR
    (business_id IS NOT NULL AND scope_key = ('business:' || business_id::text))
  )
);

INSERT INTO public.sales_settings (scope_key)
VALUES ('global')
ON CONFLICT (scope_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Business-Scoped Campaigns (`sales_campaigns`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  objective text NOT NULL DEFAULT '',
  target_country text,
  target_location text,
  target_industry text,
  target_business_type text,
  search_keywords text[] NOT NULL DEFAULT '{}',
  ideal_customer_profile text NOT NULL DEFAULT '',
  qualification_criteria text NOT NULL DEFAULT '',
  outreach_strategy text NOT NULL DEFAULT '',
  provider text NOT NULL DEFAULT 'manual'
    CHECK (provider IN ('manual', 'csv', 'url_batch')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'completed', 'archived')),
  candidates_found integer NOT NULL DEFAULT 0 CHECK (candidates_found >= 0),
  prospects_created integer NOT NULL DEFAULT 0 CHECK (prospects_created >= 0),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_campaigns_id_business UNIQUE (id, business_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_campaigns_business_status
  ON public.sales_campaigns (business_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_campaigns_country_industry
  ON public.sales_campaigns (target_country, target_industry);

-- -----------------------------------------------------------------------------
-- 5. Prospects (`sales_prospects`) — Strictly Scoped to Business + Campaign
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_prospects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  business_name text NOT NULL,
  normalized_name text NOT NULL,
  website_url text,
  normalized_domain text,
  industry text,
  business_type text,
  country text,
  location text,
  company_size text,
  description text,
  products_services text,
  target_customers text,
  public_email text,
  public_phone text,
  social_profiles jsonb NOT NULL DEFAULT '{}'::jsonb,
  channel_signals jsonb NOT NULL DEFAULT '[]'::jsonb,
  pipeline_stage text NOT NULL DEFAULT 'new'
    CHECK (pipeline_stage IN (
      'new',
      'researched',
      'qualified',
      'contacted',
      'responded',
      'demo_scheduled',
      'demo_completed',
      'proposal_sent',
      'negotiation',
      'won',
      'lost',
      'follow_up_required'
    )),
  priority text NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('high', 'medium', 'low')),
  latest_score integer
    CHECK (latest_score IS NULL OR (latest_score >= 0 AND latest_score <= 100)),
  currency text NOT NULL DEFAULT 'INR',
  estimated_deal_value numeric(12, 2)
    CHECK (estimated_deal_value IS NULL OR estimated_deal_value >= 0),
  expected_monthly_revenue numeric(12, 2)
    CHECK (expected_monthly_revenue IS NULL OR expected_monthly_revenue >= 0),
  lost_reason text,
  source text NOT NULL DEFAULT 'manual',
  source_url text,
  possible_duplicate_of uuid,
  duplicate_business_id uuid,
  duplicate_dismissed boolean NOT NULL DEFAULT false,
  last_contact_at timestamptz,
  next_followup_at timestamptz,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_prospects_id_business UNIQUE (id, business_id),
  CONSTRAINT fk_sales_prospects_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_prospects_duplicate_same_business
    FOREIGN KEY (possible_duplicate_of, duplicate_business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE SET NULL (possible_duplicate_of, duplicate_business_id),
  CONSTRAINT chk_sales_prospects_duplicate_business CHECK (
    (possible_duplicate_of IS NULL AND duplicate_business_id IS NULL) OR
    (
      possible_duplicate_of IS NOT NULL
      AND duplicate_business_id = business_id
      AND possible_duplicate_of <> id
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_sales_prospects_business_domain
  ON public.sales_prospects (business_id, normalized_domain)
  WHERE normalized_domain IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_prospects_business_name_country
  ON public.sales_prospects (business_id, normalized_name, country);

CREATE INDEX IF NOT EXISTS idx_sales_prospects_campaign_stage
  ON public.sales_prospects (campaign_id, pipeline_stage, next_followup_at);

CREATE INDEX IF NOT EXISTS idx_sales_prospects_business_priority_score
  ON public.sales_prospects (business_id, priority, latest_score DESC NULLS LAST);

-- -----------------------------------------------------------------------------
-- 6. Decision Makers (`sales_decision_makers`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_decision_makers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  full_name text,
  designation text NOT NULL,
  company text,
  public_profile_url text,
  public_business_email text,
  public_business_phone text,
  source_url text,
  verification_status text NOT NULL DEFAULT 'unavailable'
    CHECK (verification_status IN ('verified', 'unavailable')),
  confidence text NOT NULL DEFAULT 'low'
    CHECK (confidence IN ('high', 'medium', 'low')),
  is_primary boolean NOT NULL DEFAULT false,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_decision_makers_id_business UNIQUE (id, business_id),
  CONSTRAINT fk_sales_dm_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_dm_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_decision_makers_prospect
  ON public.sales_decision_makers (business_id, prospect_id, is_primary DESC);

-- -----------------------------------------------------------------------------
-- 7. Research Profiles (`sales_research`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_research (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  verified_facts jsonb NOT NULL DEFAULT '[]'::jsonb,
  reasonable_hypotheses jsonb NOT NULL DEFAULT '[]'::jsonb,
  unknown_information jsonb NOT NULL DEFAULT '[]'::jsonb,
  communication_challenges jsonb NOT NULL DEFAULT '[]'::jsonb,
  automation_opportunities jsonb NOT NULL DEFAULT '[]'::jsonb,
  pain_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  growth_signals jsonb NOT NULL DEFAULT '[]'::jsonb,
  business_fit_summary text,
  source_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw_sources_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_model text,
  prompt_tokens integer CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
  completion_tokens integer CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
  estimated_cost_usd numeric(10, 6)
    CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
  created_by uuid,
  researched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_research_id_business UNIQUE (id, business_id),
  CONSTRAINT fk_sales_research_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_research_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_research_prospect_time
  ON public.sales_research (business_id, prospect_id, researched_at DESC);

-- -----------------------------------------------------------------------------
-- 8. Qualification Scores (`sales_scores`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  research_id uuid,
  total_score integer NOT NULL CHECK (total_score >= 0 AND total_score <= 100),
  priority_tier text NOT NULL CHECK (priority_tier IN ('high', 'medium', 'low')),
  industry_relevance_score integer NOT NULL CHECK (industry_relevance_score >= 0),
  automation_need_score integer NOT NULL CHECK (automation_need_score >= 0),
  business_size_score integer NOT NULL CHECK (business_size_score >= 0),
  identifiable_opportunity_score integer NOT NULL CHECK (identifiable_opportunity_score >= 0),
  decision_maker_score integer NOT NULL CHECK (decision_maker_score >= 0),
  geographic_fit_score integer NOT NULL CHECK (geographic_fit_score >= 0),
  weights_snapshot jsonb NOT NULL,
  reasoning text NOT NULL,
  strongest_opportunity text,
  potential_objections jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommended_use_case text,
  ai_model text,
  prompt_tokens integer CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
  completion_tokens integer CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
  estimated_cost_usd numeric(10, 6)
    CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
  created_by uuid,
  scored_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_scores_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_scores_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_scores_research_business
    FOREIGN KEY (research_id, business_id)
    REFERENCES public.sales_research(id, business_id)
    ON DELETE SET NULL (research_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_scores_prospect_time
  ON public.sales_scores (business_id, prospect_id, scored_at DESC);

-- -----------------------------------------------------------------------------
-- 9. Outreach Drafts (`sales_outreach_drafts`) — Manual Review & Copy Only
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_outreach_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  decision_maker_id uuid,
  channel text NOT NULL
    CHECK (channel IN ('linkedin', 'email', 'whatsapp', 'instagram', 'other')),
  approach text NOT NULL
    CHECK (approach IN (
      'short_direct',
      'problem_focused',
      'business_specific',
      'demo_focused',
      'follow_up'
    )),
  subject text,
  body text NOT NULL,
  verified_detail_referenced text,
  business_capability_referenced text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'edited', 'approved', 'rejected', 'copied')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ai_model text,
  prompt_tokens integer CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
  completion_tokens integer CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
  estimated_cost_usd numeric(10, 6)
    CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
  approved_at timestamptz,
  copied_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_outreach_drafts_id_business UNIQUE (id, business_id),
  CONSTRAINT fk_sales_drafts_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_drafts_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_drafts_decision_maker_business
    FOREIGN KEY (decision_maker_id, business_id)
    REFERENCES public.sales_decision_makers(id, business_id)
    ON DELETE SET NULL (decision_maker_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_outreach_drafts_business_status
  ON public.sales_outreach_drafts (business_id, prospect_id, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 10. Activity Log (`sales_activities`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  decision_maker_id uuid,
  draft_id uuid,
  activity_type text NOT NULL
    CHECK (activity_type IN (
      'prospect_created',
      'stage_changed',
      'note',
      'outreach_logged',
      'response_received',
      'demo_scheduled',
      'demo_completed',
      'proposal_sent',
      'followup_scheduled',
      'followup_completed',
      'followup_rescheduled',
      'research_run',
      'score_run',
      'draft_generated',
      'draft_edited',
      'draft_approved',
      'draft_rejected',
      'draft_copied',
      'duplicate_reviewed'
    )),
  channel text
    CHECK (channel IS NULL OR channel IN ('linkedin', 'email', 'whatsapp', 'instagram', 'phone', 'other')),
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_activities_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_activities_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_activities_decision_maker_business
    FOREIGN KEY (decision_maker_id, business_id)
    REFERENCES public.sales_decision_makers(id, business_id)
    ON DELETE SET NULL (decision_maker_id),
  CONSTRAINT fk_sales_activities_draft_business
    FOREIGN KEY (draft_id, business_id)
    REFERENCES public.sales_outreach_drafts(id, business_id)
    ON DELETE SET NULL (draft_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_activities_business_occurred
  ON public.sales_activities (business_id, prospect_id, occurred_at DESC);

-- -----------------------------------------------------------------------------
-- 11. Follow-up Tasks (`sales_followups`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  draft_id uuid,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'rescheduled', 'cancelled')),
  recommendation_reason text,
  outcome_notes text,
  reschedule_count integer NOT NULL DEFAULT 0 CHECK (reschedule_count >= 0),
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_followups_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_followups_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_followups_draft_business
    FOREIGN KEY (draft_id, business_id)
    REFERENCES public.sales_outreach_drafts(id, business_id)
    ON DELETE SET NULL (draft_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_followups_business_status_due
  ON public.sales_followups (business_id, status, due_at ASC);

-- -----------------------------------------------------------------------------
-- 12. `updated_at` Triggers
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_sales_admins_updated_at ON public.sales_admins;
CREATE TRIGGER trg_sales_admins_updated_at
  BEFORE UPDATE ON public.sales_admins
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_businesses_updated_at ON public.sales_businesses;
CREATE TRIGGER trg_sales_businesses_updated_at
  BEFORE UPDATE ON public.sales_businesses
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_settings_updated_at ON public.sales_settings;
CREATE TRIGGER trg_sales_settings_updated_at
  BEFORE UPDATE ON public.sales_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_campaigns_updated_at ON public.sales_campaigns;
CREATE TRIGGER trg_sales_campaigns_updated_at
  BEFORE UPDATE ON public.sales_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_prospects_updated_at ON public.sales_prospects;
CREATE TRIGGER trg_sales_prospects_updated_at
  BEFORE UPDATE ON public.sales_prospects
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_decision_makers_updated_at ON public.sales_decision_makers;
CREATE TRIGGER trg_sales_decision_makers_updated_at
  BEFORE UPDATE ON public.sales_decision_makers
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_outreach_drafts_updated_at ON public.sales_outreach_drafts;
CREATE TRIGGER trg_sales_outreach_drafts_updated_at
  BEFORE UPDATE ON public.sales_outreach_drafts
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_followups_updated_at ON public.sales_followups;
CREATE TRIGGER trg_sales_followups_updated_at
  BEFORE UPDATE ON public.sales_followups
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

-- -----------------------------------------------------------------------------
-- 13. RLS Policies Enforced via `public.is_sales_admin()`
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  tbl text;
  tbls text[] := ARRAY[
    'sales_businesses',
    'sales_settings',
    'sales_campaigns',
    'sales_prospects',
    'sales_decision_makers',
    'sales_research',
    'sales_scores',
    'sales_outreach_drafts',
    'sales_activities',
    'sales_followups'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role', tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I_select_sales_admin ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_insert_sales_admin ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_update_sales_admin ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_delete_sales_admin ON public.%I', tbl, tbl);

    EXECUTE format(
      'CREATE POLICY %I_select_sales_admin ON public.%I FOR SELECT TO authenticated USING (public.is_sales_admin())',
      tbl, tbl
    );
    EXECUTE format(
      'CREATE POLICY %I_insert_sales_admin ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_sales_admin())',
      tbl, tbl
    );
    EXECUTE format(
      'CREATE POLICY %I_update_sales_admin ON public.%I FOR UPDATE TO authenticated USING (public.is_sales_admin()) WITH CHECK (public.is_sales_admin())',
      tbl, tbl
    );
    EXECUTE format(
      'CREATE POLICY %I_delete_sales_admin ON public.%I FOR DELETE TO authenticated USING (public.is_sales_admin())',
      tbl, tbl
    );
  END LOOP;
END;
$$;

COMMIT;

-- =============================================================================
-- Manual Post-Migration Step (Execute in your NEW SalesAgent Supabase SQL Editor):
-- Insert ONLY the verified Supabase Auth UUID and email of authorized SalesAgent admins:
--
--   INSERT INTO public.sales_admins (user_id, email, display_name, role, notes)
--   VALUES (
--     '<SUPABASE_AUTH_USER_UUID>',
--     '<ADMIN_EMAIL>',
--     'Founder',
--     'owner',
--     'Primary SalesAgent administrator'
--   )
--   ON CONFLICT (user_id) DO UPDATE
--   SET email = EXCLUDED.email, is_active = true;
-- =============================================================================
