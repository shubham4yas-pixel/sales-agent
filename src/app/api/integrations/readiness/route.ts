import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { runLiveProviderReadinessAudit } from "@/lib/server/readiness";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const maxDuration = 30;
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json(
      { ok: false, error: access.message },
      { status: access.status, headers: NO_STORE },
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // Allow empty POST body
  }

  const businessId =
    typeof body.businessId === "string" && UUID_REGEX.test(body.businessId.trim())
      ? body.businessId.trim()
      : null;
  const checkSearchApis = body.checkSearchApis !== false;

  const supabase = await createServerSupabaseClient();
  let adminSupabase = null;
  try {
    adminSupabase = getSupabaseAdminClient();
  } catch {
    adminSupabase = null;
  }

  const report = await runLiveProviderReadinessAudit({
    supabase,
    adminSupabase,
    businessId,
    checkSearchApis,
  });

  return NextResponse.json(
    { ok: true, report },
    { status: 200, headers: NO_STORE },
  );
}
