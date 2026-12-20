-- =============================================================================
-- SalesAgent Phase 5: Official Gmail OAuth 2.0 & Thread Tracking Integration
-- File: docs/migrations/004_gmail_integration.sql
-- Target Engine: PostgreSQL 17.x (Transactional, Additive DDL)
--
-- Prerequisites:
--   - docs/migrations/001_sales_agent_standalone.sql already applied.
--   - Works cleanly whether or not migration 003 has been executed.
--
-- Security & Isolation Guarantees:
--   1. `public.sales_gmail_connections` stores AES-256-GCM encrypted OAuth
--      tokens strictly for `service_role` ONLY. `PUBLIC`, `anon`, and
--      `authenticated` have ZERO privileges (same hardening as `sales_admins`).
--   2. `public.sales_gmail_threads` stores non-secret Gmail message/thread IDs
--      for reply matching, conversation threading, and duplicate-send
--      prevention. Protected by RLS `public.is_sales_admin()` and composite
--      foreign keys enforcing strict business + campaign + prospect isolation.
--   3. Non-destructive: does NOT drop, alter, or reset any existing table.
--
-- IMPORTANT: Review carefully and execute manually in the independent
-- SalesAgent Supabase SQL Editor. Do NOT execute against ClientWeb's database.
-- Do NOT re-run migrations 001 or 002.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Encrypted Gmail OAuth Connections (`service_role` ONLY)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_gmail_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL UNIQUE REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  gmail_address text NOT NULL
    CONSTRAINT chk_sales_gmail_address_lowercase CHECK (
      gmail_address = lower(trim(gmail_address)) AND position('@' in gmail_address) > 1
    ),
  expected_gmail_address text,
  status text NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'disconnected', 'error', 'revoked')),
  is_default_sender boolean NOT NULL DEFAULT true,
  scopes text[] NOT NULL DEFAULT '{}',
  encrypted_access_token text,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  last_history_id text,
  last_connected_at timestamptz,
  last_synced_at timestamptz,
  last_sync_error text,
  last_error text,
  connected_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sales_gmail_connections_status
  ON public.sales_gmail_connections (status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_sales_gmail_connections_updated_at ON public.sales_gmail_connections;
CREATE TRIGGER trg_sales_gmail_connections_updated_at
  BEFORE UPDATE ON public.sales_gmail_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

ALTER TABLE public.sales_gmail_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_gmail_connections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_gmail_connections TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Gmail Sent Messages & Thread Registry (RLS `public.is_sales_admin()`)
--    Enables incremental History API reply matching, conversation threading,
--    and strict duplicate-send prevention without storing secrets.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sales_gmail_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  draft_id uuid,
  direction text NOT NULL DEFAULT 'outbound'
    CHECK (direction IN ('outbound', 'inbound')),
  gmail_message_id text NOT NULL,
  gmail_thread_id text NOT NULL,
  rfc_message_id text,
  idempotency_key text,
  sender_email text NOT NULL,
  recipient_email text NOT NULL,
  subject text,
  status text NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'replied', 'bounced', 'unsubscribed')),
  sent_at timestamptz NOT NULL DEFAULT now(),
  replied_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_gmail_threads_business_msg
    UNIQUE (business_id, gmail_message_id),
  CONSTRAINT uq_sales_gmail_threads_business_idempotency
    UNIQUE (business_id, idempotency_key),
  CONSTRAINT fk_sales_gmail_threads_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_gmail_threads_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_gmail_threads_draft_business
    FOREIGN KEY (draft_id, business_id)
    REFERENCES public.sales_outreach_drafts(id, business_id)
    ON DELETE SET NULL (draft_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_gmail_threads_lookup
  ON public.sales_gmail_threads (business_id, gmail_thread_id, direction, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_gmail_threads_prospect
  ON public.sales_gmail_threads (business_id, prospect_id, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_gmail_threads_campaign
  ON public.sales_gmail_threads (business_id, campaign_id, status, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_gmail_threads_rfc_msg
  ON public.sales_gmail_threads (business_id, rfc_message_id)
  WHERE rfc_message_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_sales_gmail_threads_updated_at ON public.sales_gmail_threads;
CREATE TRIGGER trg_sales_gmail_threads_updated_at
  BEFORE UPDATE ON public.sales_gmail_threads
  FOR EACH ROW EXECUTE FUNCTION public.set_sales_updated_at();

ALTER TABLE public.sales_gmail_threads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_gmail_threads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_gmail_threads TO authenticated, service_role;

DROP POLICY IF EXISTS sales_gmail_threads_select_sales_admin ON public.sales_gmail_threads;
DROP POLICY IF EXISTS sales_gmail_threads_insert_sales_admin ON public.sales_gmail_threads;
DROP POLICY IF EXISTS sales_gmail_threads_update_sales_admin ON public.sales_gmail_threads;
DROP POLICY IF EXISTS sales_gmail_threads_delete_sales_admin ON public.sales_gmail_threads;

CREATE POLICY sales_gmail_threads_select_sales_admin
  ON public.sales_gmail_threads FOR SELECT TO authenticated
  USING (public.is_sales_admin());

CREATE POLICY sales_gmail_threads_insert_sales_admin
  ON public.sales_gmail_threads FOR INSERT TO authenticated
  WITH CHECK (public.is_sales_admin());

CREATE POLICY sales_gmail_threads_update_sales_admin
  ON public.sales_gmail_threads FOR UPDATE TO authenticated
  USING (public.is_sales_admin())
  WITH CHECK (public.is_sales_admin());

CREATE POLICY sales_gmail_threads_delete_sales_admin
  ON public.sales_gmail_threads FOR DELETE TO authenticated
  USING (public.is_sales_admin());

COMMIT;
