import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { ACTIVE_CAMPAIGN_COOKIE, getContextCookieOptions } from "@/lib/auth/constants";
import {
  applyFollowUpInstructionToCampaign,
  createCampaignFromNaturalLanguagePrompt,
} from "@/lib/agents/orchestrator";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const maxDuration = 60;
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400, headers: NO_STORE });
  }

  const businessId = typeof body.businessId === "string" ? body.businessId.trim() : "";
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const mode = body.mode === "followup" ? "followup" : "new_campaign";
  const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim() : "";

  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json({ ok: false, error: "Select a valid business profile first." }, { status: 400, headers: NO_STORE });
  }
  if (prompt.length < 5 || prompt.length > 4000) {
    return NextResponse.json({ ok: false, error: "Enter an instruction between 5 and 4,000 characters." }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabaseClient();

  if (mode === "followup") {
    if (!UUID_REGEX.test(campaignId)) {
      return NextResponse.json({ ok: false, error: "Select an active campaign for follow-up instructions." }, { status: 400, headers: NO_STORE });
    }
    const result = await applyFollowUpInstructionToCampaign({
      supabase,
      businessId,
      campaignId,
      instruction: prompt,
      actorUserId: access.user.id,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 400, headers: NO_STORE });
  }

  const { data: business, error: bErr } = await supabase
    .from("sales_businesses")
    .select("*")
    .eq("id", businessId)
    .maybeSingle();

  if (bErr || !business) {
    return NextResponse.json({ ok: false, error: "Business profile not found." }, { status: 404, headers: NO_STORE });
  }

  const created = await createCampaignFromNaturalLanguagePrompt({
    supabase,
    business,
    prompt,
    adminUserId: access.user.id,
    autoStartDiscovery: body.autoStart !== false,
  });

  if (!created.ok) {
    return NextResponse.json({ ok: false, error: created.message }, { status: 500, headers: NO_STORE });
  }

  // Bind the newly created campaign as the active campaign cookie
  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_CAMPAIGN_COOKIE, created.campaign.id, getContextCookieOptions());

  return NextResponse.json(
    {
      ok: true,
      campaignId: created.campaign.id,
      campaignName: created.campaign.name,
      plan: created.plan,
      discoveryJobId: created.discoveryJobId,
      searchProviderUsed: created.searchProviderUsed,
      usedAi: created.usedAi,
      discoveryError: created.discoveryError,
    },
    { status: 201, headers: NO_STORE },
  );
}
