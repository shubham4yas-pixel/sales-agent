-- =============================================================================
-- SalesAgent Phase 4: Prompt-Driven Autonomous AI Sales Execution Platform
-- File: docs/migrations/003_autonomous_execution_platform.sql
-- Target Engine: PostgreSQL 17.x (Transactional, Additive DDL)
--
-- Prerequisites:
--   - docs/migrations/001_sales_agent_standalone.sql already applied.
--   - docs/migrations/002_phase3_discovery.sql already applied.
--
-- Non-Destructive & Isolation Guarantees:
--   1. Does NOT drop, reset, or alter existing business, campaign, prospect,
--      research, score, draft, activity, or follow-up rows.
--   2. Every new table enables RLS via `public.is_sales_admin()` and revokes
--      ALL privileges from `PUBLIC` and `anon`.
--   3. Composite foreign keys enforce strict business + campaign + prospect
--      isolation at the PostgreSQL layer.
--   4. External communication tables enforce explicit human-approval states
--      and per-business suppression tracking.
--
-- IMPORTANT: Review carefully and execute manually in the independent
-- SalesAgent Supabase SQL Editor. Do NOT execute against ClientWeb's database.
-- Do NOT re-run migrations 001 or 002.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Campaign Execution Plans (`public.sales_campaign_plans`)
--    Stores natural-language prompt, structured spec, contextual refinements,
--    per-campaign scoring weights, and approval policy.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_campaign_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL UNIQUE,
  prompt text NOT NULL,
  structured_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  execution_plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  refinements jsonb NOT NULL DEFAULT '[]'::jsonb,
  scoring_weights jsonb NOT NULL DEFAULT '{
    "product_relevance": 20,
    "whatsapp_opportunity": 20,
    "engagement_complexity": 15,
    "ecommerce_maturity": 15,
    "growth_signals": 10,
    "decision_maker_accessibility": 10,
    "evidence_quality": 10
  }'::jsonb,
  target_prospect_count integer NOT NULL DEFAULT 30
    CHECK (target_prospect_count >= 1 AND target_prospect_count <= 200),
  approval_policy text NOT NULL DEFAULT 'approval_required'
    CHECK (approval_policy IN ('approval_required', 'campaign_approved', 'manual_only')),
  execution_status text NOT NULL DEFAULT 'draft'
    CHECK (execution_status IN (
      'draft',
      'planning',
      'running',
      'paused',
      'awaiting_approval',
      'executing',
      'completed',
      'failed',
      'cancelled'
    )),
  current_stage text NOT NULL DEFAULT 'plan'
    CHECK (current_stage IN (
      'plan',
      'discover',
      'research',
      'decision_makers',
      'qualify',
      'draft',
      'awaiting_approval',
      'execute',
      'completed'
    )),
  missing_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  execution_summary text,
  min_qualification_score integer NOT NULL DEFAULT 60
    CHECK (min_qualification_score >= 0 AND min_qualification_score <= 100),
  paused_at timestamptz,
  last_checkpoint_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_campaign_plans_id_business UNIQUE (id, business_id),
  CONSTRAINT fk_sales_campaign_plans_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_campaign_plans_business_status
  ON public.sales_campaign_plans (business_id, execution_status, updated_at DESC);

