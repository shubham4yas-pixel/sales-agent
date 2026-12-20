import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getPublicSiteOrigin,
  getSalesAgentBraveApiKey,
  getSalesAgentBrowserProviderConfig,
  getSalesAgentCronSecret,
  getSalesAgentGmailConfig,
  getSalesAgentGroqApiKey,
  getSalesAgentGroqFastModel,
  getSalesAgentGroqStrongModel,
  getSalesAgentResendConfig,
  getSalesAgentSerperApiKey,
  getSalesAgentTavilyApiKey,
  getSalesAgentUnsubscribeSecret,
  getSalesAgentWhatsAppConfig,
} from "@/lib/config/env";
import { parseSalesAgentAdminEmails } from "@/lib/auth/admin";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { getGmailProfile, getGmailSendAsSignature } from "@/lib/outreach/gmail/client";
import { getSafeGmailConnectionStatus, getValidGmailAccessToken } from "@/lib/outreach/gmail/store";
import { getSupabaseEnv } from "@/lib/supabase/env";
import type { Database } from "@/types/database";

export type ProviderCheckState =
  | "ok"
  | "missing_key"
  | "invalid_key"
  | "rate_limited"
  | "quota_exceeded"
  | "model_missing"
  | "not_connected"
  | "warning"
  | "error"
  | "skipped";

export interface ProviderCheckResult {
  id: string;
  label: string;
  envVars: string[];
  configured: boolean;
  status: ProviderCheckState;
  latencyMs: number | null;
  detail: string;
}

export interface LiveReadinessReport {
  checkedAt: string;
  overallStatus: "ready" | "degraded" | "blocked";
  checks: ProviderCheckResult[];
  envHints: string[];
}

async function pingGroq(fetchImpl: typeof fetch): Promise<ProviderCheckResult> {
  const apiKey = getSalesAgentGroqApiKey();
  const strongModel = getSalesAgentGroqStrongModel();
  const fastModel = getSalesAgentGroqFastModel();
  const envVars = [
    "SALES_AGENT_GROQ_API_KEY",
    "SALES_AGENT_GROQ_MODEL",
    "SALES_AGENT_GROQ_MODEL_FAST",
  ];

  if (!apiKey) {
    return {
      id: "groq",
      label: "Groq AI (Planning, Research, Personalisation)",
      envVars,
      configured: false,
      status: "missing_key",
      latencyMs: null,
      detail: "SALES_AGENT_GROQ_API_KEY is not set in this runtime. Campaign planning and research fall back to deterministic mode.",
    };
  }

  const startedAt = Date.now();
  try {
    const res = await fetchImpl("https://api.groq.com/openai/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - startedAt;

    if (res.status === 401 || res.status === 403) {
      return {
        id: "groq",
        label: "Groq AI (Planning, Research, Personalisation)",
        envVars,
        configured: true,
        status: "invalid_key",
        latencyMs,
        detail: "Groq rejected SALES_AGENT_GROQ_API_KEY (HTTP 401/403).",
      };
    }
    if (res.status === 429) {
      return {
        id: "groq",
        label: "Groq AI (Planning, Research, Personalisation)",
        envVars,
        configured: true,
        status: "rate_limited",
        latencyMs,
        detail: "Groq rate limit reached (HTTP 429).",
      };
    }
    if (!res.ok) {
      return {
        id: "groq",
        label: "Groq AI (Planning, Research, Personalisation)",
        envVars,
        configured: true,
        status: "error",
        latencyMs,
        detail: `Groq models endpoint returned HTTP ${res.status}.`,
      };
    }

    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const available = new Set((json.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id)));
    const missingModels = [strongModel, fastModel].filter((m, idx, arr) => arr.indexOf(m) === idx && !available.has(m));

    if (missingModels.length > 0) {
      return {
        id: "groq",
        label: "Groq AI (Planning, Research, Personalisation)",
        envVars,
        configured: true,
        status: "model_missing",
        latencyMs,
        detail: `API key works, but configured model(s) unavailable on Groq: ${missingModels.join(", ")}.`,
      };
    }

    return {
      id: "groq",
      label: "Groq AI (Planning, Research, Personalisation)",
      envVars,
      configured: true,
      status: "ok",
      latencyMs,
      detail: `Connected (${latencyMs}ms). Strong: ${strongModel}, Fast: ${fastModel}.`,
    };
  } catch {
    return {
      id: "groq",
      label: "Groq AI (Planning, Research, Personalisation)",
      envVars,
      configured: true,
      status: "error",
      latencyMs: Date.now() - startedAt,
      detail: "Unable to reach api.groq.com (timeout or network error).",
    };
  }
}

