-- =============================================================================
-- SalesAgent Phase 6: Native Email Open / Click / Bounce Tracking Events
-- File: docs/migrations/005_email_tracking.sql
-- Target Engine: PostgreSQL 17.x (Optional, Transactional, Additive DDL)
--
-- Note:
--   SalesAgent native email tracking ALREADY works live using the existing
--   `sales_activities` (migration 001) and `sales_gmail_threads` (migration 004)
--   tables. This migration adds an optional dedicated indexed table with strict
--   UNIQUE deduplication for higher-volume tracking workloads.
--
-- Security & Isolation Guarantees:
--   1. Composite foreign keys enforce business + campaign + prospect + draft
--      isolation across all records.
--   2. Unique constraint `(business_id, dedupe_key)` prevents duplicate events.
--   3. RLS enabled: only verified `public.is_sales_admin()` can read/manage;
--      public pixel/click endpoints write via `service_role` only.
--   4. Stores NO raw IP addresses or full User-Agent fingerprints.
--   5. Non-destructive: does NOT alter, drop, or reset existing tables.
--
-- IMPORTANT: Review carefully and execute manually in the independent
-- SalesAgent Supabase SQL Editor if desired. Do NOT execute against ClientWeb.
-- Do NOT re-run migrations 001, 002, or 004.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.sales_email_tracking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.sales_businesses(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  prospect_id uuid NOT NULL,
  draft_id uuid,
  tracking_id text NOT NULL,
  event_type text NOT NULL
    CHECK (event_type IN (
      'opened',
      'opened_proxy',
      'opened_automated',
      'clicked',
      'clicked_scanner',
      'delivered',
      'bounced'
    )),
  client_category text NOT NULL DEFAULT 'standard_client',
  is_automated boolean NOT NULL DEFAULT false,
  is_proxy boolean NOT NULL DEFAULT false,
  target_url text,
  gmail_message_id text,
  gmail_thread_id text,
  provider text,
  dedupe_key text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sales_email_tracking_business_dedupe
    UNIQUE (business_id, dedupe_key),
  CONSTRAINT fk_sales_email_tracking_campaign_business
    FOREIGN KEY (campaign_id, business_id)
    REFERENCES public.sales_campaigns(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_email_tracking_prospect_business
    FOREIGN KEY (prospect_id, business_id)
    REFERENCES public.sales_prospects(id, business_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_sales_email_tracking_draft_business
    FOREIGN KEY (draft_id, business_id)
    REFERENCES public.sales_outreach_drafts(id, business_id)
    ON DELETE SET NULL (draft_id)
);

CREATE INDEX IF NOT EXISTS idx_sales_email_tracking_draft_time
  ON public.sales_email_tracking_events (business_id, draft_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_email_tracking_prospect_time
  ON public.sales_email_tracking_events (business_id, prospect_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_email_tracking_gmail_thread
  ON public.sales_email_tracking_events (business_id, gmail_thread_id)
  WHERE gmail_thread_id IS NOT NULL;

ALTER TABLE public.sales_email_tracking_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_email_tracking_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.sales_email_tracking_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_email_tracking_events TO service_role;

DROP POLICY IF EXISTS sales_email_tracking_select_sales_admin ON public.sales_email_tracking_events;
DROP POLICY IF EXISTS sales_email_tracking_delete_sales_admin ON public.sales_email_tracking_events;

CREATE POLICY sales_email_tracking_select_sales_admin
  ON public.sales_email_tracking_events FOR SELECT TO authenticated
  USING (public.is_sales_admin());

CREATE POLICY sales_email_tracking_delete_sales_admin
  ON public.sales_email_tracking_events FOR DELETE TO authenticated
  USING (public.is_sales_admin());

COMMIT;
