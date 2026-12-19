import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import {
  advanceCampaignExecutionStep,
  applyFollowUpInstructionToCampaign,
} from "@/lib/agents/orchestrator";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const maxDuration = 60;
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status, headers: NO_STORE });
  }

  const { id: campaignId } = await context.params;
  if (!UUID_REGEX.test(campaignId)) {
    return NextResponse.json({ ok: false, error: "Invalid campaign ID." }, { status: 400, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400, headers: NO_STORE });
  }

  const businessId = typeof body.businessId === "string" ? body.businessId.trim() : "";
  const action = typeof body.action === "string" ? body.action : "step";

  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json({ ok: false, error: "Valid businessId is required." }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabaseClient();

  if (action === "pause" || action === "resume" || action === "cancel") {
    const res = await applyFollowUpInstructionToCampaign({
      supabase,
      businessId,
      campaignId,
      instruction: action,
      actorUserId: access.user.id,
    });
    return NextResponse.json(res, { status: res.ok ? 200 : 400, headers: NO_STORE });
  }

  // Ensure campaign isn't stuck paused when explicitly asked to run a step
  const maxProspectsInStep =
    typeof body.maxProspectsInStep === "number" ? body.maxProspectsInStep : 2;
  const result = await advanceCampaignExecutionStep({
    supabase,
    businessId,
    campaignId,
    actorUserId: access.user.id,
    maxProspectsInStep,
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400, headers: NO_STORE });
}