async function pingTavily(fetchImpl: typeof fetch): Promise<ProviderCheckResult> {
  const apiKey = getSalesAgentTavilyApiKey();
  const envVars = ["SALES_AGENT_TAVILY_API_KEY"];

  if (!apiKey) {
    return {
      id: "tavily",
      label: "Tavily Live Web Search",
      envVars,
      configured: false,
      status: "missing_key",
      latencyMs: null,
      detail: "SALES_AGENT_TAVILY_API_KEY is not present in this runtime. Verify it is added to Vercel Production (not only Preview/Local) and redeploy.",
    };
  }

  const startedAt = Date.now();
  try {
    const res = await fetchImpl("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(9000),
      body: JSON.stringify({
        query: "official website",
        search_depth: "basic",
        max_results: 1,
        include_answer: false,
        include_raw_content: false,
      }),
    });
    const latencyMs = Date.now() - startedAt;

    if (res.status === 401 || res.status === 403) {
      return {
        id: "tavily",
        label: "Tavily Live Web Search",
        envVars,
        configured: true,
        status: "invalid_key",
        latencyMs,
        detail: `Tavily rejected SALES_AGENT_TAVILY_API_KEY (HTTP ${res.status}). Confirm the key starts with tvly- and has no extra characters.`,
      };
    }
    if (res.status === 429) {
      return {
        id: "tavily",
        label: "Tavily Live Web Search",
        envVars,
        configured: true,
        status: "rate_limited",
        latencyMs,
        detail: "Tavily rate limit reached (HTTP 429).",
      };
    }
    if (res.status === 432 || res.status === 433) {
      return {
        id: "tavily",
        label: "Tavily Live Web Search",
        envVars,
        configured: true,
        status: "quota_exceeded",
        latencyMs,
        detail: `Tavily usage or plan credit limit reached (HTTP ${res.status}).`,
      };
    }
    if (!res.ok) {
      return {
        id: "tavily",
        label: "Tavily Live Web Search",
        envVars,
        configured: true,
        status: "error",
        latencyMs,
        detail: `Tavily search returned HTTP ${res.status}.`,
      };
    }

    const json = (await res.json()) as { results?: unknown[] };
    const count = Array.isArray(json.results) ? json.results.length : 0;
    return {
      id: "tavily",
      label: "Tavily Live Web Search",
      envVars,
      configured: true,
      status: "ok",
      latencyMs,
      detail: `Live search verified (${latencyMs}ms, ${count} sample result returned).`,
    };
  } catch {
    return {
      id: "tavily",
      label: "Tavily Live Web Search",
      envVars,
      configured: true,
      status: "error",
      latencyMs: Date.now() - startedAt,
      detail: "Unable to reach api.tavily.com (timeout or network error).",
    };
  }
}

