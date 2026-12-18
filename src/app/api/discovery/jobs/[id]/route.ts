import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import {
  controlDiscoveryJob,
  getDiscoveryJobForBusiness,
} from "@/lib/discovery/jobs";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(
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
  const businessId = request.nextUrl.searchParams.get("businessId")?.trim() ?? "";

  if (!UUID_REGEX.test(id) || !UUID_REGEX.test(businessId)) {
    return NextResponse.json(
      { ok: false, error: "Valid job ID and businessId are required." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = await createServerSupabaseClient();
  const job = await getDiscoveryJobForBusiness(supabase, id, businessId);

  if (!job) {
    return NextResponse.json(
      { ok: false, error: "Discovery job not found for the active business." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { ok: true, job },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

export async function PATCH(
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
  const action = body.action;

  if (action !== "pause" && action !== "resume" && action !== "cancel") {
    return NextResponse.json(
      { ok: false, error: "Action must be 'pause', 'resume', or 'cancel'." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = await createServerSupabaseClient();
  const result = await controlDiscoveryJob({
    supabase,
    jobId: id,
    businessId,
    action,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.message },
      { status: result.status, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { ok: true, job: result.job },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
