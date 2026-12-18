"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, JsonValue, SalesActivityType } from "@/types/database";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  UUID_REGEX,
  type ReviewDecisionAction,
} from "@/lib/discovery/types";

export interface ProspectReviewActionResult {
  ok: boolean;
  error?: string;
  updatedCount?: number;
}

function sanitizeRejectionReason(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 400);
}

export async function performReviewProspectDecision(
  input: {
    prospectId: string;
    businessId: string;
    decision: ReviewDecisionAction;
    rejectionReason?: string | null;
  },
  deps?: {
    supabase?: SupabaseClient<Database>;
    adminUserId?: string;
  },
): Promise<ProspectReviewActionResult> {
  if (!UUID_REGEX.test(input.prospectId) || !UUID_REGEX.test(input.businessId)) {
    return { ok: false, error: "Invalid prospect or business identifier." };
  }

  let supabase = deps?.supabase;
  let adminUserId = deps?.adminUserId;

  if (!supabase || !adminUserId) {
    const access = await verifySalesAgentAdminAccess();
    if (!access.ok) {
      return { ok: false, error: access.message };
    }
    adminUserId = access.user.id;
    supabase = await createServerSupabaseClient();
  }

  // Strictly scope lookup to businessId so one business cannot review another's prospect
  const { data: existing, error: fetchError } = await supabase
    .from("sales_prospects")
    .select("id, business_id, campaign_id, business_name, review_status, possible_duplicate_of")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (fetchError || !existing) {
    return {
      ok: false,
      error: "Prospect was not found inside the active business profile.",
    };
  }

  const nowIso = new Date().toISOString();
  let activityType: SalesActivityType;
  let activitySummary: string;
  let updateFields: Database["public"]["Tables"]["sales_prospects"]["Update"];

  if (input.decision === "approve") {
    updateFields = {
      review_status: "approved",
      reviewed_at: nowIso,
      reviewed_by: adminUserId,
      rejection_reason: null,
      duplicate_dismissed: existing.possible_duplicate_of ? true : false,
    };
    activityType = "prospect_approved";
    activitySummary = `Approved "${existing.business_name}" for downstream AI research and qualification.`;
  } else if (input.decision === "reject") {
    const cleanReason = sanitizeRejectionReason(input.rejectionReason);
    updateFields = {
      review_status: "rejected",
      reviewed_at: nowIso,
      reviewed_by: adminUserId,
      rejection_reason: cleanReason,
    };
    activityType = "prospect_rejected";
    activitySummary = cleanReason
      ? `Rejected "${existing.business_name}" during discovery review (${cleanReason}).`
      : `Rejected "${existing.business_name}" during discovery review.`;
  } else {
    updateFields = {
      duplicate_dismissed: true,
    };
    activityType = "duplicate_reviewed";
    activitySummary = `Marked duplicate warning for "${existing.business_name}" as intentionally separate.`;
  }

  const { error: updateError } = await supabase
    .from("sales_prospects")
    .update(updateFields)
    .eq("id", existing.id)
    .eq("business_id", existing.business_id);

  if (updateError) {
    return { ok: false, error: "Unable to save prospect review decision." };
  }

  await supabase.from("sales_activities").insert({
    business_id: existing.business_id,
    campaign_id: existing.campaign_id,
    prospect_id: existing.id,
    activity_type: activityType,
    summary: activitySummary,
    metadata: {
      previous_review_status: existing.review_status,
      decision: input.decision,
    } as unknown as JsonValue,
    created_by: adminUserId,
  });

  return { ok: true, updatedCount: 1 };
}

export async function performBulkApproveProspects(
  input: {
    prospectIds: string[];
    businessId: string;
    campaignId?: string | null;
  },
  deps?: {
    supabase?: SupabaseClient<Database>;
    adminUserId?: string;
  },
): Promise<ProspectReviewActionResult> {
  if (!UUID_REGEX.test(input.businessId)) {
    return { ok: false, error: "Invalid business identifier." };
  }

  const uniqueIds = Array.from(
    new Set(input.prospectIds.filter((id) => UUID_REGEX.test(id))),
  ).slice(0, 100);

  if (uniqueIds.length === 0) {
    return { ok: false, error: "Select at least one valid prospect to approve." };
  }

  if (input.campaignId && !UUID_REGEX.test(input.campaignId)) {
    return { ok: false, error: "Invalid campaign identifier." };
  }

  let supabase = deps?.supabase;
  let adminUserId = deps?.adminUserId;

  if (!supabase || !adminUserId) {
    const access = await verifySalesAgentAdminAccess();
    if (!access.ok) {
      return { ok: false, error: access.message };
    }
    adminUserId = access.user.id;
    supabase = await createServerSupabaseClient();
  }

  let selectQuery = supabase
    .from("sales_prospects")
    .select("id, business_id, campaign_id, business_name")
    .eq("business_id", input.businessId)
    .in("id", uniqueIds);

  if (input.campaignId) {
    selectQuery = selectQuery.eq("campaign_id", input.campaignId);
  }

  const { data: targets, error: targetErr } = await selectQuery;
  if (targetErr || !targets || targets.length === 0) {
    return {
      ok: false,
      error: "No matching prospects were found inside the selected business/campaign.",
    };
  }

  const verifiedIds = targets.map((t) => t.id);
  const nowIso = new Date().toISOString();

  const { error: updateErr } = await supabase
    .from("sales_prospects")
    .update({
      review_status: "approved",
      reviewed_at: nowIso,
      reviewed_by: adminUserId,
      rejection_reason: null,
      duplicate_dismissed: true,
    })
    .eq("business_id", input.businessId)
    .in("id", verifiedIds);

  if (updateErr) {
    return { ok: false, error: "Failed to approve selected prospects." };
  }

  await supabase.from("sales_activities").insert(
    targets.map((target) => ({
      business_id: target.business_id,
      campaign_id: target.campaign_id,
      prospect_id: target.id,
      activity_type: "prospect_approved" as const,
      summary: `Bulk approved "${target.business_name}" for downstream AI research.`,
      metadata: { decision: "bulk_approve" } as unknown as JsonValue,
      created_by: adminUserId,
    })),
  );

  return { ok: true, updatedCount: targets.length };
}

export async function reviewProspectAction(input: {
  prospectId: string;
  businessId: string;
  decision: ReviewDecisionAction;
  rejectionReason?: string | null;
}): Promise<ProspectReviewActionResult> {
  const result = await performReviewProspectDecision(input);
  if (result.ok) {
    revalidatePath("/prospects");
    revalidatePath("/discover");
    revalidatePath("/dashboard");
  }
  return result;
}

export async function bulkApproveProspectsAction(input: {
  prospectIds: string[];
  businessId: string;
  campaignId?: string | null;
}): Promise<ProspectReviewActionResult> {
  const result = await performBulkApproveProspects(input);
  if (result.ok) {
    revalidatePath("/prospects");
    revalidatePath("/discover");
    revalidatePath("/dashboard");
  }
  return result;
}
