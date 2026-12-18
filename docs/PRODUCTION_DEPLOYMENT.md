# SalesAgent production deployment

This application is a separate, private Vercel project backed only by the
independent SalesAgent Supabase project. Do not connect it to ClientWeb's
hosting, repository, or database. The repository is private and the Vercel
project should remain private/internal.

## Runtime and build

- Use Node.js 22 LTS (`.nvmrc` and `package.json` pin the major version).
- Vercel framework preset: Next.js; root directory: this `sales-agent` folder.
- Build command: `npm run build`; install command: `npm ci`.
- No `vercel.json` is required for the current Next.js app.
- Keep automated external messaging disabled. The app supports manual outreach
  preparation only.

## Vercel production environment variables

Set these in the new SalesAgent Vercel project for the Production environment.
Use the independent SalesAgent Supabase project values. Keep secrets in the
Vercel environment variable UI or CLI; never commit them, place them in a
`NEXT_PUBLIC_` variable, or include their values in logs or chat.

| Variable | Required | Value/source |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Project URL from the independent SalesAgent Supabase project |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Publishable key from that same Supabase project |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes for admin bootstrap/operations | Server-only service role key from that project; never expose to client code |
| `SALES_AGENT_ADMIN_EMAILS` | Yes | Comma-separated email allowlist; initially the existing authorized admin email only |
| `SALES_AGENT_GROQ_API_KEY` | Yes for AI-assisted prospect normalization | Dedicated Groq API key |
| `SALES_AGENT_GROQ_MODEL` | Yes | Model ID, for example `openai/gpt-oss-120b` |
| `NEXT_PUBLIC_SITE_URL` | Yes | Final HTTPS production origin, with no trailing slash |
| `SALES_AGENT_TAVILY_API_KEY` | Optional | Dedicated Tavily key to enable web search; omit to leave CSV and URL batch discovery available |

The older `NEXT_PUBLIC_SUPABASE_ANON_KEY` name remains supported as a fallback,
but new deployments should use `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.

## Supabase Auth and database

In the independent SalesAgent Supabase project:

1. Disable new user signups in Auth settings. Keep the existing authorized user.
2. Set the Site URL to the final HTTPS production origin.
3. Add the exact callback URL `https://<production-host>/auth/callback` to the
   allowed redirect URLs. Add the Vercel preview callback only if preview
   deployments are intentionally enabled.
4. Confirm the existing account has a verified email, is listed in
   `SALES_AGENT_ADMIN_EMAILS`, and has an active row in `public.sales_admins`.
5. Confirm the standalone migrations have already been applied to this project.
   Do not reset the database or rerun migrations during deployment.

The application checks the authenticated user against the email allowlist and
`public.is_sales_admin()`. Database tables have RLS enabled and are restricted
to active SalesAgent admins; discovery records also enforce business/campaign
relationships. Adding future team accounts will require a deliberate policy
design; no invitations, additional roles, or team management are implemented.

## Pre-deployment and production verification

- Confirm the Git remote points to a private SalesAgent-only repository. Do not
  attach ClientWeb's repository or an existing Vercel project.
- Create a new Vercel project connected to that private repository, select the
  `sales-agent` root, set Node.js 22, and add the production variables above.
- Deploy once and record the assigned HTTPS origin in `NEXT_PUBLIC_SITE_URL`
  and Supabase Auth settings, then redeploy if the origin changed.
- Verify login, logout, unauthenticated redirects, and rejection of any signed-in
  account that is not the authorized admin.
- Verify dashboard, business/campaign selection, Discover Prospects, Prospect
  Review, CSV import, manual URL discovery, and approve/reject actions.
- Verify `/api/health` reports Supabase reachable, and inspect Vercel runtime
  logs for errors without copying secret values.
- Verify records created in one business/campaign do not appear in another.
- Keep the deployment restricted to the authorized account and do not enable
  automated external messaging.

## Current local prerequisites

The checkout currently has no Git remote and no Vercel project linkage. A
private GitHub repository and Vercel authorization are required before a
production deployment can be created. Keep `.env.local` local; configure the
production values directly in the new Vercel project's settings.
