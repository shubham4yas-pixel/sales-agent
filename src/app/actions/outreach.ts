"use server";

import { revalidatePath } from "next/cache";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { normalizeEditableEmailBody, parseEmailAddressList } from "@/lib/outreach/email-format";
import {
  MAX_EMAIL_HTML_LENGTH,
  emailHtmlToPlainText,
  sanitizeEmailHtml,
} from "@/lib/outreach/rich-text";
import { suppressContact } from "@/lib/outreach/suppression";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { JsonValue } from "@/types/database";

export async function bulkApproveDraftsAction(input: {
  businessId: string;
  campaignId: string;
  draftIds: string[];
}): Promise<{ ok: boolean; count: number; message: string }> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, count: 0, message: access.message };
  if (!UUID_REGEX.test(input.businessId) || !UUID_REGEX.test(input.campaignId)) {
    return { ok: false, count: 0, message: "Invalid business or campaign ID." };
  }
  const validIds = input.draftIds.filter((id) => UUID_REGEX.test(id)).slice(0, 100);
  if (validIds.length === 0) {
    return { ok: false, count: 0, message: "Select at least one draft to approve." };
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase
    .from("sales_outreach_drafts")
    .update({ status: "approved", approved_at: new Date().toISOString() })
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .in("id", validIds)
    .in("status", ["draft", "edited"]);

  if (error) return { ok: false, count: 0, message: "Unable to approve selected drafts." };
  revalidatePath("/outreach");
  revalidatePath("/dashboard");
  return { ok: true, count: validIds.length, message: `Approved ${validIds.length} message(s).` };
}

export async function rejectDraftAction(input: {
  businessId: string;
  campaignId: string;
  draftId: string;
}): Promise<{ ok: boolean; message: string }> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };
  if (![input.businessId, input.campaignId, input.draftId].every((id) => UUID_REGEX.test(id))) {
    return { ok: false, message: "Invalid identifiers." };
  }
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase
    .from("sales_outreach_drafts")
    .update({ status: "rejected" })
    .eq("id", input.draftId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);
  if (error) return { ok: false, message: "Unable to reject draft." };
  revalidatePath("/outreach");
  revalidatePath("/dashboard");
  return { ok: true, message: "Draft rejected." };
}

export async function suppressProspectAction(input: {
  businessId: string;
  campaignId: string;
  prospectId: string;
  email?: string | null;
  domain?: string | null;
  reason?: "unsubscribed" | "not_interested" | "manual";
}): Promise<{ ok: boolean; message: string }> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };
  if (![input.businessId, input.campaignId, input.prospectId].every((id) => UUID_REGEX.test(id))) {
    return { ok: false, message: "Invalid identifiers." };
  }
  const supabase = await createServerSupabaseClient();
  const res = await suppressContact(supabase, {
    businessId: input.businessId,
    campaignId: input.campaignId,
    prospectId: input.prospectId,
    email: input.email,
    domain: input.domain,
    reason: input.reason ?? "manual",
    source: "operator_ui",
    actorUserId: access.user.id,
  });
  revalidatePath("/outreach");
  revalidatePath("/followups");
  revalidatePath(`/prospects/${input.prospectId}`);
  return {
    ok: res.ok,
    message: res.ok ? "Prospect suppressed and pending follow-ups halted." : res.error ?? "Suppression failed.",
  };
}

export async function completeFollowupAction(input: {
  businessId: string;
  followupId: string;
  outcomeNotes?: string;
}): Promise<{ ok: boolean; message: string }> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };
  if (!UUID_REGEX.test(input.businessId) || !UUID_REGEX.test(input.followupId)) {
    return { ok: false, message: "Invalid identifiers." };
  }
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase
    .from("sales_followups")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      outcome_notes: input.outcomeNotes?.slice(0, 500) ?? null,
    })
    .eq("id", input.followupId)
    .eq("business_id", input.businessId);
  if (error) return { ok: false, message: "Unable to complete follow-up." };
  revalidatePath("/followups");
  revalidatePath("/dashboard");
  return { ok: true, message: "Follow-up marked complete." };
}

/**
 * Saves manual edits to an existing outreach draft WITHOUT overwriting historical
 * original AI wording: records the true original AI subject/body in `sales_activities`
 * (`draft_edited`) on the first edit so the operator can always toggle back and forth.
 * Never deletes or modifies other drafts or prospects.
 */
