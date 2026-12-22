"use server";

import { revalidatePath } from "next/cache";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import {
  getPipelineStageDefinition,
  isPipelineStage13Key,
  mapPipelineStage13ToDbUpdate,
  resolvePipelineStage13,
  type PipelineStage13Key,
} from "@/lib/pipeline/stages";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Database, JsonValue } from "@/types/database";

export interface PipelineMutationResult {
  ok: boolean;
  message: string;
}

/**
 * Updates a single prospect's 13-stage pipeline state using the existing
 * `sales_prospects` schema (zero migrations). Strictly isolated by `businessId`
 * and logs an immutable `stage_changed` activity row.
 */
export async function updateProspectPipelineStageAction(input: {
  businessId: string;
  campaignId: string;
  prospectId: string;
  stage: PipelineStage13Key;
}): Promise<PipelineMutationResult> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };

  if (
    ![input.businessId, input.campaignId, input.prospectId].every((id) => UUID_REGEX.test(id)) ||
    !isPipelineStage13Key(input.stage)
  ) {
    return { ok: false, message: "Invalid prospect identifier or pipeline stage." };
  }

  const supabase = await createServerSupabaseClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("sales_prospects")
    .select("id, business_name, pipeline_stage, lost_reason, discovery_metadata, last_contact_at")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { ok: false, message: "Prospect not found inside this business/campaign." };
  }

  const prevStage = resolvePipelineStage13({
    pipeline_stage: existing.pipeline_stage,
    lost_reason: existing.lost_reason,
    discovery_metadata: existing.discovery_metadata,
  });

  if (prevStage === input.stage) {
    return { ok: true, message: "Stage unchanged." };
  }

  const mapped = mapPipelineStage13ToDbUpdate(input.stage, existing.discovery_metadata);
  const nowIso = new Date().toISOString();
  const updatePayload: Database["public"]["Tables"]["sales_prospects"]["Update"] = {
    pipeline_stage: mapped.pipeline_stage,
    lost_reason: mapped.lost_reason ?? null,
    discovery_metadata: mapped.discovery_metadata,
  };

  // Record last_contact_at only when moving forward into contacted/post-contact stages if blank
  if (
    !existing.last_contact_at &&
    ["contacted", "replied", "meeting_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(input.stage)
  ) {
    updatePayload.last_contact_at = nowIso;
  }

  const { error: updErr } = await supabase
    .from("sales_prospects")
    .update(updatePayload)
    .eq("id", existing.id)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);

  if (updErr) {
    return { ok: false, message: "Unable to update prospect pipeline stage." };
  }

  const prevLabel = getPipelineStageDefinition(prevStage).label;
  const nextLabel = getPipelineStageDefinition(input.stage).label;

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: existing.id,
    activity_type: "stage_changed",
    summary: `Pipeline stage updated: ${prevLabel} → ${nextLabel}.`,
    metadata: {
      previous_stage: prevStage,
      new_stage: input.stage,
      db_stage: mapped.pipeline_stage,
      source: "pipeline_workspace",
    } as unknown as JsonValue,
    created_by: access.user.id,
    occurred_at: nowIso,
  });

  revalidatePath("/pipeline");
  revalidatePath("/dashboard");
  revalidatePath(`/prospects/${existing.id}`);
  return { ok: true, message: `${existing.business_name} moved to ${nextLabel}.` };
}

/**
 * Appends a manual operator note cleanly to a prospect (preserving existing notes
 * and `[SUPPRESSED:...]` opt-out markers!) and logs a durable `note` activity row.
 */
export async function addProspectNoteAction(input: {
  businessId: string;
  campaignId: string;
  prospectId: string;
  note: string;
}): Promise<PipelineMutationResult> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };

  const cleanNote = input.note.trim().slice(0, 1500);
  if (!cleanNote) {
    return { ok: false, message: "Enter a note before saving." };
  }
  if (![input.businessId, input.campaignId, input.prospectId].every((id) => UUID_REGEX.test(id))) {
    return { ok: false, message: "Invalid prospect identifier." };
  }

  const supabase = await createServerSupabaseClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("sales_prospects")
    .select("id, business_name, notes")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { ok: false, message: "Prospect not found inside this business/campaign." };
  }

  const nowIso = new Date().toISOString();
  const stamp = nowIso.slice(0, 16).replace("T", " ");
  const entry = `[${stamp}] ${cleanNote}`;
  const combinedNotes = existing.notes?.trim()
    ? `${existing.notes.trim()}\n${entry}`
    : entry;

  const { error: updErr } = await supabase
    .from("sales_prospects")
    .update({ notes: combinedNotes })
    .eq("id", existing.id)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);

  if (updErr) {
    return { ok: false, message: "Unable to save note." };
  }

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: existing.id,
    activity_type: "note",
    summary: cleanNote,
    metadata: { source: "pipeline_workspace_note" } as unknown as JsonValue,
    created_by: access.user.id,
    occurred_at: nowIso,
  });

  revalidatePath("/pipeline");
  revalidatePath(`/prospects/${existing.id}`);
  return { ok: true, message: `Note added to ${existing.business_name}.` };
}

/**
 * Sets or updates a prospect's follow-up due date and logs a durable activity row.
 */
export async function updateProspectFollowupDateAction(input: {
  businessId: string;
  campaignId: string;
  prospectId: string;
  dueDate: string | null; // YYYY-MM-DD or ISO or null to clear
}): Promise<PipelineMutationResult> {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false, message: access.message };

  if (![input.businessId, input.campaignId, input.prospectId].every((id) => UUID_REGEX.test(id))) {
    return { ok: false, message: "Invalid prospect identifier." };
  }

  let isoDue: string | null = null;
  if (input.dueDate && input.dueDate.trim()) {
    const parsed = Date.parse(input.dueDate.trim());
    if (Number.isNaN(parsed)) {
      return { ok: false, message: "Invalid follow-up date." };
    }
    isoDue = new Date(parsed).toISOString();
  }

  const supabase = await createServerSupabaseClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("sales_prospects")
    .select("id, business_name")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { ok: false, message: "Prospect not found inside this business/campaign." };
  }

  const { error: updErr } = await supabase
    .from("sales_prospects")
    .update({ next_followup_at: isoDue })
    .eq("id", existing.id)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);

  if (updErr) {
    return { ok: false, message: "Unable to update follow-up due date." };
  }

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: existing.id,
    activity_type: isoDue ? "followup_scheduled" : "note",
    summary: isoDue
      ? `Follow-up scheduled for ${new Date(isoDue).toLocaleDateString()}.`
      : "Follow-up due date cleared.",
    metadata: { next_followup_at: isoDue, source: "pipeline_workspace" } as unknown as JsonValue,
    created_by: access.user.id,
  });

  revalidatePath("/pipeline");
  revalidatePath("/followups");
  revalidatePath(`/prospects/${existing.id}`);
  return {
    ok: true,
    message: isoDue
      ? `Follow-up date updated for ${existing.business_name}.`
      : `Follow-up date cleared for ${existing.business_name}.`,
  };
}
