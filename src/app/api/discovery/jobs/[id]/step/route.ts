import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { advanceDiscoveryJobStep } from "@/lib/discovery/jobs";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json(
      { ok: false, error: access.message },
      { status: access.status, headers: NO_STORE_HEADERS },
    );
  }

  const { id } = await context.params;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, error: "Request body must be a JSON object." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request body." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const businessId = typeof body.businessId === "string" ? body.businessId.trim() : "";

  const supabase = await createServerSupabaseClient();
  const result = await advanceDiscoveryJobStep({
    supabase,
    adminUserId: access.user.id,
    jobId: id,
    businessId,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.message },
      { status: result.status, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      job: result.job,
      processedInStep: result.processedInStep,
      skippedReason: result.skippedReason,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
