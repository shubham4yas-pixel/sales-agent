import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { getCampaignExecutionSnapshot } from "@/lib/data/execution";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status, headers: NO_STORE });
  }

  const { id: campaignId } = await context.params;
  const businessId = request.nextUrl.searchParams.get("businessId")?.trim() ?? "";

  if (!UUID_REGEX.test(campaignId) || !UUID_REGEX.test(businessId)) {
    return NextResponse.json({ ok: false, error: "Valid campaignId and businessId required." }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabaseClient();
  const snapshot = await getCampaignExecutionSnapshot(supabase, businessId, campaignId);
  if (!snapshot) {
    return NextResponse.json({ ok: false, error: "Campaign not found." }, { status: 404, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, snapshot }, { status: 200, headers: NO_STORE });
}
