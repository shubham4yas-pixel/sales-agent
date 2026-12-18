-- =============================================================================
-- SalesAgent Phase 3: Prospect Discovery Jobs & Review Queue Migration
-- File: docs/migrations/002_phase3_discovery.sql
-- Target Engine: PostgreSQL 17.12 (Transactional DDL)
--
-- Prerequisites:
--   - docs/migrations/001_sales_agent_standalone.sql already applied.
--
-- Security & Isolation Guarantees:
--   1. `sales_discovery_jobs` enforces strict business + campaign ownership via
--      composite foreign key `(campaign_id, business_id)`.
--   2. `sales_prospects.discovery_job_id` enforces same `business_id` and
--      `campaign_id` at the PostgreSQL layer via composite FK
--      `(discovery_job_id, business_id, campaign_id)` with column-scoped
--      `ON DELETE SET NULL (discovery_job_id)`.
--   3. RLS strictly enforced via `public.is_sales_admin()`, with `PUBLIC` and
--      `anon` privileges revoked.
--   4. Preserves all existing businesses, campaigns, settings, and any existing
--      prospects (backfills pre-migration prospects as `'approved'`, while
--      setting `DEFAULT 'pending_review'` for all newly discovered prospects).
--
-- IMPORTANT: Review carefully and execute manually in the independent
-- SalesAgent Supabase SQL Editor. Do NOT reset or re-run migration 001.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Discovery Jobs Table (`public.sales_discovery_jobs`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_discovery_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'tavily'
    CHECK (provider IN ('manual', 'csv', 'url_batch', 'tavily', 'serper', 'brave')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued',
      'running',
      'paused',
      'completed',
      'partial',
      'failed',
      'cancelled'
    )),
  query_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  cursor_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  step_lock_token uuid,
  step_locked_until timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  total_items integer NOT NULL DEFAULT 0 CHECK (total_items >= 0),
  processed_items integer NOT NULL DEFAULT 0 CHECK (processed_items >= 0),
  candidates_found integer NOT NULL DEFAULT 0 CHECK (candidates_found >= 0),
  prospects_created integer NOT NULL DEFAULT 0 CHECK (prospects_created >= 0),
  duplicates_flagged integer NOT NULL DEFAULT 0 CHECK (duplicates_flagged >= 0),
  failed_items integer NOT NULL DEFAULT 0 CHECK (failed_items >= 0),
  failure_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  estimated_cost_usd numeric(10, 6) NOT NULL DEFAULT 0
    CHECK (estimated_cost_usd >= 0),
  error_message text,
  started_at timestamptz,
  paused_at timestamptz,
  finished_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_discovery_jobs_id_business_campaign
    UNIQUE (id, business_id, campaign_id),
  CONSTRAINT fk_sales_discovery_jobs_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_discovery_jobs_business_campaign
  ON public.sales_discovery_jobs (business_id, campaign_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_discovery_jobs_status
  ON public.sales_discovery_jobs (status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_sales_discovery_jobs_updated_at ON public.sales_discovery_jobs;
CREATE TRIGGER trg_sales_discovery_jobs_updated_at
  BEFORE UPDATE ON public.sales_discovery_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

ALTER TABLE public.sales_discovery_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_discovery_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_discovery_jobs TO authenticated, service_role;

DROP POLICY IF EXISTS sales_discovery_jobs_select_sales_admin ON public.sales_discovery_jobs;
DROP POLICY IF EXISTS sales_discovery_jobs_insert_sales_admin ON public.sales_discovery_jobs;
DROP POLICY IF EXISTS sales_discovery_jobs_update_sales_admin ON public.sales_discovery_jobs;
DROP POLICY IF EXISTS sales_discovery_jobs_delete_sales_admin ON public.sales_discovery_jobs;

CREATE POLICY sales_discovery_jobs_select_sales_admin
  ON public.sales_discovery_jobs FOR SELECT TO authenticated
  USING (public.is_sales_admin());

CREATE POLICY sales_discovery_jobs_insert_sales_admin
  ON public.sales_discovery_jobs FOR INSERT TO authenticated
  WITH CHECK (public.is_sales_admin());

CREATE POLICY sales_discovery_jobs_update_sales_admin
  ON public.sales_discovery_jobs FOR UPDATE TO authenticated
  USING (public.is_sales_admin())
  WITH CHECK (public.is_sales_admin());

CREATE POLICY sales_discovery_jobs_delete_sales_admin
  ON public.sales_discovery_jobs FOR DELETE TO authenticated
  USING (public.is_sales_admin());

-- -----------------------------------------------------------------------------
-- 2. Prospect Review Triage & Provenance (`sales_prospects`)
--    - Pre-existing prospects (if any) are preserved as `'approved'` so they
--      remain eligible for deeper research.
--    - All newly created prospects default to `'pending_review'`.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales_prospects'
      AND column_name = 'review_status'
  ) THEN
    ALTER TABLE public.sales_prospects ADD COLUMN review_status text;

    UPDATE public.sales_prospects
    SET review_status = 'approved'
    WHERE review_status IS NULL;

    ALTER TABLE public.sales_prospects
      ALTER COLUMN review_status SET DEFAULT 'pending_review',
      ALTER COLUMN review_status SET NOT NULL;
  END IF;
END;
$$;

ALTER TABLE public.sales_prospects
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS discovery_job_id uuid,
  ADD COLUMN IF NOT EXISTS discovered_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS discovery_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.sales_prospects
  DROP CONSTRAINT IF EXISTS chk_sales_prospects_review_status;

ALTER TABLE public.sales_prospects
  ADD CONSTRAINT chk_sales_prospects_review_status
  CHECK (review_status IN ('pending_review', 'approved', 'rejected'));

ALTER TABLE public.sales_prospects
  DROP CONSTRAINT IF EXISTS fk_sales_prospects_discovery_job_business;

ALTER TABLE public.sales_prospects
  ADD CONSTRAINT fk_sales_prospects_discovery_job_business
  FOREIGN KEY (discovery_job_id, business_id, campaign_id)
  REFERENCES public.sales_discovery_jobs(id, business_id, campaign_id)
  ON DELETE SET NULL (discovery_job_id);

CREATE INDEX IF NOT EXISTS idx_sales_prospects_review_queue
  ON public.sales_prospects (business_id, campaign_id, review_status, discovered_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_prospects_discovery_job
  ON public.sales_prospects (discovery_job_id)
  WHERE discovery_job_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Targeted Replacement of Exact Migration-001 CHECK Constraints
--    Replacing ONLY:
--      - sales_campaigns_provider_check         (sales_campaigns.provider)
--      - sales_settings_active_discovery_provider_check (sales_settings.active_discovery_provider)
--      - sales_activities_activity_type_check   (sales_activities.activity_type)
--    All other CHECK constraints (status, non-negative counts, scope_key,
--    channel, duplicate business checks, etc.) remain untouched.
-- -----------------------------------------------------------------------------

ALTER TABLE public.sales_campaigns
  DROP CONSTRAINT IF EXISTS sales_campaigns_provider_check,
  DROP CONSTRAINT IF EXISTS chk_sales_campaigns_provider;

ALTER TABLE public.sales_campaigns
  ADD CONSTRAINT chk_sales_campaigns_provider
  CHECK (provider IN ('manual', 'csv', 'url_batch', 'tavily', 'serper', 'brave'));

ALTER TABLE public.sales_settings
  DROP CONSTRAINT IF EXISTS sales_settings_active_discovery_provider_check,
  DROP CONSTRAINT IF EXISTS chk_sales_settings_discovery_provider;

ALTER TABLE public.sales_settings
  ADD CONSTRAINT chk_sales_settings_discovery_provider
  CHECK (active_discovery_provider IN ('manual', 'csv', 'url_batch', 'tavily', 'serper', 'brave'));

ALTER TABLE public.sales_activities
  DROP CONSTRAINT IF EXISTS sales_activities_activity_type_check,
  DROP CONSTRAINT IF EXISTS chk_sales_activities_type;

ALTER TABLE public.sales_activities
  ADD CONSTRAINT chk_sales_activities_type
  CHECK (activity_type IN (
    'prospect_created',
    'prospect_approved',
    'prospect_rejected',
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
  ));

COMMIT;
