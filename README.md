# SalesAgent — Standalone Multi-Business AI Acquisition Workspace

Independent Next.js (App Router) and Supabase application extracted cleanly from ClientWeb's Phase 2 prototype so multiple ventures, SaaS products, agencies, and consulting services can manage isolated acquisition contexts without touching ClientWeb's production codebase or database.

## Current Scope

Implemented:
- Independent authentication (`/login`, `/auth/callback`, `/auth/error`) with proxy session protection ([src/proxy.ts](src/proxy.ts)).
- Standalone administrator access control combining `SALES_AGENT_ADMIN_EMAILS` with PostgreSQL `public.sales_admins` and `public.is_sales_admin()`.
- Standalone multi-business and campaign database migration ([docs/migrations/001_sales_agent_standalone.sql](docs/migrations/001_sales_agent_standalone.sql)) with composite foreign keys `(campaign_id, business_id)` and `(prospect_id, business_id)`.
- UI routes for `/dashboard`, `/businesses`, `/businesses/[id]`, `/campaigns`, `/campaigns/[id]`, and `/settings`, with a persistent active business + active campaign switcher.
- Prospect discovery through CSV import, manual URL batches, and optional Tavily search.
- Prospect review with approval and rejection, plus business/campaign-scoped discovery jobs.
- Private Vercel deployment configuration for the independent SalesAgent Supabase project.
- Automated external messaging remains disabled.

## Local Setup

1. Use Node.js 22 LTS and install dependencies:
   ```bash
   npm install
   ```
2. Copy environment template without committing secrets:
   ```bash
   cp .env.example .env.local
   ```
3. Use the **independent SalesAgent Supabase project** (separate from ClientWeb) and fill `.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only)
   - `SALES_AGENT_ADMIN_EMAILS` (comma-separated verified admin email addresses)
   - `SALES_AGENT_GROQ_API_KEY` and `SALES_AGENT_GROQ_MODEL`
   - `NEXT_PUBLIC_SITE_URL` (optional locally, required in production)
   - `SALES_AGENT_TAVILY_API_KEY` (optional; enables web search)
4. Apply the standalone database migrations only when provisioning a fresh SalesAgent database. Never reset or rerun them against an existing database.
5. Start locally:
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

## Production deployment

See [docs/PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md) for the production environment variable checklist, Supabase Auth setup, and deployment verification steps.
