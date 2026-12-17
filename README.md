# SalesAgent — Standalone Multi-Business AI Acquisition Workspace

Independent Next.js (App Router) and Supabase application extracted cleanly from ClientWeb's Phase 2 prototype so multiple ventures, SaaS products, agencies, and consulting services can manage isolated acquisition contexts without touching ClientWeb's production codebase or database.

## Current Scope (Standalone Foundation)

Implemented:
- Independent authentication (`/login`, `/auth/callback`, `/auth/error`) with proxy session protection ([src/proxy.ts](src/proxy.ts)).
- Standalone administrator access control combining `SALES_AGENT_ADMIN_EMAILS` with PostgreSQL `public.sales_admins` and `public.is_sales_admin()`.
- Standalone multi-business and campaign database migration ([docs/migrations/001_sales_agent_standalone.sql](docs/migrations/001_sales_agent_standalone.sql)) with composite foreign keys `(campaign_id, business_id)` and `(prospect_id, business_id)`.
- UI routes for `/dashboard`, `/businesses`, `/businesses/[id]`, `/campaigns`, `/campaigns/[id]`, and `/settings`, with a persistent active business + active campaign switcher.
- Isolated environment structure prepared for independent Vercel deployment (`SALES_AGENT_GROQ_API_KEY`, dedicated Supabase project).

Scheduled for future phases (not implemented in foundation):
- Prospect discovery workflows (manual, CSV, and URL batch ingestion; extensible for future search APIs).
- Public website research dossiers, AI scoring, outreach draft generation, full CRM pipeline views, follow-up manager, and analytics dashboard.

## Local Setup

1. Install dependencies (Node.js 22+ recommended for `@supabase/supabase-js`):
   ```bash
   npm install
   ```
2. Copy environment template without committing secrets:
   ```bash
   cp .env.example .env.local
   ```
3. Create a **new, dedicated Supabase project** (separate from ClientWeb) and fill `.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (optional, server-only)
   - `SALES_AGENT_ADMIN_EMAILS` (comma-separated verified admin email addresses)
   - `SALES_AGENT_GROQ_API_KEY` (dedicated Groq key for upcoming AI phases)
   - `SALES_AGENT_GROQ_MODEL` (defaults to `openai/gpt-oss-120b`)
4. Review and manually execute [docs/migrations/001_sales_agent_standalone.sql](docs/migrations/001_sales_agent_standalone.sql) in your SalesAgent Supabase SQL Editor.
5. Create an admin user in your new Supabase Auth dashboard (with email confirmed) and register them in `public.sales_admins`:
   ```sql
   INSERT INTO public.sales_admins (user_id, email, display_name, role)
   VALUES ('<AUTH_USER_UUID>', '<ADMIN_EMAIL>', 'Founder', 'owner')
   ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, is_active = true;
   ```
6. Start locally:
   ```bash
   npm run dev
   ```

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Known Limitations (Foundation Release)

- Prospect discovery, website research, AI lead scoring, outreach generation, CRM pipeline actions, follow-up management, and analytics views are deferred to later phases.
- External search APIs (Brave, Serper, etc.) are intentionally omitted until explicitly approved.
- Automated external message sending (email/WhatsApp/DM dispatch) is permanently disabled by architecture.
