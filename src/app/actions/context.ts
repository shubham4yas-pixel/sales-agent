"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
  getClearedCookieOptions,
  getContextCookieOptions,
} from "@/lib/auth/constants";
import { UUID_REGEX } from "@/lib/data/businesses";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SalesCampaignRecord } from "@/types/database";

export interface ContextActionResult {
  ok: boolean;
  message: string;
  businessId?: string | null;
  campaignId?: string | null;
}

export interface ContextSwitchDeps {
  verifyAdmin: () => Promise<{ ok: boolean; message: string }>;
  findBusiness: (businessId: string) => Promise<{ id: string } | null>;
  findDefaultCampaignForBusiness: (
    businessId: string,
  ) => Promise<{ id: string } | null>;
  findCampaign: (
    campaignId: string,
  ) => Promise<{ id: string; business_id: string } | null>;
  setCookies: (businessId: string, campaignId: string | null) => Promise<void>;
  revalidate: () => void;
}

export async function performSwitchActiveBusiness(
  rawBusinessId: unknown,
  deps: ContextSwitchDeps,
): Promise<ContextActionResult> {
  if (typeof rawBusinessId !== "string" || !UUID_REGEX.test(rawBusinessId.trim())) {
    return { ok: false, message: "Invalid business identifier." };
  }

  const admin = await deps.verifyAdmin();
  if (!admin.ok) {
    return { ok: false, message: admin.message };
  }

  const businessId = rawBusinessId.trim();
  const business = await deps.findBusiness(businessId);
  if (!business) {
    return {
      ok: false,
      message: "Business profile not found or inaccessible.",
    };
  }

  // Strictly bind campaign context to the newly selected business (or null).
  const defaultCampaign = await deps.findDefaultCampaignForBusiness(business.id);
  await deps.setCookies(business.id, defaultCampaign?.id ?? null);
  deps.revalidate();

  return {
    ok: true,
    message: "Active business profile updated.",
    businessId: business.id,
    campaignId: defaultCampaign?.id ?? null,
  };
}

export async function performSwitchActiveCampaign(
  params: {
    rawCampaignId: unknown;
    currentBusinessId: string | null;
    syncBusinessIfNeeded?: boolean;
  },
  deps: ContextSwitchDeps,
): Promise<ContextActionResult> {
  if (
    typeof params.rawCampaignId !== "string" ||
    !UUID_REGEX.test(params.rawCampaignId.trim())
  ) {
    return { ok: false, message: "Invalid campaign identifier." };
  }

  const admin = await deps.verifyAdmin();
  if (!admin.ok) {
    return { ok: false, message: admin.message };
  }

  const campaignId = params.rawCampaignId.trim();
  const campaign = await deps.findCampaign(campaignId);
  if (!campaign) {
    return {
      ok: false,
      message: "Campaign not found or inaccessible.",
    };
  }

  if (
    params.currentBusinessId &&
    campaign.business_id !== params.currentBusinessId &&
    !params.syncBusinessIfNeeded
  ) {
    return {
      ok: false,
      message:
        "Context isolation violation: selected campaign belongs to a different business profile.",
    };
  }

  await deps.setCookies(campaign.business_id, campaign.id);
  deps.revalidate();

  return {
    ok: true,
    message: "Active campaign updated.",
    businessId: campaign.business_id,
    campaignId: campaign.id,
  };
}

async function createSupabaseContextDeps(): Promise<ContextSwitchDeps> {
  const supabase = await createServerSupabaseClient();
  const cookieStore = await cookies();

  return {
    verifyAdmin: async () => {
      const check = await verifySalesAgentAdminAccess();
      return { ok: check.ok, message: check.ok ? "ok" : check.message };
    },
    findBusiness: async (businessId) => {
      const { data } = await supabase
        .from("sales_businesses")
        .select("id")
        .eq("id", businessId)
        .maybeSingle();
      return data ? { id: data.id } : null;
    },
    findDefaultCampaignForBusiness: async (businessId) => {
      const { data } = await supabase
        .from("sales_campaigns")
        .select("id, status")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false });
      const rows = (data ?? []) as Pick<SalesCampaignRecord, "id" | "status">[];
      const preferred = rows.find((c) => c.status === "active") ?? rows[0];
      return preferred ? { id: preferred.id } : null;
    },
    findCampaign: async (campaignId) => {
      const { data } = await supabase
        .from("sales_campaigns")
        .select("id, business_id")
        .eq("id", campaignId)
        .maybeSingle();
      return data ? { id: data.id, business_id: data.business_id } : null;
    },
    setCookies: async (businessId, campaignId) => {
      const opts = getContextCookieOptions();
      cookieStore.set(ACTIVE_BUSINESS_COOKIE, businessId, opts);
      if (campaignId) {
        cookieStore.set(ACTIVE_CAMPAIGN_COOKIE, campaignId, opts);
      } else {
        cookieStore.set(ACTIVE_CAMPAIGN_COOKIE, "", getClearedCookieOptions());
      }
    },
    revalidate: () => {
      revalidatePath("/", "layout");
    },
  };
}

export async function switchActiveBusinessAction(
  businessId: unknown,
): Promise<ContextActionResult> {
  const deps = await createSupabaseContextDeps();
  return performSwitchActiveBusiness(businessId, deps);
}

export async function switchActiveCampaignAction(
  campaignId: unknown,
  options?: { syncBusinessIfNeeded?: boolean },
): Promise<ContextActionResult> {
  const deps = await createSupabaseContextDeps();
  const cookieStore = await cookies();
  const currentBusinessId =
    cookieStore.get(ACTIVE_BUSINESS_COOKIE)?.value?.trim() || null;

  return performSwitchActiveCampaign(
    {
      rawCampaignId: campaignId,
      currentBusinessId,
      syncBusinessIfNeeded: Boolean(options?.syncBusinessIfNeeded),
    },
    deps,
  );
}
