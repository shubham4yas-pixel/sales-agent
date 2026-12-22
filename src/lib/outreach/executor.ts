import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSalesAgentResendConfig } from "@/lib/config/env";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import type { Database, JsonValue } from "@/types/database";
import { sendEmailViaResend } from "./email-provider";
import { escapeHtml, getGmailSendAsSignature, sendGmailMessage } from "./gmail/client";
import { getSafeGmailConnectionStatus, getValidGmailAccessToken } from "./gmail/store";
import { sanitizeEmailHtml } from "./rich-text";
import { isContactSuppressed } from "./suppression";
import { buildTrackedFromSanitizedHtml, buildTrackedHtmlEmailBody } from "./tracking";
import { buildUnsubscribeUrl } from "./unsubscribe";
import { evaluateWhatsAppSendCompliance } from "./whatsapp";

export type SelectedEmailProvider = "gmail" | "resend" | "auto";

export interface DispatchApprovedDraftResult {
  ok: boolean;
  status:
    | "sent"
    | "manual_sent"
    | "suppressed"
    | "duplicate_prevented"
    | "blocked_unapproved"
    | "blocked_unconfigured"
    | "blocked_policy"
    | "error";
  message: string;
  provider?: "gmail" | "resend" | "linkedin_manual" | "manual";
  providerMessageId?: string | null;
  gmailThreadId?: string | null;
}

/**
 * Executes an explicitly approved outreach draft through a permitted channel.
 * Enforces:
 *   1. Strict business + campaign + prospect ownership.
 *   2. Explicit human approval (`status === 'approved'`).
 *   3. Duplicate-send prevention (draft state + idempotency key lookup).
 *   4. Fail-closed suppression list check.
 *   5. Provider choice (`gmail` or `resend`), preserving Resend intact.
 *   6. Automatic Gmail conversation threading for follow-ups.
 *   7. LinkedIn manual-assisted confirmation only; WhatsApp opt-in template only.
 */
