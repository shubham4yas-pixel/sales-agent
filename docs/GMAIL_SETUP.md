# Gmail OAuth 2.0 Setup Guide for SalesAgent

This guide connects **`info.clientweb@gmail.com`** (or any configured Gmail address) to SalesAgent using Google's official **Gmail API v1** and **OAuth 2.0**. No SMTP passwords, app passwords, or third-party email relays are used.

Resend remains available as an optional second sending provider.

---

## 1. Apply Migration 004 in Supabase (SalesAgent Project ONLY)

> Do **not** run this against ClientWeb's database. Do **not** re-run migrations `001` or `002`.

1. Open the independent **SalesAgent** Supabase project → **SQL Editor**.
2. Paste the contents of [`docs/migrations/004_gmail_integration.sql`](migrations/004_gmail_integration.sql) and run it.
   - `public.sales_gmail_connections`: `service_role` **only** (stores AES-256-GCM encrypted OAuth tokens).
   - `public.sales_gmail_threads`: RLS-protected via `public.is_sales_admin()` (stores non-secret Gmail message IDs, thread IDs, and idempotency keys).

---

## 2. Create a Google Cloud Project & Enable Gmail API

1. Sign in to [Google Cloud Console](https://console.cloud.google.com/) (you can use `info.clientweb@gmail.com`).
2. Create a new project, e.g. **`SalesAgent-Gmail`**.
3. Go to **APIs & Services → Library**.
4. Search for **Gmail API** and click **Enable**.

---

## 3. Configure the OAuth Consent Screen

1. Go to **Google Auth Platform → Branding / OAuth consent screen** (or **APIs & Services → OAuth consent screen**).
2. Choose **External** (required for personal `@gmail.com` accounts like `info.clientweb@gmail.com`).
3. Fill in:
   - App name: `SalesAgent`
   - User support email: `info.clientweb@gmail.com`
   - Developer contact email: `info.clientweb@gmail.com`
4. **Scopes** — add **only** these two minimum scopes:
   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/gmail.readonly`
5. **Publishing status / Test users**:
   - While in **Testing** mode, add **`info.clientweb@gmail.com`** under **Audience → Test users**.
   - **Important Google limitation:** In Testing mode, Google expires refresh tokens after **7 days**, requiring you to click **Reconnect Gmail** weekly.
   - For long-lived refresh tokens: switch publishing status to **In production**. For personal/single-owner internal use, Google shows an "unverified app" warning on consent where you click *Advanced → Go to SalesAgent* once. To remove that warning publicly or support external users, Google requires formal OAuth verification and a CASA security assessment for the restricted `gmail.readonly` scope.

---

## 4. Create OAuth 2.0 Client Credentials

1. Go to **APIs & Services → Credentials → + Create Credentials → OAuth client ID**.
2. Application type: **Web application**.
3. Name: `SalesAgent Production`.
4. Under **Authorized redirect URIs**, add the **exact** callback URL(s):
   - Production:
     ```
     https://sales-agent-ochre-omega.vercel.app/api/integrations/gmail/callback
     ```
   - Local development (optional):
     ```
     http://localhost:3000/api/integrations/gmail/callback
     ```
5. Click **Create** and copy the **Client ID** and **Client Secret** securely (never commit them to Git).

---

## 5. Generate Token Encryption Key & Add Vercel Environment Variables

Generate a 32-byte AES-256-GCM encryption key locally:

```bash
openssl rand -hex 32
```

In the **SalesAgent** Vercel project → **Settings → Environment Variables** (Production), add:

| Variable | Value |
| --- | --- |
| `SALES_AGENT_GOOGLE_CLIENT_ID` | Client ID from Google Cloud Console |
| `SALES_AGENT_GOOGLE_CLIENT_SECRET` | Client Secret from Google Cloud Console |
| `SALES_AGENT_GMAIL_REDIRECT_URI` | `https://sales-agent-ochre-omega.vercel.app/api/integrations/gmail/callback` |
| `SALES_AGENT_GMAIL_ALLOWED_EMAIL` | `info.clientweb@gmail.com` |
| `SALES_AGENT_TOKEN_ENCRYPTION_KEY` | Output of `openssl rand -hex 32` (64 hex chars) |
| `SALES_AGENT_UNSUBSCRIBE_SECRET` | Separate output of `openssl rand -hex 32` (recommended for RFC 8058 one-click unsubscribe headers) |

Trigger a **Redeploy** in Vercel after saving the variables.

---

## 6. Connect `info.clientweb@gmail.com` Once

1. Sign in to `https://sales-agent-ochre-omega.vercel.app/settings`.
2. In the **Gmail API Connection (OAuth 2.0)** card, confirm all three indicators show green:
   - `Google OAuth env`: **Ready**
   - `Token Encryption`: **AES-256-GCM**
   - `Migration 004`: **Applied**
3. Click **Connect Gmail Account**.
4. Select **`info.clientweb@gmail.com`**, review the two requested scopes (`gmail.send` and `gmail.readonly`), and click **Allow**.
5. SalesAgent verifies the account matches `info.clientweb@gmail.com`, encrypts both access and refresh tokens using AES-256-GCM, stores them in `public.sales_gmail_connections` (`service_role` only), and snapshots the baseline Gmail `historyId`.

---

## 7. Daily Workflow

- **Send approved emails**: Open **Approval & Outreach** (`/outreach`), approve individual messages, choose **Gmail OAuth (`info.clientweb@gmail.com`)** (or Resend), and click **Send via Gmail**. Follow-ups automatically thread onto the prospect's prior Gmail conversation (`threadId` + `In-Reply-To`/`References`).
- **Track replies**: Click **Sync Gmail Replies** in `/settings`, `/outreach`, or `/followups` (or schedule `GET /api/cron/tick` with `Authorization: Bearer <CRON_SECRET>`). SalesAgent uses the incremental **Gmail History API** (falling back only to tracked outbound threads if `historyId` expires — never scanning the whole inbox).
- **Automatic compliance**: Detected unsubscribe/opt-out and negative replies immediately suppress future outreach and cancel pending follow-ups.
- **Disconnect / Reconnect**: Available anytime from `/settings`. Disconnect revokes the token with Google and wipes stored ciphertext.

---

## 8. Security Notes

- Access tokens, refresh tokens, and client secrets are **never** sent to the browser or written to logs.
- OAuth `state` is HMAC-SHA256 signed and verified against an `HttpOnly`, `SameSite=Lax`, `Secure` cookie bound to the active SalesAgent admin user ID and business ID.
- Changing `SALES_AGENT_TOKEN_ENCRYPTION_KEY` invalidates stored ciphertext; click **Reconnect Gmail** afterward.
- Sending limits: Standard personal `@gmail.com` accounts are typically capped by Google at ~500 messages per rolling 24 hours. Keep outreach targeted, personalised, and approved.
