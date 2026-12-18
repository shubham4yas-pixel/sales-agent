import { parseSalesAgentAdminEmails } from "@/lib/auth/admin";
import { getSupabaseEnv } from "@/lib/supabase/env";
import {
  DEFAULT_SALES_GROQ_MODEL,
  SALES_AGENT_AUTO_SEND_ENABLED,
  SUPPORTED_DISCOVERY_MODES,
} from "./rubric";

export interface SalesAgentRuntimeSummary {
  supabaseConfigured: boolean;
  serviceRoleConfigured: boolean;
  aiConfigured: boolean;
  aiModel: string;
  adminAllowlistConfigured: boolean;
  adminAllowlistCount: number;
  externalSearchConfigured: boolean;
  tavilyConfigured: boolean;
  supportedDiscoveryModes: string[];
  autoSendEnabled: false;
}

function assertServerOnly(fnName: string): void {
  if (typeof window !== "undefined") {
    throw new Error(`${fnName} must only execute on the server.`);
  }
}

export function getSalesAgentGroqApiKey(
  rawKey: string | undefined = process.env.SALES_AGENT_GROQ_API_KEY,
): string | null {
  assertServerOnly("getSalesAgentGroqApiKey");
  if (typeof rawKey !== "string") return null;
  const trimmed = rawKey.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getSalesAgentGroqModel(
  rawModel: string | undefined = process.env.SALES_AGENT_GROQ_MODEL,
): string {
  assertServerOnly("getSalesAgentGroqModel");
  if (typeof rawModel !== "string") return DEFAULT_SALES_GROQ_MODEL;
  const trimmed = rawModel.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_SALES_GROQ_MODEL;
}

export function getSalesAgentTavilyApiKey(
  rawKey: string | undefined = process.env.SALES_AGENT_TAVILY_API_KEY,
): string | null {
  assertServerOnly("getSalesAgentTavilyApiKey");
  if (typeof rawKey !== "string") return null;
  const trimmed = rawKey.trim();
  return trimmed.length > 0 ? trimmed : null;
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

  return {
    supabaseConfigured: supabaseEnv.isConfigured,
    serviceRoleConfigured:
      (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "").length > 0,
    aiConfigured: getSalesAgentGroqApiKey() !== null,
    aiModel: getSalesAgentGroqModel(),
    adminAllowlistConfigured: allowlist.configured,
    adminAllowlistCount: allowlist.allowedEmails.size,
    externalSearchConfigured: tavilyConfigured,
    tavilyConfigured,
    supportedDiscoveryModes: [...SUPPORTED_DISCOVERY_MODES],
    autoSendEnabled: SALES_AGENT_AUTO_SEND_ENABLED,
  };
}
