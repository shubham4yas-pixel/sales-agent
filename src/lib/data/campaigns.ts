import {
  verifySalesAgentAdminAccess,
  type AdminAccessCheckResult,
} from "@/lib/auth/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  SalesBusinessRecord,
  SalesCampaignRecord,
  SalesCampaignStatus,
} from "@/types/database";
import { parseLineOrCommaList, UUID_REGEX } from "./businesses";

export const VALID_CAMPAIGN_STATUSES: ReadonlySet<SalesCampaignStatus> =
  new Set(["draft", "active", "paused", "completed", "archived"]);

export const MAX_CAMPAIGN_SHORT_TEXT = 160;
export const MAX_CAMPAIGN_LONG_TEXT = 4000;
export const MAX_CAMPAIGN_KEYWORDS = 50;
export const MAX_CAMPAIGN_KEYWORD_LENGTH = 100;

export interface CampaignInputPayload {
  business_id: string;
  name: string;
  objective: string;
  target_country: string | null;
  target_location: string | null;
  target_industry: string | null;
  target_business_type: string | null;
  search_keywords: string[];
  ideal_customer_profile: string;
  qualification_criteria: string;
  outreach_strategy: string;
  status: SalesCampaignStatus;
  notes: string | null;
}

export function validateCampaignInput(
  raw: Record<string, unknown>,
): { ok: true; data: CampaignInputPayload } | { ok: false; message: string } {
  const businessId =
    typeof raw.business_id === "string" ? raw.business_id.trim() : "";
  if (!UUID_REGEX.test(businessId)) {
    return {
      ok: false,
      message: "Every campaign must belong to a valid business profile.",
    };
  }

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 2 || name.length > 140) {
    return {
      ok: false,
      message: "Campaign name must be between 2 and 140 characters.",
    };
  }

  const status =
    typeof raw.status === "string"
      ? (raw.status.trim() as SalesCampaignStatus)
      : "draft";
  if (!VALID_CAMPAIGN_STATUSES.has(status)) {
    return { ok: false, message: "Invalid campaign status." };
  }

  const optionalText = (val: unknown): string | null => {
    if (typeof val !== "string") return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  for (const [label, value] of [
    ["Target country", raw.target_country],
    ["Target location", raw.target_location],
    ["Target industry", raw.target_industry],
    ["Target business type", raw.target_business_type],
  ] as const) {
    if (typeof value === "string" && value.trim().length > MAX_CAMPAIGN_SHORT_TEXT) {
      return {
        ok: false,
        message: `${label} must be ${MAX_CAMPAIGN_SHORT_TEXT} characters or fewer.`,
      };
    }
  }

  for (const [label, value] of [
    ["Objective", raw.objective],
    ["Ideal customer profile", raw.ideal_customer_profile],
    ["Qualification criteria", raw.qualification_criteria],
    ["Outreach strategy", raw.outreach_strategy],
    ["Notes", raw.notes],
  ] as const) {
    if (typeof value === "string" && value.trim().length > MAX_CAMPAIGN_LONG_TEXT) {
      return {
        ok: false,
        message: `${label} must be ${MAX_CAMPAIGN_LONG_TEXT} characters or fewer.`,
      };
    }
  }

  const searchKeywords = parseLineOrCommaList(raw.search_keywords);
  if (searchKeywords.length > MAX_CAMPAIGN_KEYWORDS) {
    return {
      ok: false,
      message: `Search keywords can include at most ${MAX_CAMPAIGN_KEYWORDS} entries.`,
    };
  }
  if (searchKeywords.some((kw) => kw.length > MAX_CAMPAIGN_KEYWORD_LENGTH)) {
    return {
      ok: false,
      message: `Each search keyword must be ${MAX_CAMPAIGN_KEYWORD_LENGTH} characters or fewer.`,
    };
  }

  return {
    ok: true,
    data: {
      business_id: businessId,
      name,
      objective:
        typeof raw.objective === "string" ? raw.objective.trim() : "",
      target_country: optionalText(raw.target_country),
      target_location: optionalText(raw.target_location),
      target_industry: optionalText(raw.target_industry),
      target_business_type: optionalText(raw.target_business_type),
      search_keywords: searchKeywords,
      ideal_customer_profile:
        typeof raw.ideal_customer_profile === "string"
          ? raw.ideal_customer_profile.trim()
          : "",
      qualification_criteria:
        typeof raw.qualification_criteria === "string"
          ? raw.qualification_criteria.trim()
          : "",
      outreach_strategy:
        typeof raw.outreach_strategy === "string"
          ? raw.outreach_strategy.trim()
          : "",
      status,
      notes: optionalText(raw.notes),
    },
  };
}

export async function getCampaignDetail(
  campaignId: string,
  deps?: {
    verifyAdmin?: () => Promise<AdminAccessCheckResult>;
    fetchDetail?: (
      id: string,
    ) => Promise<{
      campaign: SalesCampaignRecord | null;
      business: SalesBusinessRecord | null;
      error: string | null;
    }>;
  },
): Promise<{
  campaign: SalesCampaignRecord | null;
  business: SalesBusinessRecord | null;
  error: string | null;
}> {
  const access = await (deps?.verifyAdmin ?? verifySalesAgentAdminAccess)();
  if (!access.ok) {
    return { campaign: null, business: null, error: access.message };
  }

  if (!UUID_REGEX.test(campaignId)) {
    return { campaign: null, business: null, error: "Invalid campaign ID." };
  }

  if (deps?.fetchDetail) {
    return deps.fetchDetail(campaignId);
  }

  const supabase = await createServerSupabaseClient();
  const { data: campaign, error: campaignError } = await supabase
    .from("sales_campaigns")
    .select("*")
    .eq("id", campaignId)
    .maybeSingle();

  if (campaignError || !campaign) {
    if (campaignError) {
      console.error(
        "[data/campaigns] Failed to load campaign:",
        campaignError.message,
      );
    }
    return {
      campaign: null,
      business: null,
      error: campaignError ? "Unable to load campaign." : null,
    };
  }

  const typedCampaign = campaign as SalesCampaignRecord;
  const { data: business, error: businessError } = await supabase
    .from("sales_businesses")
    .select("*")
    .eq("id", typedCampaign.business_id)
    .maybeSingle();

  if (businessError) {
    console.error(
      "[data/campaigns] Failed to load parent business:",
      businessError.message,
    );
    return {
      campaign: typedCampaign,
      business: null,
      error: "Unable to load associated business profile.",
    };
  }

  return {
    campaign: typedCampaign,
    business: (business as SalesBusinessRecord | null) ?? null,
    error: null,
  };
}
