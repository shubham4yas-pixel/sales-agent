import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export interface ExecutionSchemaCapabilities {
  migration003Applied: boolean;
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
 * Checks whether docs/migrations/003_autonomous_execution_platform.sql has been applied
 * on the independent SalesAgent Supabase project. Result is cached briefly so the
 * platform seamlessly operates on migration 001+002 today and unlocks normalized
 * execution tables immediately after migration 003 is applied.
 */
export async function detectExecutionSchemaCapabilities(
  supabase: SupabaseClient<Database>,
  options?: { bypassCache?: boolean },
): Promise<ExecutionSchemaCapabilities> {
  const now = Date.now();
  if (!options?.bypassCache && cached && now < cached.expiresAt) {
    return cached.value;
  }

  try {
    const [plansRes, messagesRes, suppressionRes] = await Promise.all([
      supabase.from("sales_campaign_plans").select("id").limit(1),
      supabase.from("sales_outreach_messages").select("id").limit(1),
      supabase.from("sales_suppression_list").select("id").limit(1),
    ]);

    const applied =
      !isMissingRelationError(plansRes.error) &&
      !isMissingRelationError(messagesRes.error) &&
      !isMissingRelationError(suppressionRes.error) &&
      !plansRes.error &&
      !messagesRes.error &&
      !suppressionRes.error;

    const value: ExecutionSchemaCapabilities = {
      migration003Applied: applied,
      checkedAt: new Date(now).toISOString(),
    };
    cached = { value, expiresAt: now + CACHE_TTL_MS };
    return value;
  } catch {
    const value: ExecutionSchemaCapabilities = {
      migration003Applied: false,
      checkedAt: new Date(now).toISOString(),
    };
    cached = { value, expiresAt: now + 10_000 };
    return value;
  }
}

export function resetExecutionSchemaCache(): void {
  cached = null;
}
