import { parseSalesAgentAdminEmails } from "@/lib/auth/admin";
import { getSupabaseEnv } from "@/lib/supabase/env";
import {
  DEFAULT_SALES_GROQ_MODEL,
  DEFAULT_SALES_GROQ_MODEL_FAST,
  SALES_AGENT_AUTO_SEND_ENABLED,
  SUPPORTED_DISCOVERY_MODES,
} from "./rubric";

export interface SalesAgentRuntimeSummary {
  supabaseConfigured: boolean;
  serviceRoleConfigured: boolean;
  aiConfigured: boolean;
  aiModel: string;
  aiModelFast: string;
  aiModelStrong: string;
  adminAllowlistConfigured: boolean;
  adminAllowlistCount: number;
  externalSearchConfigured: boolean;
  configuredSearchProviders: string[];
  tavilyConfigured: boolean;
  serperConfigured: boolean;
  braveConfigured: boolean;
  browserProviderConfigured: boolean;
  emailProviderConfigured: boolean;
  resendConfigured: boolean;
  gmailConfigured: boolean;
  anyEmailProviderConfigured: boolean;
  emailProviderName: "gmail" | "resend" | "none";
  emailFromConfigured: boolean;
  resendWebhookConfigured: boolean;
  gmailOAuthConfigured: boolean;
  gmailEncryptionConfigured: boolean;
  gmailAllowedEmail: string | null;
  whatsappConfigured: boolean;
  unsubscribeSecretConfigured: boolean;
  cronSecretConfigured: boolean;
  linkedinMode: "compliant_manual_assisted";
  supportedDiscoveryModes: string[];
  autoSendEnabled: false;
}

function assertServerOnly(fnName: string): void {
  if (typeof window !== "undefined") {
    throw new Error(`${fnName} must only execute on the server.`);
  }
}

function readOptionalEnv(rawValue: string | undefined): string | null {
  if (typeof rawValue !== "string") return null;
  let trimmed = rawValue.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed.length > 0 ? trimmed : null;
}

export function getSalesAgentGroqApiKey(
  rawKey: string | undefined = process.env.SALES_AGENT_GROQ_API_KEY,
): string | null {
  assertServerOnly("getSalesAgentGroqApiKey");
  return readOptionalEnv(rawKey);
}

export function getSalesAgentGroqModel(
  rawModel: string | undefined = process.env.SALES_AGENT_GROQ_MODEL,
): string {
  assertServerOnly("getSalesAgentGroqModel");
  return readOptionalEnv(rawModel) ?? DEFAULT_SALES_GROQ_MODEL;
}

export function getSalesAgentGroqFastModel(
  rawModel: string | undefined = process.env.SALES_AGENT_GROQ_MODEL_FAST,
): string {
  assertServerOnly("getSalesAgentGroqFastModel");
  return readOptionalEnv(rawModel) ?? DEFAULT_SALES_GROQ_MODEL_FAST;
}

export function getSalesAgentGroqStrongModel(
  rawModel: string | undefined = process.env.SALES_AGENT_GROQ_MODEL_STRONG,
): string {
  assertServerOnly("getSalesAgentGroqStrongModel");
  return readOptionalEnv(rawModel) ?? getSalesAgentGroqModel();
}

export function getSalesAgentTavilyApiKey(
  rawKey: string | undefined = process.env.SALES_AGENT_TAVILY_API_KEY,
): string | null {
  assertServerOnly("getSalesAgentTavilyApiKey");
  return readOptionalEnv(rawKey);
}

export function getSalesAgentSerperApiKey(
  rawKey: string | undefined = process.env.SALES_AGENT_SERPER_API_KEY,
): string | null {
  assertServerOnly("getSalesAgentSerperApiKey");
  return readOptionalEnv(rawKey);
}

export function getSalesAgentBraveApiKey(
  rawKey: string | undefined = process.env.SALES_AGENT_BRAVE_API_KEY,
): string | null {
  assertServerOnly("getSalesAgentBraveApiKey");
  return readOptionalEnv(rawKey);
}

export function getSalesAgentBrowserProviderConfig(): {
  url: string | null;
  apiKey: string | null;
  configured: boolean;
} {
  assertServerOnly("getSalesAgentBrowserProviderConfig");
  const url = readOptionalEnv(process.env.SALES_AGENT_BROWSER_PROVIDER_URL);
  const apiKey = readOptionalEnv(process.env.SALES_AGENT_BROWSER_API_KEY);
  return { url, apiKey, configured: Boolean(url && apiKey) };
}

export function getSalesAgentResendConfig(): {
  apiKey: string | null;
  from: string | null;
  replyTo: string | null;
  webhookSecret: string | null;
  configured: boolean;
} {
  assertServerOnly("getSalesAgentResendConfig");
  const apiKey = readOptionalEnv(process.env.SALES_AGENT_RESEND_API_KEY);
  const from = readOptionalEnv(process.env.SALES_AGENT_EMAIL_FROM);
  const replyTo = readOptionalEnv(process.env.SALES_AGENT_EMAIL_REPLY_TO);
  const webhookSecret = readOptionalEnv(process.env.SALES_AGENT_RESEND_WEBHOOK_SECRET);
  return {
    apiKey,
    from,
    replyTo,
    webhookSecret,
    configured: Boolean(apiKey && from),
  };
}