export async function saveDraftEditsAction(input: {
  businessId: string;
  campaignId: string;
  prospectId: string;
  draftId: string;
  subject: string;
  body: string;
  bodyHtml?: string | null;
  recipientEmail?: string | null;
  cc?: string | null;
  bcc?: string | null;
}): Promise<{ ok: boolean; message: string; savedAt?: string; status?: "edited" | "approved" }> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };
  if (
    ![input.businessId, input.campaignId, input.prospectId, input.draftId].every((id) =>
      UUID_REGEX.test(id),
    )
  ) {
    return { ok: false, message: "Invalid draft identifiers." };
  }

  const sanitizedHtml =
    typeof input.bodyHtml === "string" && input.bodyHtml.trim()
      ? sanitizeEmailHtml(input.bodyHtml)
      : null;
  if (sanitizedHtml && sanitizedHtml.length > MAX_EMAIL_HTML_LENGTH) {
    return {
      ok: false,
      message: `Formatted email HTML exceeds the ${MAX_EMAIL_HTML_LENGTH.toLocaleString()}-character limit.`,
    };
  }

  const cleanBody = normalizeEditableEmailBody(
    input.body?.trim() ? input.body : sanitizedHtml ? emailHtmlToPlainText(sanitizedHtml) : "",
  );
  const cleanSubject = input.subject.replace(/[\r\n\0]+/g, " ").trim().slice(0, 200);
  if (!cleanBody || cleanBody.length > 6000) {
    return { ok: false, message: "Email body must be between 1 and 6,000 characters." };
  }

  const parsedTo = parseEmailAddressList(input.recipientEmail, 1);
  if (parsedTo.invalid.length > 0) {
    return { ok: false, message: `Invalid recipient email: ${parsedTo.invalid[0]}` };
  }
  const parsedCc = parseEmailAddressList(input.cc, 10);
  if (parsedCc.invalid.length > 0) {
    return { ok: false, message: `Invalid CC email: ${parsedCc.invalid[0]}` };
  }
  const parsedBcc = parseEmailAddressList(input.bcc, 10);
  if (parsedBcc.invalid.length > 0) {
    return { ok: false, message: `Invalid BCC email: ${parsedBcc.invalid[0]}` };
  }

  const supabase = await createServerSupabaseClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("sales_outreach_drafts")
    .select("id, subject, body, status")
    .eq("id", input.draftId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .eq("prospect_id", input.prospectId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { ok: false, message: "Draft not found in this business/campaign." };
  }
  if (existing.status === "copied") {
    return { ok: false, message: "This draft was already sent and cannot be modified." };
  }

  // Check if we already preserved the original AI snapshot in activity history
  const { data: priorEdit } = await supabase
    .from("sales_activities")
    .select("id")
    .eq("business_id", input.businessId)
    .eq("draft_id", existing.id)
    .eq("activity_type", "draft_edited")
    .limit(1)
    .maybeSingle();

  const nowIso = new Date().toISOString();
  const nextStatus = existing.status === "approved" ? "approved" : "edited";
  const { error: updErr } = await supabase
    .from("sales_outreach_drafts")
    .update({
      subject: cleanSubject || null,
      body: cleanBody,
      status: nextStatus,
    })
    .eq("id", existing.id)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .eq("prospect_id", input.prospectId);

  if (updErr) {
    return { ok: false, message: "Unable to save draft edits." };
  }

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: input.prospectId,
    draft_id: existing.id,
    activity_type: "draft_edited",
    channel: "email",
    summary: "Saved manual edits to outreach draft.",
    metadata: {
      ...(!priorEdit
        ? {
            is_first_edit: true,
            original_subject: existing.subject,
            original_body: existing.body,
          }
        : {}),
      ...(sanitizedHtml ? { body_html: sanitizedHtml } : {}),
      recipient_override: parsedTo.emails[0] ?? null,
      cc: parsedCc.emails,
      bcc: parsedBcc.emails,
    } as unknown as JsonValue,
    created_by: access.user.id,
    occurred_at: nowIso,
  });

  revalidatePath("/outreach");
  revalidatePath("/pipeline");
  revalidatePath(`/prospects/${input.prospectId}`);
  return {
    ok: true,
    savedAt: nowIso,
    status: nextStatus,
    message: "Draft saved.",
  };
}

/**
 * One-click action to mark a prospect as Contacted directly from the Outreach
 * Workspace or Pipeline, recording an explicit manual activity log entry.
 */
export async function markProspectContactedAction(input: {
  businessId: string;
  campaignId: string;
  prospectId: string;
  note?: string | null;
}): Promise<{ ok: boolean; message: string }> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };
  if (![input.businessId, input.campaignId, input.prospectId].every((id) => UUID_REGEX.test(id))) {
    return { ok: false, message: "Invalid identifiers." };
  }

  const supabase = await createServerSupabaseClient();
  const { data: prospect, error: pErr } = await supabase
    .from("sales_prospects")
    .select("id, business_name, pipeline_stage")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .maybeSingle();
  if (pErr || !prospect) {
    return { ok: false, message: "Prospect not found inside this business/campaign." };
  }

  const nowIso = new Date().toISOString();
  const nextFollowup = new Date(Date.now() + 4 * 86_400_000).toISOString();
  const { error: updErr } = await supabase
    .from("sales_prospects")
    .update({
      pipeline_stage: "contacted",
      last_contact_at: nowIso,
      next_followup_at: nextFollowup,
    })
    .eq("id", prospect.id)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);
  if (updErr) {
    return { ok: false, message: "Unable to mark prospect as contacted." };
  }

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: prospect.id,
    activity_type: "outreach_logged",
    channel: "email",
    summary: input.note?.trim()
      ? `Marked as contacted: ${input.note.trim().slice(0, 300)}`
      : `Marked "${prospect.business_name}" as contacted.`,
    metadata: { delivery_status: "manual_sent", source: "quick_action" } as unknown as JsonValue,
    created_by: access.user.id,
    occurred_at: nowIso,
  });

  revalidatePath("/outreach");
  revalidatePath("/pipeline");
  revalidatePath("/dashboard");
  revalidatePath(`/prospects/${prospect.id}`);
  return { ok: true, message: `${prospect.business_name} marked as Contacted.` };
}
