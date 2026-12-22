import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export interface ExecutionSchemaCapabilities {
  migration003Applied: boolean;
  migration004Applied: boolean;
  migration005Applied: boolean;
  checkedAt: string;
}

let cached: { value: ExecutionSchemaCapabilities; expiresAt: number } | null = null;
const CACHE_TTL_MS = 60_000;

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /could not find the table|relation .* does not exist/i.test(error.message ?? "");
}

/**
 * Checks whether docs/migrations/003_autonomous_execution_platform.sql,
 * docs/migrations/004_gmail_integration.sql, and optional
 * docs/migrations/005_email_tracking.sql have been applied on the independent
 * SalesAgent Supabase project.
 * Note: `sales_gmail_connections` is service_role-only, so callers checking
 * migration004Applied for that table should pass the admin client when needed.
 */
export async function detectExecutionSchemaCapabilities(
  supabase: SupabaseClient<Database>,
  options?: { bypassCache?: boolean; adminSupabase?: SupabaseClient<Database> | null },
): Promise<ExecutionSchemaCapabilities> {
  const now = Date.now();
  if (!options?.bypassCache && cached && now < cached.expiresAt) {
    return cached.value;
  }

  try {
    const connClient = options?.adminSupabase ?? supabase;
    const [plansRes, messagesRes, suppressionRes, gmailThreadsRes, gmailConnRes, trackingRes] =
      await Promise.all([
        supabase.from("sales_campaign_plans").select("id").limit(1),
        supabase.from("sales_outreach_messages").select("id").limit(1),
        supabase.from("sales_suppression_list").select("id").limit(1),
        supabase.from("sales_gmail_threads").select("id").limit(1),
        connClient.from("sales_gmail_connections").select("id").limit(1),
        supabase.from("sales_email_tracking_events" as never).select("id").limit(1),
      ]);

    const migration003Applied =
      !isMissingRelationError(plansRes.error) &&
      !isMissingRelationError(messagesRes.error) &&
      !isMissingRelationError(suppressionRes.error) &&
      !plansRes.error &&
      !messagesRes.error &&
      !suppressionRes.error;

    const gmailConnMissing = isMissingRelationError(gmailConnRes.error);
    const gmailThreadsOk = !isMissingRelationError(gmailThreadsRes.error) && !gmailThreadsRes.error;
    // When called with a user-scoped client, `sales_gmail_connections` returns 42501 (permission denied),
    // which proves the table EXISTS (service_role only).
    const gmailConnExists =
      !gmailConnMissing &&
      (!gmailConnRes.error || gmailConnRes.error.code === "42501");

    const migration005Applied =
      !isMissingRelationError(trackingRes.error) && !trackingRes.error;

    const value: ExecutionSchemaCapabilities = {
      migration003Applied,
      migration004Applied: gmailThreadsOk && gmailConnExists,
      migration005Applied,
      checkedAt: new Date(now).toISOString(),
    };
    cached = { value, expiresAt: now + CACHE_TTL_MS };
    return value;
  } catch {
    const value: ExecutionSchemaCapabilities = {
      migration003Applied: false,
      migration004Applied: false,
      migration005Applied: false,
      checkedAt: new Date(now).toISOString(),
    };
    cached = { value, expiresAt: now + 10_000 };
    return value;
  }
}

export function resetExecutionSchemaCache(): void {
  cached = null;
}
