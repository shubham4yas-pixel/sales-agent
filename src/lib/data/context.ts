import { cache } from "react";
import { cookies } from "next/headers";
import {
  requireSalesAgentSession,
  type AdminAccessCheckResult,
  type SalesAgentAdminUser,
} from "@/lib/auth/admin";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
} from "@/lib/auth/constants";
import {
  DEFAULT_PRIORITY_THRESHOLDS,
  DEFAULT_SCORING_WEIGHTS,
} from "@/lib/config/rubric";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  PriorityThresholds,
  SalesBusinessRecord,
  SalesCampaignRecord,
  SalesSettingsRecord,
  ScoringWeights,
} from "@/types/database";

export interface ResolvedWorkspaceContext {
  businesses: SalesBusinessRecord[];
  activeBusiness: SalesBusinessRecord | null;
  businessCampaigns: SalesCampaignRecord[];
  allCampaigns: SalesCampaignRecord[];
  activeCampaign: SalesCampaignRecord | null;
}

export interface LoadedAppContext extends ResolvedWorkspaceContext {
  access: AdminAccessCheckResult;
  adminUser: SalesAgentAdminUser | null;
  schemaError: string | null;
  globalSettings: {
    scoringWeights: ScoringWeights;
    priorityThresholds: PriorityThresholds;
    monthlyAiBudgetUsd: number;
    activeDiscoveryProvider: string;
  };
}

/**
 * Pure deterministic context resolver enforcing strict business-campaign isolation.
 * A `requestedCampaignId` belonging to another business is NEVER bound to `activeBusiness`.
 */
export function resolveBusinessAndCampaignSelection(params: {
  businesses: SalesBusinessRecord[];
  campaigns: SalesCampaignRecord[];
  requestedBusinessId?: string | null;
  requestedCampaignId?: string | null;
}): ResolvedWorkspaceContext {
  const {
    businesses,
    campaigns,
    requestedBusinessId = null,
    requestedCampaignId = null,
  } = params;

  const nonArchivedBusinesses = businesses.filter(
    (b) => b.status !== "archived",
  );
  const selectableBusinesses =
    nonArchivedBusinesses.length > 0 ? nonArchivedBusinesses : businesses;

  let activeBusiness: SalesBusinessRecord | null = null;
  if (requestedBusinessId) {
    activeBusiness =
      selectableBusinesses.find((b) => b.id === requestedBusinessId) ?? null;
  }
  if (!activeBusiness) {
    activeBusiness =
      selectableBusinesses.find((b) => b.status === "active") ??
      selectableBusinesses[0] ??
      null;
  }

  const businessCampaigns = activeBusiness
    ? campaigns.filter((c) => c.business_id === activeBusiness.id)
    : [];

  let activeCampaign: SalesCampaignRecord | null = null;
  if (requestedCampaignId && activeBusiness) {
    // Crucial isolation invariant: search ONLY within activeBusiness's own campaigns.
    activeCampaign =
      businessCampaigns.find((c) => c.id === requestedCampaignId) ?? null;
  }
  if (!activeCampaign && businessCampaigns.length > 0) {
    activeCampaign =
      businessCampaigns.find((c) => c.status === "active") ??
      businessCampaigns[0] ??
      null;
  }

  return {
    businesses,
    activeBusiness,
    businessCampaigns,
    allCampaigns: campaigns,
    activeCampaign,
  };
}

/**
 * Request-cached loader fetching authorized administrator context, business profiles,
 * and campaigns via authenticated Supabase SSR client + PostgreSQL RLS.
 */
export const getAppContext = cache(async (): Promise<LoadedAppContext> => {
  const access = await requireSalesAgentSession("/dashboard");

  const fallbackSettings = {
    scoringWeights: { ...DEFAULT_SCORING_WEIGHTS },
    priorityThresholds: { ...DEFAULT_PRIORITY_THRESHOLDS },
    monthlyAiBudgetUsd: 25,
    activeDiscoveryProvider: "manual",
  };

  if (!access.ok) {
    return {
      access,
      adminUser: access.user ?? null,
      schemaError: access.reason === "schema_not_ready" ? access.message : null,
      businesses: [],
      activeBusiness: null,
      businessCampaigns: [],
      allCampaigns: [],
      activeCampaign: null,
      globalSettings: fallbackSettings,
    };
  }

  const cookieStore = await cookies();
  const requestedBusinessId =
    cookieStore.get(ACTIVE_BUSINESS_COOKIE)?.value?.trim() || null;
  const requestedCampaignId =
    cookieStore.get(ACTIVE_CAMPAIGN_COOKIE)?.value?.trim() || null;

  const supabase = await createServerSupabaseClient();
  const [businessesRes, campaignsRes, settingsRes] = await Promise.all([
    supabase
      .from("sales_businesses")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("sales_campaigns")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("sales_settings")
      .select("*")
      .eq("scope_key", "global")
      .maybeSingle(),
  ]);

  const queryError =
    businessesRes.error ?? campaignsRes.error ?? settingsRes.error;

  if (queryError) {
    console.error("[data/context] Context query failed:", queryError.message);
    return {
      access,
      adminUser: access.user,
      schemaError:
        "Unable to query multi-business tables. Verify 001_sales_agent_standalone.sql has been executed.",
      businesses: [],
      activeBusiness: null,
      businessCampaigns: [],
      allCampaigns: [],
      activeCampaign: null,
      globalSettings: fallbackSettings,
    };
  }

  const businesses = (businessesRes.data ?? []) as SalesBusinessRecord[];
  const campaigns = (campaignsRes.data ?? []) as SalesCampaignRecord[];
  const settingsRow = settingsRes.data as SalesSettingsRecord | null;

  const resolved = resolveBusinessAndCampaignSelection({
    businesses,
    campaigns,
    requestedBusinessId,
    requestedCampaignId,
  });

  return {
    access,
    adminUser: access.user,
    schemaError: null,
    ...resolved,
    globalSettings: settingsRow
      ? {
          scoringWeights: settingsRow.scoring_weights,
          priorityThresholds: settingsRow.priority_thresholds,
          monthlyAiBudgetUsd: Number(settingsRow.monthly_ai_budget_usd ?? 25),
          activeDiscoveryProvider: settingsRow.active_discovery_provider,
        }
      : fallbackSettings,
  };
});
