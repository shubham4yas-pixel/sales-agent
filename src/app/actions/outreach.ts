"use server";

import { revalidatePath } from "next/cache";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { suppressContact } from "@/lib/outreach/suppression";
import { createServerSupabaseClient } from "@/lib/supabase/server";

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
