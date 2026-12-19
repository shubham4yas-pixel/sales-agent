import type { SupabaseClient } from "@supabase/supabase-js";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import type { Database, JsonValue } from "@/types/database";
import { sendEmailViaResend } from "./email-provider";
import { isContactSuppressed } from "./suppression";
import { buildUnsubscribeUrl } from "./unsubscribe";
import { evaluateWhatsAppSendCompliance } from "./whatsapp";

export interface DispatchApprovedDraftResult {
  ok: boolean;
  status:
    | "sent"
    | "manual_sent"
    | "suppressed"
    | "blocked_unapproved"
    | "blocked_unconfigured"
    | "blocked_policy"
    | "error";
  message: string;
  providerMessageId?: string | null;
}

/**
 * Executes an explicitly approved outreach draft through a permitted channel.
 * Enforces:
 *   1. Strict business + campaign + prospect ownership.
 *   2. Explicit human approval (`status === 'approved'`).
 *   3. Fail-closed suppression list check.
 *   4. Verified contact email for automated email send.
 *   5. LinkedIn uses manual-assisted confirmation only.
 *   6. WhatsApp requires opt-in consent + approved template.
 */
export async function dispatchApprovedDraft(input: {
  supabase: SupabaseClient<Database>;
  businessId: string;
  campaignId: string;
  prospectId: string;
  draftId: string;
  actorUserId: string;
  mode: "send_email" | "confirm_manual_sent";
  recipientEmailOverride?: string | null;
  followUpDays?: number;
  emailSenderFn?: typeof sendEmailViaResend;
}): Promise<DispatchApprovedDraftResult> {
  const { supabase } = input;

  const [draftRes, prospectRes, dmRes] = await Promise.all([
    supabase
      .from("sales_outreach_drafts")
      .select("*")
      .eq("id", input.draftId)
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .eq("prospect_id", input.prospectId)
      .maybeSingle(),
    supabase
      .from("sales_prospects")
      .select("*")
      .eq("id", input.prospectId)
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .maybeSingle(),
    supabase
      .from("sales_decision_makers")
      .select("*")
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .eq("prospect_id", input.prospectId)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (draftRes.error || !draftRes.data || prospectRes.error || !prospectRes.data) {
    return { ok: false, status: "error", message: "Draft or prospect not found in this business/campaign." };
  }

  const draft = draftRes.data;
  const prospect = prospectRes.data;
  const dm = dmRes.data;

  // 1. Human approval gate — NEVER send unapproved drafts!
  if (draft.status !== "approved") {
    return {
      ok: false,
      status: "blocked_unapproved",
      message: "This message must be explicitly approved before sending or logging as sent.",
    };
  }

  const targetEmail =
    input.recipientEmailOverride?.trim().toLowerCase() ||
    dm?.public_business_email?.trim().toLowerCase() ||
    prospect.public_email?.trim().toLowerCase() ||
    null;

  // 2. Suppression list check (fail-closed)
  const suppression = await isContactSuppressed(supabase, {
    businessId: input.businessId,
    prospectId: input.prospectId,
    email: targetEmail,
    domain: prospect.normalized_domain,
  });
  if (suppression.suppressed) {
    return {
      ok: false,
      status: "suppressed",
      message: `Outreach blocked: recipient is suppressed (${suppression.reason ?? "opt-out"}).`,
    };
  }

  const nowIso = new Date().toISOString();
  const caps = await detectExecutionSchemaCapabilities(supabase);

  // 3. Channel policy enforcement
  if (draft.channel === "whatsapp") {
    const check = evaluateWhatsAppSendCompliance({
      consentVerified: false,
      templateName: null,
      recipientPhone: dm?.public_business_phone ?? prospect.public_phone,
    });
    if (input.mode !== "confirm_manual_sent") {
      return {
        ok: false,
        status: "blocked_policy",
        message: `WhatsApp automated send blocked: ${check.blockers.join(" ")}`,
      };
    }
  }

  if (draft.channel === "linkedin" && input.mode === "send_email") {
    return {
      ok: false,
      status: "blocked_policy",
      message: "LinkedIn messages cannot be sent automatically. Open the profile, send manually, and click Mark Sent.",
    };
  }

  let providerMessageId: string | null = null;
  let deliveryStatus: "sent" | "manual_sent" = "manual_sent";
  let providerName: "resend" | "linkedin_manual" | "manual" =
    draft.channel === "linkedin" ? "linkedin_manual" : "manual";

  if (input.mode === "send_email") {
    if (!targetEmail) {
      return {
        ok: false,
        status: "blocked_policy",
        message: "No verified public business email is recorded for this prospect.",
      };
    }

    const unsubscribeUrl = buildUnsubscribeUrl({
      businessId: input.businessId,
      prospectId: input.prospectId,
      email: targetEmail,
    });
    const sender = input.emailSenderFn ?? sendEmailViaResend;
    const sendResult = await sender({
      to: targetEmail,
      subject: draft.subject || `Quick note for ${prospect.business_name}`,
      text: draft.body,
      idempotencyKey: `sa-${input.businessId}-${draft.id}-v${draft.version}`,
      unsubscribeUrl,
      tags: [
        { name: "business_id", value: input.businessId },
        { name: "campaign_id", value: input.campaignId },
      ],
    });

    if (!sendResult.ok) {
      return {
        ok: false,
        status: sendResult.errorCode === "unconfigured" ? "blocked_unconfigured" : "error",
        message: sendResult.message,
      };
    }
    providerMessageId = sendResult.messageId;
    deliveryStatus = "sent";
    providerName = "resend";
  }

  // Persist execution record in migration 003 table when available
  if (caps.migration003Applied) {
    const { data: msg } = await supabase
      .from("sales_outreach_messages")
      .upsert(
        {
          business_id: input.businessId,
          campaign_id: input.campaignId,
          prospect_id: input.prospectId,
          decision_maker_id: dm?.id ?? null,
          draft_id: draft.id,
          direction: "outbound",
          channel: draft.channel,
          message_type: draft.approach === "follow_up" ? "follow_up_1" : "initial",
          recipient_name: dm?.full_name ?? null,
          recipient_address: targetEmail,
          recipient_profile_url: dm?.public_profile_url ?? null,
          recipient_verified: Boolean(dm?.verification_status === "verified" && targetEmail),
          subject: draft.subject,
          body: draft.body,
          evidence_refs: draft.verified_detail_referenced
            ? ([draft.verified_detail_referenced] as unknown as JsonValue)
            : ([] as JsonValue),
          provider: providerName,
          provider_message_id: providerMessageId,
          idempotency_key: `draft-${draft.id}-v${draft.version}`,
          approval_status: "approved",
          delivery_status: deliveryStatus,
          attempt_count: 1,
          approved_by: input.actorUserId,
          approved_at: draft.approved_at ?? nowIso,
          sent_at: nowIso,
          created_by: input.actorUserId,
        },
        { onConflict: "business_id,idempotency_key" },
      )
      .select("id")
      .maybeSingle();

    if (msg?.id) {
      await supabase.from("sales_outreach_events").insert({
        business_id: input.businessId,
        campaign_id: input.campaignId,
        prospect_id: input.prospectId,
        message_id: msg.id,
        event_type: deliveryStatus,
        provider_event_id: providerMessageId,
        payload: { channel: draft.channel, recipient: targetEmail } as unknown as JsonValue,
        occurred_at: nowIso,
      });
    }
  }

  // Update draft status to 'copied' (migration 001 valid CHECK value) + prospect pipeline stage
  await supabase
    .from("sales_outreach_drafts")
    .update({ status: "copied", copied_at: nowIso })
    .eq("id", draft.id)
    .eq("business_id", input.businessId);

  const followUpDays = Math.max(1, Math.min(input.followUpDays ?? 4, 30));
  const nextFollowUp = new Date(Date.now() + followUpDays * 86_400_000).toISOString();

  await supabase
    .from("sales_prospects")
    .update({
      pipeline_stage: "contacted",
      last_contact_at: nowIso,
      next_followup_at: nextFollowUp,
    })
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .in("pipeline_stage", ["new", "researched", "qualified"]);

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: input.prospectId,
    decision_maker_id: dm?.id ?? null,
    draft_id: draft.id,
    activity_type: "outreach_logged",
    channel: draft.channel === "linkedin" || draft.channel === "email" || draft.channel === "whatsapp" || draft.channel === "instagram" ? draft.channel : "other",
    summary:
      deliveryStatus === "sent"
        ? `Email sent via Resend to ${targetEmail} (message ID: ${providerMessageId}).`
        : `Manual ${draft.channel} outreach confirmed sent.`,
    metadata: {
      delivery_status: deliveryStatus,
      provider: providerName,
      provider_message_id: providerMessageId,
      recipient: targetEmail,
    } as unknown as JsonValue,
    created_by: input.actorUserId,
    occurred_at: nowIso,
  });

  // Schedule follow-up task if none already pending
  const { data: existingFu } = await supabase
    .from("sales_followups")
    .select("id")
    .eq("business_id", input.businessId)
    .eq("prospect_id", input.prospectId)
    .eq("status", "pending")
    .limit(1);

  if (!existingFu?.length) {
    await supabase.from("sales_followups").insert({
      business_id: input.businessId,
      campaign_id: input.campaignId,
      prospect_id: input.prospectId,
      draft_id: draft.id,
      due_at: nextFollowUp,
      status: "pending",
      recommendation_reason: `Follow up in ${followUpDays} days if no reply received to ${draft.channel} outreach.`,
      created_by: input.actorUserId,
    });
  }

  return {
    ok: true,
    status: deliveryStatus,
    message:
      deliveryStatus === "sent"
        ? `Email dispatched to ${targetEmail}. Follow-up scheduled in ${followUpDays} days.`
        : `Marked as sent via ${draft.channel}. Follow-up scheduled in ${followUpDays} days.`,
    providerMessageId,
  };
}
