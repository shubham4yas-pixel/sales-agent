import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { dispatchApprovedDraft } from "@/lib/outreach/executor";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status, headers: NO_STORE });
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
  const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim() : "";
  const prospectId = typeof body.prospectId === "string" ? body.prospectId.trim() : "";
  const draftId = typeof body.draftId === "string" ? body.draftId.trim() : "";
  const mode = body.mode === "send_email" ? "send_email" : "confirm_manual_sent";
  const emailProvider =
    body.emailProvider === "gmail" || body.emailProvider === "resend" || body.emailProvider === "auto"
      ? body.emailProvider
      : "auto";
  const recipientEmailOverride =
    typeof body.recipientEmail === "string" && body.recipientEmail.trim()
      ? body.recipientEmail.trim()
      : null;

  if (![businessId, campaignId, prospectId, draftId].every((id) => UUID_REGEX.test(id))) {
    return NextResponse.json({ ok: false, error: "Valid business, campaign, prospect, and draft IDs are required." }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabaseClient();
  let adminSupabase = null;
  try {
    adminSupabase = getSupabaseAdminClient();
  } catch {
    adminSupabase = null;
  }
  const result = await dispatchApprovedDraft({
    supabase,
    adminSupabase,
    businessId,
    campaignId,
    prospectId,
    draftId,
    actorUserId: access.user.id,
    mode,
    emailProvider,
    recipientEmailOverride,
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400, headers: NO_STORE });
}
