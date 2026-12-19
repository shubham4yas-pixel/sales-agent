import type { SupabaseClient } from "@supabase/supabase-js";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import type { Database, JsonValue, SalesSuppressionReason } from "@/types/database";

export const SUPPRESSION_NOTE_PREFIX = "[SUPPRESSED:";

export async function isContactSuppressed(
  supabase: SupabaseClient<Database>,
  input: {
    businessId: string;
    prospectId: string;
    email?: string | null;
    domain?: string | null;
  },
): Promise<{ suppressed: boolean; reason: string | null }> {
  const caps = await detectExecutionSchemaCapabilities(supabase);

  if (caps.migration003Applied) {
    const checks: Array<{ type: "email" | "domain" | "phone" | "prospect_id"; value: string }> = [
      { type: "prospect_id", value: input.prospectId },
    ];
    if (input.email?.trim()) {
      checks.push({ type: "email", value: input.email.trim().toLowerCase() });
    }
    if (input.domain?.trim()) {
      checks.push({ type: "domain", value: input.domain.trim().toLowerCase() });
    }

    for (const check of checks) {
      const { data, error } = await supabase
        .from("sales_suppression_list")
        .select("reason")
        .eq("business_id", input.businessId)
        .eq("identifier_type", check.type)
        .eq("identifier_value", check.value)
        .maybeSingle();
      if (error) {
        // Fail closed if suppression query errors unexpectedly!
        return { suppressed: true, reason: "suppression_check_unavailable" };
      }
      if (data) {
        return { suppressed: true, reason: data.reason };
      }
    }
  }

  // Always check durable prospect-level opt-out/suppression marker too
  const { data: prospect, error: pErr } = await supabase
    .from("sales_prospects")
    .select("notes, lost_reason, pipeline_stage")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (pErr) {
    return { suppressed: true, reason: "suppression_check_unavailable" };
  }
  if (prospect) {
    if (prospect.notes && prospect.notes.includes(SUPPRESSION_NOTE_PREFIX)) {
      return { suppressed: true, reason: "unsubscribed_or_suppressed" };
    }
    if (
      prospect.lost_reason &&
      /unsubscrib|opt[- ]?out|do not contact|not interested|bounced/i.test(prospect.lost_reason)
    ) {
      return { suppressed: true, reason: prospect.lost_reason };
    }
  }

  return { suppressed: false, reason: null };
}

export async function suppressContact(
  supabase: SupabaseClient<Database>,
  input: {
    businessId: string;
    campaignId: string;
    prospectId: string;
    email?: string | null;
    domain?: string | null;
    reason: SalesSuppressionReason;
    source: string;
    notes?: string | null;
    actorUserId?: string | null;
  },
): Promise<{ ok: boolean; error?: string }> {
  const caps = await detectExecutionSchemaCapabilities(supabase);

  if (caps.migration003Applied) {
    const entries: Array<{
      business_id: string;
      identifier_type: "email" | "domain" | "phone" | "prospect_id";
      identifier_value: string;
      reason: SalesSuppressionReason;
      source: string;
      notes: string | null;
      created_by: string | null;
    }> = [
      {
        business_id: input.businessId,
        identifier_type: "prospect_id",
        identifier_value: input.prospectId,
        reason: input.reason,
        source: input.source,
        notes: input.notes ?? null,
        created_by: input.actorUserId ?? null,
      },
    ];
    if (input.email?.trim()) {
      entries.push({
        business_id: input.businessId,
        identifier_type: "email",
        identifier_value: input.email.trim().toLowerCase(),
        reason: input.reason,
        source: input.source,
        notes: input.notes ?? null,
        created_by: input.actorUserId ?? null,
      });
    }
    if (input.domain?.trim() && input.reason === "complaint") {
      entries.push({
        business_id: input.businessId,
        identifier_type: "domain",
        identifier_value: input.domain.trim().toLowerCase(),
        reason: input.reason,
        source: input.source,
        notes: input.notes ?? null,
        created_by: input.actorUserId ?? null,
      });
    }

    const { error } = await supabase
      .from("sales_suppression_list")
      .upsert(entries, { onConflict: "business_id,identifier_type,identifier_value" });
    if (error) return { ok: false, error: "Unable to write suppression record." };
  }

  // Always stamp durable prospect marker + cancel pending follow-ups
  const { data: existing } = await supabase
    .from("sales_prospects")
    .select("notes")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  const tag = `${SUPPRESSION_NOTE_PREFIX}${input.reason}] ${new Date().toISOString()}`;
  const nextNotes = existing?.notes
    ? existing.notes.includes(SUPPRESSION_NOTE_PREFIX)
      ? existing.notes
      : `${existing.notes}\n${tag}`
    : tag;

  await supabase
    .from("sales_prospects")
    .update({
      notes: nextNotes,
      pipeline_stage: "lost",
      lost_reason: input.reason,
      next_followup_at: null,
    })
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId);

  // Halt all pending/rescheduled follow-ups for this prospect
  await supabase
    .from("sales_followups")
    .update({ status: "cancelled", outcome_notes: `Halted due to ${input.reason}.` })
    .eq("business_id", input.businessId)
    .eq("prospect_id", input.prospectId)
    .in("status", ["pending", "rescheduled"]);

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: input.prospectId,
    activity_type: "note",
    summary: `Contact suppressed (${input.reason}) via ${input.source}. Pending follow-ups cancelled.`,
    metadata: { reason: input.reason, source: input.source, email: input.email ?? null } as unknown as JsonValue,
    created_by: input.actorUserId ?? null,
  });

  return { ok: true };
}
