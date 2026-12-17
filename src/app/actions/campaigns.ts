"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
  getContextCookieOptions,
} from "@/lib/auth/constants";
import { UUID_REGEX } from "@/lib/data/businesses";
import {
  VALID_CAMPAIGN_STATUSES,
  validateCampaignInput,
  type CampaignInputPayload,
} from "@/lib/data/campaigns";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SalesCampaignRecord, SalesCampaignStatus } from "@/types/database";

export interface CampaignActionResult {
  ok: boolean;
  message: string;
  campaign?: SalesCampaignRecord;
}

export async function performCreateCampaign(
  rawInput: Record<string, unknown>,
  deps: {
    verifyAdmin: () => Promise<{ ok: boolean; userId?: string; message: string }>;
    verifyBusinessExists: (businessId: string) => Promise<boolean>;
    insertCampaign: (
      payload: CampaignInputPayload & {
        provider: "manual";
        created_by: string | null;
      },
    ) => Promise<{ data: SalesCampaignRecord | null; error: string | null }>;
    activateContext?: (businessId: string, campaignId: string) => Promise<void>;
    revalidate?: () => void;
  },
): Promise<CampaignActionResult> {
  const auth = await deps.verifyAdmin();
  if (!auth.ok) {
    return { ok: false, message: auth.message };
  }

  const parsed = validateCampaignInput(rawInput);
  if (!parsed.ok) {
    return { ok: false, message: parsed.message };
  }

  const businessExists = await deps.verifyBusinessExists(parsed.data.business_id);
  if (!businessExists) {
    return {
      ok: false,
      message:
        "Selected business profile does not exist or cannot be accessed.",
    };
  }

  const { data, error } = await deps.insertCampaign({
    ...parsed.data,
    provider: "manual",
    created_by: auth.userId ?? null,
  });

  if (error || !data) {
    if (error) {
      console.error("[actions/campaigns] Create failed:", error);
    }
    return {
      ok: false,
      message: "Unable to create campaign. Please try again.",
    };
  }

  if (deps.activateContext) {
    await deps.activateContext(data.business_id, data.id);
  }
  deps.revalidate?.();

  return {
    ok: true,
    message: `Campaign "${data.name}" created under its business profile.`,
    campaign: data,
  };
}

export async function createCampaignAction(
  rawInput: Record<string, unknown>,
): Promise<CampaignActionResult> {
  const supabase = await createServerSupabaseClient();
  const cookieStore = await cookies();

  return performCreateCampaign(rawInput, {
    verifyAdmin: async () => {
      const check = await verifySalesAgentAdminAccess();
      return check.ok
        ? { ok: true, userId: check.user.id, message: "ok" }
        : { ok: false, message: check.message };
    },
    verifyBusinessExists: async (businessId) => {
      const { data } = await supabase
        .from("sales_businesses")
        .select("id")
        .eq("id", businessId)
        .maybeSingle();
      return Boolean(data);
    },
    insertCampaign: async (payload) => {
      const { data, error } = await supabase
        .from("sales_campaigns")
        .insert(payload)
        .select("*")
        .single();
      return {
        data: (data as SalesCampaignRecord | null) ?? null,
        error: error ? error.message : null,
      };
    },
    activateContext: async (businessId, campaignId) => {
      const opts = getContextCookieOptions();
      cookieStore.set(ACTIVE_BUSINESS_COOKIE, businessId, opts);
      cookieStore.set(ACTIVE_CAMPAIGN_COOKIE, campaignId, opts);
    },
    revalidate: () => {
      revalidatePath("/", "layout");
      revalidatePath("/campaigns");
      revalidatePath("/dashboard");
    },
  });
}

export async function updateCampaignAction(
  campaignId: unknown,
  rawInput: Record<string, unknown>,
): Promise<CampaignActionResult> {
  if (typeof campaignId !== "string" || !UUID_REGEX.test(campaignId.trim())) {
    return { ok: false, message: "Invalid campaign identifier." };
  }

  const check = await verifySalesAgentAdminAccess();
  if (!check.ok) {
    return { ok: false, message: check.message };
  }

  const supabase = await createServerSupabaseClient();
  const { data: existing } = await supabase
    .from("sales_campaigns")
    .select("id, business_id")
    .eq("id", campaignId.trim())
    .maybeSingle();

  if (!existing) {
    return { ok: false, message: "Campaign not found." };
  }

  // Enforce strict context separation: a campaign cannot silently hop to another business.
  const parsed = validateCampaignInput({
    ...rawInput,
    business_id: existing.business_id,
  });
  if (!parsed.ok) {
    return { ok: false, message: parsed.message };
  }

  const { business_id: _ignoredBusinessId, ...updatableFields } = parsed.data;
  void _ignoredBusinessId;

  const { data, error } = await supabase
    .from("sales_campaigns")
    .update(updatableFields)
    .eq("id", existing.id)
    .select("*")
    .single();

  if (error || !data) {
    if (error) {
      console.error("[actions/campaigns] Update failed:", error.message);
    }
    return {
      ok: false,
      message: "Unable to save campaign changes. Please try again.",
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${existing.id}`);
  revalidatePath(`/businesses/${existing.business_id}`);

  return {
    ok: true,
    message: "Campaign updated.",
    campaign: data as SalesCampaignRecord,
  };
}

export async function updateCampaignStatusAction(
  campaignId: unknown,
  status: unknown,
): Promise<CampaignActionResult> {
  if (typeof campaignId !== "string" || !UUID_REGEX.test(campaignId.trim())) {
    return { ok: false, message: "Invalid campaign identifier." };
  }
  if (
    typeof status !== "string" ||
    !VALID_CAMPAIGN_STATUSES.has(status as SalesCampaignStatus)
  ) {
    return { ok: false, message: "Invalid campaign status." };
  }

  const check = await verifySalesAgentAdminAccess();
  if (!check.ok) {
    return { ok: false, message: check.message };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("sales_campaigns")
    .update({ status: status as SalesCampaignStatus })
    .eq("id", campaignId.trim())
    .select("*")
    .maybeSingle();

  if (error || !data) {
    if (error) {
      console.error("[actions/campaigns] Status update failed:", error.message);
    }
    return {
      ok: false,
      message: "Unable to update campaign status. Please try again.",
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${campaignId.trim()}`);

  return {
    ok: true,
    message: `Campaign status updated to ${status}.`,
    campaign: data as SalesCampaignRecord,
  };
}