export function getSalesAgentGmailConfig(): {
  clientId: string | null;
  clientSecret: string | null;
  redirectUri: string | null;
  allowedEmail: string | null;
  encryptionKey: string | null;
  oauthConfigured: boolean;
  encryptionConfigured: boolean;
  configured: boolean;
} {
  assertServerOnly("getSalesAgentGmailConfig");
  const clientId = readOptionalEnv(process.env.SALES_AGENT_GOOGLE_CLIENT_ID);
  const clientSecret = readOptionalEnv(process.env.SALES_AGENT_GOOGLE_CLIENT_SECRET);
  const siteOrigin = getPublicSiteOrigin();
  const redirectUri =
    readOptionalEnv(process.env.SALES_AGENT_GMAIL_REDIRECT_URI) ??
    (siteOrigin ? `${siteOrigin}/api/integrations/gmail/callback` : null);
  const allowedEmail =
    readOptionalEnv(process.env.SALES_AGENT_GMAIL_ALLOWED_EMAIL)?.toLowerCase() ?? null;
  const encryptionKey = readOptionalEnv(process.env.SALES_AGENT_TOKEN_ENCRYPTION_KEY);
  const oauthConfigured = Boolean(clientId && clientSecret && redirectUri);
  const encryptionConfigured = Boolean(encryptionKey && encryptionKey.length >= 32);
  return {
    clientId,
    clientSecret,
    redirectUri,
    allowedEmail,
    encryptionKey,
    oauthConfigured,
    encryptionConfigured,
    configured: oauthConfigured && encryptionConfigured,
  };
}

export function getSalesAgentWhatsAppConfig(): {
  token: string | null;
  phoneId: string | null;
  configured: boolean;
} {
  assertServerOnly("getSalesAgentWhatsAppConfig");
  const token = readOptionalEnv(process.env.SALES_AGENT_WHATSAPP_TOKEN);
  const phoneId = readOptionalEnv(process.env.SALES_AGENT_WHATSAPP_PHONE_ID);
  return { token, phoneId, configured: Boolean(token && phoneId) };
}

export function getSalesAgentUnsubscribeSecret(): string | null {
  assertServerOnly("getSalesAgentUnsubscribeSecret");
  return readOptionalEnv(process.env.SALES_AGENT_UNSUBSCRIBE_SECRET);
}

export function getSalesAgentTrackingSecret(): string | null {
  assertServerOnly("getSalesAgentTrackingSecret");
  return readOptionalEnv(process.env.SALES_AGENT_TRACKING_SECRET);
}

export function getSalesAgentCronSecret(): string | null {
  assertServerOnly("getSalesAgentCronSecret");
  return readOptionalEnv(process.env.CRON_SECRET);
}

export function getPublicSiteOrigin(): string | null {
  return readOptionalEnv(process.env.NEXT_PUBLIC_SITE_URL)?.replace(/\/+$/, "") ?? null;
}

/**
 * Returns non-secret operational configuration diagnostics for `/settings` and `/dashboard`.
 * Never reveals raw API keys, credentials, or administrator email addresses.
 */
export function getSalesAgentRuntimeSummary(): SalesAgentRuntimeSummary {
  assertServerOnly("getSalesAgentRuntimeSummary");
  const supabaseEnv = getSupabaseEnv();
  const allowlist = parseSalesAgentAdminEmails();
  const tavilyConfigured = getSalesAgentTavilyApiKey() !== null;
  const serperConfigured = getSalesAgentSerperApiKey() !== null;
  const braveConfigured = getSalesAgentBraveApiKey() !== null;
  const browserProviderConfigured = getSalesAgentBrowserProviderConfig().configured;
  const resend = getSalesAgentResendConfig();
  const gmail = getSalesAgentGmailConfig();
  const whatsapp = getSalesAgentWhatsAppConfig();

  return {
    supabaseConfigured: supabaseEnv.isConfigured,
    serviceRoleConfigured:
      (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "").length > 0,
    aiConfigured: getSalesAgentGroqApiKey() !== null,
    aiModel: getSalesAgentGroqModel(),
    aiModelFast: getSalesAgentGroqFastModel(),
    aiModelStrong: getSalesAgentGroqStrongModel(),
    adminAllowlistConfigured: allowlist.configured,
    adminAllowlistCount: allowlist.allowedEmails.size,
    externalSearchConfigured: tavilyConfigured || serperConfigured || braveConfigured,
    configuredSearchProviders: [
      tavilyConfigured ? "tavily" : null,
      serperConfigured ? "serper" : null,
      braveConfigured ? "brave" : null,
    ].filter((item): item is string => item !== null),
    tavilyConfigured,
    serperConfigured,
    braveConfigured,
    browserProviderConfigured,
    emailProviderConfigured: resend.configured,
    resendConfigured: resend.configured,
    gmailConfigured: gmail.configured,
    anyEmailProviderConfigured: resend.configured || gmail.configured,
    emailProviderName: gmail.configured ? "gmail" : resend.configured ? "resend" : "none",
    emailFromConfigured: resend.from !== null,
    resendWebhookConfigured: resend.webhookSecret !== null,
    gmailOAuthConfigured: gmail.oauthConfigured,
    gmailEncryptionConfigured: gmail.encryptionConfigured,
    gmailAllowedEmail: gmail.allowedEmail,
    whatsappConfigured: whatsapp.configured,
    unsubscribeSecretConfigured: getSalesAgentUnsubscribeSecret() !== null,
    cronSecretConfigured: getSalesAgentCronSecret() !== null,
    linkedinMode: "compliant_manual_assisted",
    supportedDiscoveryModes: [...SUPPORTED_DISCOVERY_MODES],
    autoSendEnabled: SALES_AGENT_AUTO_SEND_ENABLED,
  };
}