export async function dispatchApprovedDraft(input: {
  supabase: SupabaseClient<Database>;
  adminSupabase?: SupabaseClient<Database> | null;
  businessId: string;
  campaignId: string;
  prospectId: string;
  draftId: string;
  actorUserId: string;
  mode: "send_email" | "confirm_manual_sent";
  emailProvider?: SelectedEmailProvider;
  recipientEmailOverride?: string | null;
  cc?: string[];
  bcc?: string[];
  htmlBody?: string | null;
  followUpDays?: number;
  emailSenderFn?: typeof sendEmailViaResend;
  gmailSenderFn?: typeof sendGmailMessage;
  gmailSignatureGetterFn?: typeof getGmailSendAsSignature;
  gmailTokenGetterFn?: typeof getValidGmailAccessToken;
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

  // 1. Duplicate-send guard before anything else
  if (draft.status === "copied") {
    return {
      ok: false,
      status: "duplicate_prevented",
      message: "This message was already sent/logged. Duplicate send blocked.",
    };
  }

  // 2. Human approval gate — NEVER send unapproved drafts!
  if (draft.status !== "approved") {
    return {
      ok: false,
      status: "blocked_unapproved",
      message: "This message must be explicitly approved before sending or logging as sent.",
    };
  }

  const idempotencyKey = `sa-${input.businessId}-${draft.id}-v${draft.version}`;

  const caps = await detectExecutionSchemaCapabilities(supabase, {
    adminSupabase: input.adminSupabase,
  });

  if (caps.migration004Applied) {
    const { data: existingGmail } = await supabase
      .from("sales_gmail_threads")
      .select("gmail_message_id, gmail_thread_id")
      .eq("business_id", input.businessId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existingGmail) {
      return {
        ok: false,
        status: "duplicate_prevented",
        message: "Duplicate Gmail send blocked — this draft was already transmitted.",
        provider: "gmail",
        providerMessageId: existingGmail.gmail_message_id,
        gmailThreadId: existingGmail.gmail_thread_id,
      };
    }
  }

  const targetEmail =
    input.recipientEmailOverride?.trim().toLowerCase() ||
    dm?.public_business_email?.trim().toLowerCase() ||
    prospect.public_email?.trim().toLowerCase() ||
    null;

  // 3. Suppression list check (fail-closed)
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

  // 4. Channel policy enforcement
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
  let gmailThreadId: string | null = null;
  let rfcMessageId: string | null = null;
  let senderEmail: string | null = null;
  let signatureAppended = false;
  let trackingId: string | null = null;
  let trackingEnabled = false;
  let linksTrackedCount = 0;
  let deliveryConfirmation: "api_accepted_not_delivered" | "provider_accepted" | "manual_logged" =
    "manual_logged";
  let deliveryStatus: "sent" | "manual_sent" = "manual_sent";
  let providerName: "gmail" | "resend" | "linkedin_manual" | "manual" =
    draft.channel === "linkedin" ? "linkedin_manual" : "manual";

  if (input.mode === "send_email") {
    if (!targetEmail) {
      return {
        ok: false,
        status: "blocked_policy",
        message: "No verified public business email is recorded for this prospect.",
      };
    }

    // Resolve chosen provider ("gmail" | "resend" | "auto")
    let chosen: "gmail" | "resend" = "resend";
    const requested = input.emailProvider ?? "auto";
    if (requested === "gmail" || requested === "resend") {
      chosen = requested;
    } else {
      const gmailStatus = await getSafeGmailConnectionStatus(
        input.businessId,
        input.adminSupabase ?? undefined,
      );
      const resendConfigured = getSalesAgentResendConfig().configured;
      if (gmailStatus.connected && (gmailStatus.isDefaultSender || !resendConfigured)) {
        chosen = "gmail";
      } else {
        chosen = "resend";
      }
    }

    const unsubscribeUrl = buildUnsubscribeUrl({
      businessId: input.businessId,
      prospectId: input.prospectId,
      email: targetEmail,
    });

    trackingId = crypto.randomUUID();
    const sentAtUnix = Math.floor(Date.parse(nowIso) / 1000);

    let resolvedRichHtml: string | null =
      typeof input.htmlBody === "string" && input.htmlBody.trim()
        ? sanitizeEmailHtml(input.htmlBody)
        : null;
    if (!resolvedRichHtml) {
      const { data: savedEdits } = await supabase
        .from("sales_activities")
        .select("metadata, occurred_at")
        .eq("business_id", input.businessId)
        .eq("draft_id", draft.id)
        .eq("activity_type", "draft_edited")
        .order("occurred_at", { ascending: false })
        .limit(10);
      for (const row of savedEdits ?? []) {
        const meta =
          row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
            ? (row.metadata as Record<string, unknown>)
            : null;
        if (meta && typeof meta.body_html === "string" && meta.body_html.trim()) {
          resolvedRichHtml = sanitizeEmailHtml(meta.body_html);
          break;
        }
      }
    }

    const trackingContext = {
      trackingId,
      businessId: input.businessId,
      campaignId: input.campaignId,
      prospectId: input.prospectId,
      draftId: draft.id,
      sentAtUnix,
    };
    const tracked = resolvedRichHtml
      ? buildTrackedFromSanitizedHtml({
          sanitizedHtml: resolvedRichHtml,
          context: trackingContext,
        })
      : buildTrackedHtmlEmailBody({
          plainBody: draft.body,
          context: trackingContext,
        });
    const hasCustomHtml = Boolean(resolvedRichHtml && tracked.htmlBody.trim());
    trackingEnabled = tracked.trackingEnabled;
    linksTrackedCount = tracked.linksTracked;

    const subject = draft.subject || `Quick note for ${prospect.business_name}`;

    if (chosen === "gmail") {
      const tokenGetter = input.gmailTokenGetterFn ?? getValidGmailAccessToken;
      const tokenRes = await tokenGetter(input.businessId, {
        adminClientOverride: input.adminSupabase ?? undefined,
      });
      if (!tokenRes.ok) {
        return {
          ok: false,
          status: tokenRes.code === "unconfigured" || tokenRes.code === "not_connected"
            ? "blocked_unconfigured"
            : "error",
          provider: "gmail",
          message: tokenRes.message,
        };
      }

      // Auto-thread follow-ups with the prospect's most recent Gmail thread when available
      let priorThreadId: string | null = null;
      let priorRfcMessageId: string | null = null;
      if (caps.migration004Applied && draft.approach === "follow_up") {
        const { data: prior } = await supabase
          .from("sales_gmail_threads")
          .select("gmail_thread_id, rfc_message_id")
          .eq("business_id", input.businessId)
          .eq("campaign_id", input.campaignId)
          .eq("prospect_id", input.prospectId)
          .eq("direction", "outbound")
          .order("sent_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (prior) {
          priorThreadId = prior.gmail_thread_id;
          priorRfcMessageId = prior.rfc_message_id;
        }
      }

      // Fetch the user's configured Gmail send-as signature read-only (covered by existing gmail.readonly scope)
      const sigGetter = input.gmailSignatureGetterFn ?? getGmailSendAsSignature;
      let htmlSignature: string | null = null;
      let plainSignature: string | null = null;
      let fromDisplayName: string | null = null;
      try {
        const sigRes = await sigGetter(tokenRes.accessToken, tokenRes.gmailAddress);
        if (sigRes.ok) {
          htmlSignature = sigRes.signature.htmlSignature;
          plainSignature = sigRes.signature.plainTextSignature;
          fromDisplayName = sigRes.signature.displayName;
        }
      } catch {
        // Non-fatal: continue sending without modifying Gmail settings
      }

      const gmailSender = input.gmailSenderFn ?? sendGmailMessage;
      const sendRes = await gmailSender({
        accessToken: tokenRes.accessToken,
        from: tokenRes.gmailAddress,
        fromDisplayName,
        to: targetEmail,
        cc: input.cc,
        bcc: input.bcc,
        subject,
        text: draft.body,
        htmlBody: hasCustomHtml || tracked.trackingEnabled ? tracked.htmlBody : null,
        plainSignature,
        htmlSignature,
        replyTo: tokenRes.gmailAddress,
        threadId: priorThreadId,
        inReplyTo: priorRfcMessageId,
        references: priorRfcMessageId,
        unsubscribeUrl,
        trackingPixelUrl: tracked.pixelUrl,
      });

      if (!sendRes.ok) {
        return {
          ok: false,
          status: sendRes.errorCode === "unauthorized" ? "blocked_unconfigured" : "error",
          provider: "gmail",
          message: sendRes.message,
        };
      }

      providerMessageId = sendRes.messageId;
      gmailThreadId = sendRes.threadId;
      rfcMessageId = sendRes.rfcMessageId;
      senderEmail = tokenRes.gmailAddress;
      signatureAppended = sendRes.signatureAppended;
      deliveryConfirmation = "api_accepted_not_delivered";
      deliveryStatus = "sent";
      providerName = "gmail";
    } else {
      const resendHtmlParts: string[] = [];
      if (hasCustomHtml || tracked.trackingEnabled) {
        resendHtmlParts.push(tracked.htmlBody);
        if (unsubscribeUrl) {
          const safeUnsub = escapeHtml(unsubscribeUrl);
          resendHtmlParts.push(
            `<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0 12px 0;">` +
              `<p style="font-size:12px;color:#6b7280;margin:0;">To opt out of future emails: <a href="${safeUnsub}">${safeUnsub}</a></p>`,
          );
        }
        if (tracked.trackingEnabled && tracked.pixelUrl) {
          resendHtmlParts.push(
            `<img src="${escapeHtml(tracked.pixelUrl)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;opacity:0;margin:0;padding:0;" />`,
          );
        }
      }
      const sender = input.emailSenderFn ?? sendEmailViaResend;
      const sendResult = await sender({
        to: targetEmail,
        cc: input.cc,
        bcc: input.bcc,
        subject,
        text: draft.body,
        html:
          resendHtmlParts.length > 0
            ? `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827;">\n${resendHtmlParts.join("\n")}\n</body></html>`
            : null,
        idempotencyKey,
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
          provider: "resend",
          message: sendResult.message,
        };
      }
      providerMessageId = sendResult.messageId;
      deliveryConfirmation = "provider_accepted";
      deliveryStatus = "sent";
      providerName = "resend";
    }
  }

  // Persist Gmail thread record (migration 004) for reply tracking & duplicate protection
  let threadRecordWarning: string | null = null;
  if (caps.migration004Applied && providerName === "gmail" && providerMessageId && gmailThreadId && targetEmail) {
    const { error: threadErr } = await supabase.from("sales_gmail_threads").insert({
      business_id: input.businessId,
      campaign_id: input.campaignId,
      prospect_id: input.prospectId,
      draft_id: draft.id,
      direction: "outbound",
      gmail_message_id: providerMessageId,
      gmail_thread_id: gmailThreadId,
      rfc_message_id: rfcMessageId,
      idempotency_key: idempotencyKey,
      sender_email: senderEmail ?? "",
      recipient_email: targetEmail,
      subject: draft.subject,
      status: "sent",
      sent_at: nowIso,
      created_by: input.actorUserId,
    });
    if (threadErr) {
      threadRecordWarning = "Warning: Gmail sent the email, but saving thread metadata failed — reply tracking may be incomplete.";
      console.error("[outreach/executor] sales_gmail_threads insert failed:", threadErr.code, threadErr.message);
    }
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
        payload: {
          channel: draft.channel,
          provider: providerName,
          recipient: targetEmail,
          gmail_thread_id: gmailThreadId,
        } as unknown as JsonValue,
        occurred_at: nowIso,
      });
    }
  }

  // Update draft status to 'copied' (migration 001 valid CHECK value = sent/logged)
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
    channel:
      draft.channel === "linkedin" ||
      draft.channel === "email" ||
      draft.channel === "whatsapp" ||
      draft.channel === "instagram"
        ? draft.channel
        : "other",
    summary:
      deliveryStatus === "sent"
        ? providerName === "gmail"
          ? `Submitted via Gmail API (${senderEmail}) to ${targetEmail} (delivery not confirmed; msg: ${providerMessageId}, thread: ${gmailThreadId}${trackingEnabled ? `, tracking enabled` : ""}).`
          : `Submitted via Resend to ${targetEmail} (awaiting delivery webhook; message ID: ${providerMessageId}).`
        : `Manual ${draft.channel} outreach confirmed sent.`,
    metadata: {
      delivery_status: deliveryStatus,
      delivery_confirmation: deliveryConfirmation,
      provider: providerName,
      provider_message_id: providerMessageId,
      gmail_thread_id: gmailThreadId,
      rfc_message_id: rfcMessageId,
      sender_email: senderEmail,
      signature_applied: signatureAppended,
      tracking_id: trackingId,
      tracking_enabled: trackingEnabled,
      links_tracked_count: linksTrackedCount,
      recipient: targetEmail,
      cc: input.cc && input.cc.length > 0 ? input.cc : null,
      bcc: input.bcc && input.bcc.length > 0 ? input.bcc : null,
      idempotency_key: idempotencyKey,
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
      recommendation_reason: `Follow up in ${followUpDays} days if no reply received to ${providerName === "gmail" ? "Gmail" : draft.channel} outreach.`,
      created_by: input.actorUserId,
    });
  }

  return {
    ok: true,
    status: deliveryStatus,
    provider: providerName,
    providerMessageId,
    gmailThreadId,
    message:
      deliveryStatus === "sent"
        ? providerName === "gmail"
          ? `Submitted via Gmail API (${senderEmail}) to ${targetEmail} (delivery not confirmed by Gmail).${gmailThreadId ? ` Thread: ${gmailThreadId}.` : ""}${trackingEnabled ? " Native open/click tracking enabled." : ""} Follow-up scheduled in ${followUpDays} days.${threadRecordWarning ? ` ${threadRecordWarning}` : ""}`
          : `Submitted via Resend to ${targetEmail} (awaiting delivery confirmation webhook). Follow-up scheduled in ${followUpDays} days.`
        : `Marked as sent via ${draft.channel}. Follow-up scheduled in ${followUpDays} days.`,
  };
}