async function pingSerper(fetchImpl: typeof fetch): Promise<ProviderCheckResult> {
  const apiKey = getSalesAgentSerperApiKey();
  const envVars = ["SALES_AGENT_SERPER_API_KEY"];
  if (!apiKey) {
    return {
      id: "serper",
      label: "Serper Search (Optional Fallback)",
      envVars,
      configured: false,
      status: "skipped",
      latencyMs: null,
      detail: "Not configured (optional fallback if Tavily is unavailable).",
    };
  }

  const startedAt = Date.now();
  try {
    const res = await fetchImpl("https://google.serper.dev/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": apiKey },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ q: "example", num: 1 }),
    });
    const latencyMs = Date.now() - startedAt;
    if (res.status === 401 || res.status === 403) {
      return {
        id: "serper",
        label: "Serper Search (Optional Fallback)",
        envVars,
        configured: true,
        status: "invalid_key",
        latencyMs,
        detail: `Serper rejected SALES_AGENT_SERPER_API_KEY (HTTP ${res.status}).`,
      };
    }
    if (res.status === 429) {
      return {
        id: "serper",
        label: "Serper Search (Optional Fallback)",
        envVars,
        configured: true,
        status: "rate_limited",
        latencyMs,
        detail: "Serper rate limit reached (HTTP 429).",
      };
    }
    if (!res.ok) {
      return {
        id: "serper",
        label: "Serper Search (Optional Fallback)",
        envVars,
        configured: true,
        status: "error",
        latencyMs,
        detail: `Serper returned HTTP ${res.status}.`,
      };
    }
    return {
      id: "serper",
      label: "Serper Search (Optional Fallback)",
      envVars,
      configured: true,
      status: "ok",
      latencyMs,
      detail: `Live fallback search verified (${latencyMs}ms).`,
    };
  } catch {
    return {
      id: "serper",
      label: "Serper Search (Optional Fallback)",
      envVars,
      configured: true,
      status: "error",
      latencyMs: Date.now() - startedAt,
      detail: "Unable to reach google.serper.dev.",
    };
  }
}