-- -----------------------------------------------------------------------------
-- 2. Agent Execution Jobs (`public.sales_agent_jobs`)
--    Checkpointed, lease-locked background queue across every agent stage.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_agent_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  plan_id uuid,
  prospect_id uuid,
  agent_type text NOT NULL
    CHECK (agent_type IN (
      'planner',
      'discovery',
      'browser_research',
      'company_research',
      'decision_maker',
      'qualification',
      'outreach',
      'reply_intelligence',
      'execution'
    )),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'paused', 'completed', 'partial', 'failed', 'cancelled')),
  idempotency_key text,
  input_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  checkpoint_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  lock_token uuid,
  locked_until timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1 AND max_attempts <= 10),
  total_items integer NOT NULL DEFAULT 0 CHECK (total_items >= 0),
  processed_items integer NOT NULL DEFAULT 0 CHECK (processed_items >= 0),
  failed_items integer NOT NULL DEFAULT 0 CHECK (failed_items >= 0),
  error_message text,
  next_retry_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_agent_jobs_idempotency UNIQUE (business_id, idempotency_key),
  CONSTRAINT fk_sales_agent_jobs_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_agent_jobs_plan_business
    FOREIGN KEY (plan_id, business_id)
    REFERENCES public.sales_campaign_plans(id, business_id)
    ON DELETE SET NULL (plan_id),
  CONSTRAINT fk_sales_agent_jobs_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_agent_jobs_queue
  ON public.sales_agent_jobs (status, next_retry_at, created_at ASC)
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS idx_sales_agent_jobs_business_campaign
  ON public.sales_agent_jobs (business_id, campaign_id, agent_type, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Structured Research Evidence (`public.sales_research_evidence`)
--    Separates verbatim verified facts from inferences/hypotheses with provenance.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_research_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  research_id uuid,
  evidence_kind text NOT NULL DEFAULT 'verified_fact'
    CHECK (evidence_kind IN ('verified_fact', 'inference', 'signal', 'unknown')),
  topic text NOT NULL
    CHECK (topic IN (
      'products',
      'audience',
      'pricing',
      'business_model',
      'ecommerce',
      'sales_channels',
      'support',
      'whatsapp',
      'maturity',
      'growth',
      'contact',
      'leadership',
      'marketing'
    )),
  claim text NOT NULL,
  quote text,
  source_url text,
  page_type text,
  http_status integer,
  confidence text NOT NULL DEFAULT 'medium'
    CHECK (confidence IN ('high', 'medium', 'low')),
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_evidence_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_evidence_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_evidence_research_business
    FOREIGN KEY (research_id, business_id)
    REFERENCES public.sales_research(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_evidence_prospect
  ON public.sales_research_evidence (business_id, prospect_id, evidence_kind, topic);

-- -----------------------------------------------------------------------------
-- 4. Outreach Messages (`public.sales_outreach_messages`)
--    Durable execution state for approved messages across permitted channels.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_outreach_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  decision_maker_id uuid,
  draft_id uuid,
  direction text NOT NULL DEFAULT 'outbound'
    CHECK (direction IN ('outbound', 'inbound')),
  channel text NOT NULL
    CHECK (channel IN ('email', 'linkedin', 'whatsapp', 'instagram', 'other')),
  message_type text NOT NULL DEFAULT 'initial'
    CHECK (message_type IN ('initial', 'connection_note', 'follow_up_1', 'follow_up_2', 'reply', 'other')),
  recipient_name text,
  recipient_address text,
  recipient_profile_url text,
  recipient_verified boolean NOT NULL DEFAULT false,
  subject text,
  body text NOT NULL,
  evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  provider text NOT NULL DEFAULT 'manual'
    CHECK (provider IN ('manual', 'resend', 'gmail', 'linkedin_manual', 'whatsapp_cloud')),
  provider_message_id text,
  idempotency_key text,
  approval_status text NOT NULL DEFAULT 'pending_approval'
    CHECK (approval_status IN ('pending_approval', 'approved', 'rejected')),
  delivery_status text NOT NULL DEFAULT 'draft'
    CHECK (delivery_status IN (
      'draft',
      'queued',
      'sending',
      'sent',
      'delivered',
      'bounced',
      'complained',
      'failed',
      'suppressed',
      'manual_sent',
      'cancelled'
    )),
  consent_verified boolean NOT NULL DEFAULT false,
  template_name text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  error_message text,
  scheduled_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_outreach_messages_id_business UNIQUE (id, business_id),
  CONSTRAINT uq_sales_outreach_messages_idempotency UNIQUE (business_id, idempotency_key),
  CONSTRAINT fk_sales_outreach_msg_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_outreach_msg_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_outreach_msg_dm_business
    FOREIGN KEY (decision_maker_id, business_id)
    REFERENCES public.sales_decision_makers(id, business_id)
    ON DELETE SET NULL (decision_maker_id),
  CONSTRAINT fk_sales_outreach_msg_draft_business
    FOREIGN KEY (draft_id, business_id)
    REFERENCES public.sales_outreach_drafts(id, business_id)
    ON DELETE SET NULL (draft_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_outreach_messages_campaign_status
  ON public.sales_outreach_messages (business_id, campaign_id, approval_status, delivery_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_outreach_messages_provider_id
  ON public.sales_outreach_messages (provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 5. Outreach Delivery Events (`public.sales_outreach_events`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_outreach_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  message_id uuid NOT NULL,
  event_type text NOT NULL
    CHECK (event_type IN (
      'queued',
      'approved',
      'rejected',
      'sent',
      'delivered',
      'opened',
      'clicked',
      'bounced',
      'complained',
      'failed',
      'replied',
      'unsubscribed',
      'suppressed',
      'manual_sent'
    )),
  provider_event_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_outreach_events_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_outreach_events_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_outreach_events_msg_business
    FOREIGN KEY (message_id, business_id)
    REFERENCES public.sales_outreach_messages(id, business_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_outreach_events_message
  ON public.sales_outreach_events (business_id, message_id, occurred_at DESC);

-- -----------------------------------------------------------------------------
-- 6. Conversation Replies (`public.sales_conversation_replies`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_conversation_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  message_id uuid,
  channel text NOT NULL
    CHECK (channel IN ('email', 'linkedin', 'whatsapp', 'instagram', 'phone', 'other')),
  sender_address text,
  subject text,
  body text NOT NULL,
  classification text NOT NULL
    CHECK (classification IN (
      'interested',
      'meeting_requested',
      'needs_more_info',
      'not_interested',
      'no_response',
      'wrong_contact',
      'out_of_office',
      'unsubscribed'
    )),
  confidence text NOT NULL DEFAULT 'medium'
    CHECK (confidence IN ('high', 'medium', 'low')),
  rationale text,
  objections jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommended_next_action text,
  suggested_followup_draft text,
  followups_halted boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now(),
  classified_by text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_replies_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_replies_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_replies_msg_business
    FOREIGN KEY (message_id, business_id)
    REFERENCES public.sales_outreach_messages(id, business_id)
    ON DELETE SET NULL (message_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_replies_business_class
  ON public.sales_conversation_replies (business_id, campaign_id, classification, received_at DESC);

-- -----------------------------------------------------------------------------
-- 7. Suppression List (`public.sales_suppression_list`)
--    Per-business opt-out, bounce, complaint, and do-not-contact registry.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_suppression_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  identifier_type text NOT NULL
    CHECK (identifier_type IN ('email', 'domain', 'phone', 'prospect_id')),
  identifier_value text NOT NULL,
  reason text NOT NULL
    CHECK (reason IN ('unsubscribed', 'bounced', 'complaint', 'not_interested', 'wrong_contact', 'manual')),
  source text NOT NULL DEFAULT 'operator',
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_suppression_business_identifier
    UNIQUE (business_id, identifier_type, identifier_value)
);

CREATE INDEX IF NOT EXISTS idx_sales_suppression_lookup
  ON public.sales_suppression_list (business_id, identifier_type, identifier_value);

-- -----------------------------------------------------------------------------
-- 8. Provider Usage & Cost Tracking (`public.sales_provider_usage`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_provider_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid,
  prospect_id uuid,
  provider text NOT NULL,
  task_type text NOT NULL,
  model text,
  prompt_tokens integer NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
  completion_tokens integer NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
  credits_used numeric(10, 4) NOT NULL DEFAULT 0 CHECK (credits_used >= 0),
  estimated_cost_usd numeric(10, 6) CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
  latency_ms integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
  ok boolean NOT NULL DEFAULT true,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_usage_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE SET NULL (campaign_id),
  CONSTRAINT fk_sales_usage_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE SET NULL (prospect_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_usage_business_time
  ON public.sales_provider_usage (business_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 9. Agent Execution Audit Logs (`public.sales_agent_logs`)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_agent_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid,
  prospect_id uuid,
  job_id uuid,
  agent_type text NOT NULL,
  level text NOT NULL DEFAULT 'info'
    CHECK (level IN ('debug', 'info', 'warn', 'error')),
  message text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_sales_agent_logs_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_agent_logs_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE SET NULL (prospect_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_agent_logs_campaign_time
  ON public.sales_agent_logs (business_id, campaign_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 10. Triggers & RLS Policies
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_sales_campaign_plans_updated_at ON public.sales_campaign_plans;
CREATE TRIGGER trg_sales_campaign_plans_updated_at
  BEFORE UPDATE ON public.sales_campaign_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_agent_jobs_updated_at ON public.sales_agent_jobs;
CREATE TRIGGER trg_sales_agent_jobs_updated_at
  BEFORE UPDATE ON public.sales_agent_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DROP TRIGGER IF EXISTS trg_sales_outreach_messages_updated_at ON public.sales_outreach_messages;
CREATE TRIGGER trg_sales_outreach_messages_updated_at
  BEFORE UPDATE ON public.sales_outreach_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

DO $$
DECLARE
  tbl text;
  tbls text[] := ARRAY[
    'sales_campaign_plans',
    'sales_agent_jobs',
    'sales_research_evidence',
    'sales_outreach_messages',
    'sales_outreach_events',
    'sales_conversation_replies',
    'sales_suppression_list',
    'sales_provider_usage',
    'sales_agent_logs'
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
