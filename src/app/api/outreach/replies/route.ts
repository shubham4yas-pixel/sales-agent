import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { classifyProspectReply } from "@/lib/agents/reply-intelligence";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { UUID_REGEX } from "@/lib/discovery/types";
import { suppressContact } from "@/lib/outreach/suppression";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { JsonValue } from "@/types/database";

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
  const replyBody = typeof body.replyBody === "string" ? body.replyBody.trim() : "";
  const replySubject = typeof body.replySubject === "string" ? body.replySubject.trim() : null;
  const senderAddress = typeof body.senderAddress === "string" ? body.senderAddress.trim() : null;
  const channel =
    body.channel === "linkedin" || body.channel === "whatsapp" || body.channel === "instagram" || body.channel === "phone" || body.channel === "other"
      ? body.channel
      : "email";

  if (![businessId, campaignId, prospectId].every((id) => UUID_REGEX.test(id))) {
    return NextResponse.json({ ok: false, error: "Valid business, campaign, and prospect IDs are required." }, { status: 400, headers: NO_STORE });
  }
  if (!replyBody || replyBody.length > 6000) {
    return NextResponse.json({ ok: false, error: "Provide reply content under 6,000 characters." }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabaseClient();
  const [{ data: business }, { data: prospect }] = await Promise.all([
    supabase.from("sales_businesses").select("name").eq("id", businessId).maybeSingle(),
    supabase
      .from("sales_prospects")
      .select("id, business_name, public_email, normalized_domain")
      .eq("id", prospectId)
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .maybeSingle(),
  ]);

  if (!business || !prospect) {
    return NextResponse.json({ ok: false, error: "Prospect not found in this business/campaign." }, { status: 404, headers: NO_STORE });
  }

  const classified = await classifyProspectReply({
    replyBody,
    replySubject,
    prospectName: prospect.business_name,
    senderBusinessName: business.name,
    channel,
  });

  if (classified.suppressContact) {
    await suppressContact(supabase, {
      businessId,
      campaignId,
      prospectId,
      email: senderAddress ?? prospect.public_email,
      domain: prospect.normalized_domain,
      reason: classified.classification === "unsubscribed" ? "unsubscribed" : "not_interested",
      source: "reply_intelligence",
      notes: classified.rationale,
      actorUserId: access.user.id,
    });
  } else if (classified.haltFollowups) {
    await supabase
      .from("sales_followups")
      .update({
        status: "cancelled",
        outcome_notes: `Halted after reply classified as ${classified.classification}.`,
      })
      .eq("business_id", businessId)
      .eq("prospect_id", prospectId)
      .in("status", ["pending", "rescheduled"]);
  }

  if (classified.classification === "meeting_requested") {
    await supabase
      .from("sales_prospects")
      .update({ pipeline_stage: "demo_scheduled" })
      .eq("id", prospectId)
      .eq("business_id", businessId);
  } else if (
    classified.classification === "interested" ||
    classified.classification === "needs_more_info"
  ) {
    await supabase
      .from("sales_prospects")
      .update({ pipeline_stage: "responded" })
      .eq("id", prospectId)
      .eq("business_id", businessId);
  }

  const caps = await detectExecutionSchemaCapabilities(supabase);
  if (caps.migration003Applied) {
    await supabase.from("sales_conversation_replies").insert({
      business_id: businessId,
      campaign_id: campaignId,
      prospect_id: prospectId,
      channel,
      sender_address: senderAddress,
      subject: replySubject,
      body: replyBody,
      classification: classified.classification,
      confidence: classified.confidence,
      rationale: classified.rationale,
      objections: classified.objections as unknown as JsonValue,
      recommended_next_action: classified.recommendedNextAction,
      suggested_followup_draft: classified.suggestedFollowupDraft,
      followups_halted: classified.haltFollowups,
      classified_by: classified.classifiedBy,
      created_by: access.user.id,
    });
  }

  await supabase.from("sales_activities").insert({
    business_id: businessId,
    campaign_id: campaignId,
    prospect_id: prospectId,
    activity_type: "response_received",
    channel,
    summary: `Reply classified as ${classified.classification.replace(/_/g, " ")} (${classified.confidence} confidence). ${classified.recommendedNextAction}`,
    metadata: {
      classification: classified.classification,
      confidence: classified.confidence,
      objections: classified.objections,
      suggested_followup_draft: classified.suggestedFollowupDraft,
      followups_halted: classified.haltFollowups,
      reply_excerpt: replyBody.slice(0, 400),
    } as unknown as JsonValue,
    created_by: access.user.id,
  });

  // Save suggested follow-up draft for review if warranted
  if (classified.suggestedFollowupDraft && !classified.suppressContact) {
    await supabase.from("sales_outreach_drafts").insert({
      business_id: businessId,
      campaign_id: campaignId,
      prospect_id: prospectId,
      channel: channel === "linkedin" ? "linkedin" : channel === "whatsapp" ? "whatsapp" : "email",
      approach: "follow_up",
      subject: replySubject ? `Re: ${replySubject.replace(/^re:\s*/i, "")}` : `Re: ${prospect.business_name}`,
      body: classified.suggestedFollowupDraft,
      verified_detail_referenced: "Inbound reply follow-up",
      business_capability_referenced: "Reply Intelligence",
      status: "draft",
      ai_model: classified.model,
      prompt_tokens: classified.promptTokens,
      completion_tokens: classified.completionTokens,
      estimated_cost_usd: classified.estimatedCostUsd,
      created_by: access.user.id,
    });
  }

  return NextResponse.json({ ok: true, result: classified }, { status: 200, headers: NO_STORE });
}