async function pingBrave(fetchImpl: typeof fetch): Promise<ProviderCheckResult> {
  const apiKey = getSalesAgentBraveApiKey();
  const envVars = ["SALES_AGENT_BRAVE_API_KEY"];
  if (!apiKey) {
    return {
      id: "brave",
      label: "Brave Search (Optional Fallback)",
      envVars,
      configured: false,
      status: "skipped",
      latencyMs: null,
      detail: "Not configured (optional fallback if Tavily is unavailable).",
    };
  }

  const startedAt = Date.now();
  try {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", "example");
    url.searchParams.set("count", "1");
    const res = await fetchImpl(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - startedAt;
    if (res.status === 401 || res.status === 403) {
      return {
        id: "brave",
        label: "Brave Search (Optional Fallback)",
        envVars,
        configured: true,
        status: "invalid_key",
        latencyMs,
        detail: `Brave rejected SALES_AGENT_BRAVE_API_KEY (HTTP ${res.status}).`,
      };
    }
    if (res.status === 429) {
      return {
        id: "brave",
        label: "Brave Search (Optional Fallback)",
        envVars,
        configured: true,
        status: "rate_limited",
        latencyMs,
        detail: "Brave rate limit reached (HTTP 429).",
      };
    }
    if (!res.ok) {
      return {
        id: "brave",
        label: "Brave Search (Optional Fallback)",
        envVars,
        configured: true,
        status: "error",
        latencyMs,
        detail: `Brave returned HTTP ${res.status}.`,
      };
    }
    return {
      id: "brave",
      label: "Brave Search (Optional Fallback)",
      envVars,
      configured: true,
      status: "ok",
      latencyMs,
      detail: `Live fallback search verified (${latencyMs}ms).`,
    };
  } catch {
    return {
      id: "brave",
      label: "Brave Search (Optional Fallback)",
      envVars,
      configured: true,
      status: "error",
      latencyMs: Date.now() - startedAt,
      detail: "Unable to reach api.search.brave.com.",
    };
  }
}

async function checkGmailReadiness(
  businessId: string | null,
  adminSupabase: SupabaseClient<Database> | null,
  fetchImpl: typeof fetch,
): Promise<ProviderCheckResult> {
  const cfg = getSalesAgentGmailConfig();
  const envVars = [
    "SALES_AGENT_GOOGLE_CLIENT_ID",
    "SALES_AGENT_GOOGLE_CLIENT_SECRET",
    "SALES_AGENT_TOKEN_ENCRYPTION_KEY",
    "SALES_AGENT_GMAIL_ALLOWED_EMAIL",
  ];

  if (!cfg.configured) {
    return {
      id: "gmail",
      label: "Gmail OAuth 2.0 (Send, Signature, Reply Sync)",
      envVars,
      configured: false,
      status: "missing_key",
      latencyMs: null,
      detail: `Missing or invalid Gmail OAuth config (${!cfg.oauthConfigured ? "client ID/secret/redirect" : "32+ char token encryption key"}).`,
    };
  }

  if (!businessId) {
    return {
      id: "gmail",
      label: "Gmail OAuth 2.0 (Send, Signature, Reply Sync)",
      envVars,
      configured: true,
      status: "not_connected",
      latencyMs: null,
      detail: "Select a business profile to verify connected Gmail account.",
    };
  }

  const startedAt = Date.now();
  const status = await getSafeGmailConnectionStatus(businessId, adminSupabase ?? undefined);
  if (!status.connected) {
    return {
      id: "gmail",
      label: "Gmail OAuth 2.0 (Send, Signature, Reply Sync)",
      envVars,
      configured: true,
      status: "not_connected",
      latencyMs: Date.now() - startedAt,
      detail: "OAuth env configured, but no Gmail account is currently connected.",
    };
  }

  const tokenRes = await getValidGmailAccessToken(businessId, {
    adminClientOverride: adminSupabase ?? undefined,
    fetchImpl,
  });
  if (!tokenRes.ok) {
    return {
      id: "gmail",
      label: "Gmail OAuth 2.0 (Send, Signature, Reply Sync)",
      envVars,
      configured: true,
      status: tokenRes.code === "revoked" ? "invalid_key" : "error",
      latencyMs: Date.now() - startedAt,
      detail: tokenRes.message,
    };
  }

  const [profile, sig] = await Promise.all([
    getGmailProfile(tokenRes.accessToken, fetchImpl),
    getGmailSendAsSignature(tokenRes.accessToken, tokenRes.gmailAddress, fetchImpl),
  ]);
  const latencyMs = Date.now() - startedAt;

  if (!profile.ok) {
    return {
      id: "gmail",
      label: "Gmail OAuth 2.0 (Send, Signature, Reply Sync)",
      envVars,
      configured: true,
      status: "error",
      latencyMs,
      detail: `Connected (${tokenRes.gmailAddress}) but profile check failed: ${profile.message}`,
    };
  }

  const sigNote = sig.ok
    ? sig.signature.htmlSignature || sig.signature.plainTextSignature
      ? "Signature readable."
      : "No signature set in Gmail."
    : `Signature unavailable (${sig.message}).`;

  return {
    id: "gmail",
    label: "Gmail OAuth 2.0 (Send, Signature, Reply Sync)",
    envVars,
    configured: true,
    status: "ok",
    latencyMs,
    detail: `Live (${profile.emailAddress}, historyId ${profile.historyId ?? "none"}). ${sigNote}`,
  };
}

/**
 * Runs live, read-only connectivity verification across every configured SalesAgent provider.
 * NEVER sends emails, NEVER modifies prospects/campaigns, and NEVER exposes credential values.
 */
export async function runLiveProviderReadinessAudit(input: {
  supabase: SupabaseClient<Database>;
  adminSupabase?: SupabaseClient<Database> | null;
  businessId: string | null;
  checkSearchApis?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<LiveReadinessReport> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const checkedAt = new Date().toISOString();
  const checks: ProviderCheckResult[] = [];
  const envHints: string[] = [];

  // 1. Supabase + Schema
  const supabaseEnv = getSupabaseEnv();
  const hasServiceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "").length > 0;
  const dbStart = Date.now();
  const [bizRes, caps] = await Promise.all([
    input.supabase.from("sales_businesses").select("id", { count: "exact", head: true }),
    detectExecutionSchemaCapabilities(input.supabase, {
      bypassCache: true,
      adminSupabase: input.adminSupabase,
    }),
  ]);
  const dbLatency = Date.now() - dbStart;
  checks.push({
    id: "supabase",
    label: "Supabase Database & Migrations",
    envVars: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"],
    configured: supabaseEnv.isConfigured && hasServiceRole,
    status: bizRes.error ? "error" : caps.migration003Applied ? "ok" : "warning",
    latencyMs: dbLatency,
    detail: bizRes.error
      ? "Database query failed."
      : `001/002: ok · 003: ${caps.migration003Applied ? "applied" : "pending (optional)"} · 004 (Gmail): ${caps.migration004Applied ? "applied" : "pending"}.`,
  });
  if (!caps.migration003Applied) {
    envHints.push("Migration 003 (docs/migrations/003_autonomous_execution_platform.sql) is not applied yet; core execution runs in 001/002 compatibility mode.");
  }

  // 2. Groq AI + Search Providers + Gmail (parallel)
  const checkSearch = input.checkSearchApis !== false;
  const [groq, tavily, serper, brave, gmail] = await Promise.all([
    pingGroq(fetchImpl),
    checkSearch
      ? pingTavily(fetchImpl)
      : Promise.resolve<ProviderCheckResult>({
          id: "tavily",
          label: "Tavily Live Web Search",
          envVars: ["SALES_AGENT_TAVILY_API_KEY"],
          configured: getSalesAgentTavilyApiKey() !== null,
          status: getSalesAgentTavilyApiKey() ? "skipped" : "missing_key",
          latencyMs: null,
          detail: getSalesAgentTavilyApiKey() ? "Key present (ping skipped)." : "SALES_AGENT_TAVILY_API_KEY is not set.",
        }),
    checkSearch
      ? pingSerper(fetchImpl)
      : Promise.resolve<ProviderCheckResult>({
          id: "serper",
          label: "Serper Search (Optional Fallback)",
          envVars: ["SALES_AGENT_SERPER_API_KEY"],
          configured: getSalesAgentSerperApiKey() !== null,
          status: "skipped",
          latencyMs: null,
          detail: "Ping skipped.",
        }),
    checkSearch
      ? pingBrave(fetchImpl)
      : Promise.resolve<ProviderCheckResult>({
          id: "brave",
          label: "Brave Search (Optional Fallback)",
          envVars: ["SALES_AGENT_BRAVE_API_KEY"],
          configured: getSalesAgentBraveApiKey() !== null,
          status: "skipped",
          latencyMs: null,
          detail: "Ping skipped.",
        }),
    checkGmailReadiness(input.businessId, input.adminSupabase ?? null, fetchImpl),
  ]);

  checks.push(groq, tavily, serper, brave, gmail);

  // 3. Optional Resend, Browser, WhatsApp, and Security Secrets
  const resend = getSalesAgentResendConfig();
  checks.push({
    id: "resend",
    label: "Resend Email Provider (Optional)",
    envVars: ["SALES_AGENT_RESEND_API_KEY", "SALES_AGENT_EMAIL_FROM", "SALES_AGENT_RESEND_WEBHOOK_SECRET"],
    configured: resend.configured,
    status: resend.configured ? "ok" : "skipped",
    latencyMs: null,
    detail: resend.configured
      ? `Configured (webhook secret: ${resend.webhookSecret ? "set" : "missing"}).`
      : "Not configured (optional; Gmail OAuth is active alternative).",
  });

  const browser = getSalesAgentBrowserProviderConfig();
  checks.push({
    id: "browser",
    label: "Remote Headless Browser (Optional)",
    envVars: ["SALES_AGENT_BROWSER_PROVIDER_URL", "SALES_AGENT_BROWSER_API_KEY"],
    configured: browser.configured,
    status: browser.configured ? "ok" : "skipped",
    latencyMs: null,
    detail: browser.configured
      ? "Configured as fallback for JS-rendered public pages."
      : "Not configured; SSRF-safe multi-page HTTP fetcher is active.",
  });

  const allowlist = parseSalesAgentAdminEmails();
  const unsubSecret = getSalesAgentUnsubscribeSecret();
  const cronSecret = getSalesAgentCronSecret();
  const siteOrigin = getPublicSiteOrigin();
  const wa = getSalesAgentWhatsAppConfig();

  checks.push({
    id: "security",
    label: "Auth, Unsubscribe & Cron Secrets",
    envVars: ["SALES_AGENT_ADMIN_EMAILS", "NEXT_PUBLIC_SITE_URL", "SALES_AGENT_UNSUBSCRIBE_SECRET", "CRON_SECRET"],
    configured: allowlist.configured && Boolean(siteOrigin),
    status:
      !allowlist.configured || !siteOrigin
        ? "error"
        : unsubSecret && unsubSecret.length >= 16 && cronSecret && cronSecret.length >= 16
          ? "ok"
          : "warning",
    latencyMs: null,
    detail: `Admin allowlist: ${allowlist.configured ? allowlist.allowedEmails.size : "MISSING"} · Site URL: ${siteOrigin ? "set" : "MISSING"} · Unsubscribe HMAC: ${unsubSecret && unsubSecret.length >= 16 ? "set" : "missing/short"} · Cron secret: ${cronSecret && cronSecret.length >= 16 ? "set" : "missing/short"}.`,
  });

  checks.push({
    id: "whatsapp",
    label: "WhatsApp Cloud API (Opt-in Template Only)",
    envVars: ["SALES_AGENT_WHATSAPP_TOKEN", "SALES_AGENT_WHATSAPP_PHONE_ID"],
    configured: wa.configured,
    status: wa.configured ? "ok" : "skipped",
    latencyMs: null,
    detail: wa.configured
      ? "Configured (cold outreach blocked by policy)."
      : "Not configured (cold outreach disabled by policy).",
  });

  // Compute overall operational readiness
  const anySearchOk = [tavily, serper, brave].some((c) => c.status === "ok");
  const anySearchConfigured = [tavily, serper, brave].some((c) => c.configured);

  if (!anySearchConfigured) {
    envHints.push("No live web search API key is present in this runtime. In Vercel → Settings → Environment Variables, verify SALES_AGENT_TAVILY_API_KEY is enabled for Production, then trigger a fresh Redeploy.");
  } else if (checkSearch && !anySearchOk) {
    envHints.push("A search API key is present, but live verification failed. Inspect the exact HTTP/quota status above.");
  }
  if (groq.status !== "ok") {
    envHints.push("Groq AI is not verified live. Verify SALES_AGENT_GROQ_API_KEY in Vercel Production and redeploy.");
  }
  if (!unsubSecret || unsubSecret.length < 16) {
    envHints.push("Set SALES_AGENT_UNSUBSCRIBE_SECRET (32+ chars) so outgoing emails include RFC 8058 one-click unsubscribe links.");
  }
  if (!cronSecret || cronSecret.length < 16) {
    envHints.push("Set CRON_SECRET (16+ chars) if you want scheduled background execution and automatic Gmail reply sync via /api/cron/tick.");
  }

  let overallStatus: LiveReadinessReport["overallStatus"] = "ready";
  if (bizRes.error || !allowlist.configured || !anySearchOk && checkSearch) {
    overallStatus = "blocked";
  } else if (groq.status !== "ok" || gmail.status !== "ok" && !resend.configured || !unsubSecret || !caps.migration003Applied) {
    overallStatus = "degraded";
  }

  return { checkedAt, overallStatus, checks, envHints };
}
