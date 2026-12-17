import {
  verifySalesAgentAdminAccess,
  type AdminAccessCheckResult,
} from "@/lib/auth/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  SalesBusinessRecord,
  SalesBusinessStatus,
  SalesCampaignRecord,
} from "@/types/database";

export const VALID_BUSINESS_STATUSES: ReadonlySet<SalesBusinessStatus> =
  new Set(["draft", "active", "paused", "archived"]);

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const MAX_BUSINESS_SHORT_TEXT = 160;
export const MAX_BUSINESS_URL_LENGTH = 500;
export const MAX_BUSINESS_LONG_TEXT = 4000;
export const MAX_BUSINESS_LIST_ITEMS = 50;
export const MAX_BUSINESS_ITEM_LENGTH = 160;

export interface BusinessInputPayload {
  name: string;
  description: string;
  website_url: string | null;
  industry: string;
  products_services: string;
  target_customers: string;
  value_propositions: string;
  pricing_summary: string;
  unique_selling_points: string;
  positioning: string;
  supported_countries: string[];
  target_industries: string[];
  ideal_customer_profile: string;
  sales_instructions: string;
  verified_capabilities: string[];
  status: SalesBusinessStatus;
}

export function slugifyBusinessName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  return base || "business";
}

export function parseLineOrCommaList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter((item) => item.length > 0);
  }
  if (typeof raw !== "string") return [];
  return raw
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function parseLineList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter((item) => item.length > 0);
  }
  if (typeof raw !== "string") return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function sanitizeOptionalWebsiteUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const candidate =
      trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? trimmed
        : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validateBusinessInput(
  raw: Record<string, unknown>,
): { ok: true; data: BusinessInputPayload } | { ok: false; message: string } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 2 || name.length > 140) {
    return {
      ok: false,
      message: "Business name must be between 2 and 140 characters.",
    };
  }

  const websiteRaw =
    typeof raw.website_url === "string" ? raw.website_url.trim() : "";
  if (websiteRaw.length > MAX_BUSINESS_URL_LENGTH) {
    return {
      ok: false,
      message: `Website URL must be ${MAX_BUSINESS_URL_LENGTH} characters or fewer.`,
    };
  }
  const websiteUrl = sanitizeOptionalWebsiteUrl(websiteRaw);
  if (websiteRaw.length > 0 && !websiteUrl) {
    return {
      ok: false,
      message: "Website URL must be a valid http:// or https:// address.",
    };
  }

  const rawStatus =
    typeof raw.status === "string"
      ? (raw.status.trim() as SalesBusinessStatus)
      : "active";
  if (!VALID_BUSINESS_STATUSES.has(rawStatus)) {
    return { ok: false, message: "Invalid business profile status." };
  }

  const industry = typeof raw.industry === "string" ? raw.industry.trim() : "";
  if (industry.length > MAX_BUSINESS_SHORT_TEXT) {
    return {
      ok: false,
      message: `Industry must be ${MAX_BUSINESS_SHORT_TEXT} characters or fewer.`,
    };
  }

  const boundedTextFields = [
    ["Description", raw.description],
    ["Products & services", raw.products_services],
    ["Target customers", raw.target_customers],
    ["Value propositions", raw.value_propositions],
    ["Pricing summary", raw.pricing_summary],
    ["Unique selling points", raw.unique_selling_points],
    ["Positioning", raw.positioning],
    ["Ideal customer profile", raw.ideal_customer_profile],
    ["Sales instructions", raw.sales_instructions],
  ] as const;

  for (const [label, value] of boundedTextFields) {
    if (typeof value === "string" && value.trim().length > MAX_BUSINESS_LONG_TEXT) {
      return {
        ok: false,
        message: `${label} must be ${MAX_BUSINESS_LONG_TEXT} characters or fewer.`,
      };
    }
  }

  const supportedCountries = parseLineOrCommaList(raw.supported_countries);
  const targetIndustries = parseLineOrCommaList(raw.target_industries);
  const verifiedCapabilities = parseLineList(raw.verified_capabilities);

  for (const [label, items] of [
    ["Supported countries", supportedCountries],
    ["Target industries", targetIndustries],
    ["Verified capabilities", verifiedCapabilities],
  ] as const) {
    if (items.length > MAX_BUSINESS_LIST_ITEMS) {
      return {
        ok: false,
        message: `${label} can include at most ${MAX_BUSINESS_LIST_ITEMS} items.`,
      };
    }
    if (items.some((item) => item.length > MAX_BUSINESS_ITEM_LENGTH)) {
      return {
        ok: false,
        message: `Each entry in ${label.toLowerCase()} must be ${MAX_BUSINESS_ITEM_LENGTH} characters or fewer.`,
      };
    }
  }

  return {
    ok: true,
    data: {
      name,
      description:
        typeof raw.description === "string" ? raw.description.trim() : "",
      website_url: websiteUrl,
      industry,
      products_services:
        typeof raw.products_services === "string"
          ? raw.products_services.trim()
          : "",
      target_customers:
        typeof raw.target_customers === "string"
          ? raw.target_customers.trim()
          : "",
      value_propositions:
        typeof raw.value_propositions === "string"
          ? raw.value_propositions.trim()
          : "",
      pricing_summary:
        typeof raw.pricing_summary === "string"
          ? raw.pricing_summary.trim()
          : "",
      unique_selling_points:
        typeof raw.unique_selling_points === "string"
          ? raw.unique_selling_points.trim()
          : "",
      positioning:
        typeof raw.positioning === "string" ? raw.positioning.trim() : "",
      supported_countries:
        supportedCountries.length > 0 ? supportedCountries : ["India"],
      target_industries: targetIndustries,
      ideal_customer_profile:
        typeof raw.ideal_customer_profile === "string"
          ? raw.ideal_customer_profile.trim()
          : "",
      sales_instructions:
        typeof raw.sales_instructions === "string"
          ? raw.sales_instructions.trim()
          : "",
      verified_capabilities: verifiedCapabilities,
      status: rawStatus,
    },
  };
}

export async function getBusinessDetail(
  businessId: string,
  deps?: {
    verifyAdmin?: () => Promise<AdminAccessCheckResult>;
    fetchDetail?: (
      id: string,
    ) => Promise<{
      business: SalesBusinessRecord | null;
      campaigns: SalesCampaignRecord[];
      error: string | null;
    }>;
  },
): Promise<{
  business: SalesBusinessRecord | null;
  campaigns: SalesCampaignRecord[];
  error: string | null;
}> {
  const access = await (deps?.verifyAdmin ?? verifySalesAgentAdminAccess)();
  if (!access.ok) {
    return { business: null, campaigns: [], error: access.message };
  }

  if (!UUID_REGEX.test(businessId)) {
    return { business: null, campaigns: [], error: "Invalid business ID." };
  }

  if (deps?.fetchDetail) {
    return deps.fetchDetail(businessId);
  }

  const supabase = await createServerSupabaseClient();
  const [businessRes, campaignsRes] = await Promise.all([
    supabase
      .from("sales_businesses")
      .select("*")
      .eq("id", businessId)
      .maybeSingle(),
    supabase
      .from("sales_campaigns")
      .select("*")
      .eq("business_id", businessId)
      .order("created_at", { ascending: false }),
  ]);

  if (businessRes.error || campaignsRes.error) {
    console.error(
      "[data/businesses] Failed to load business detail:",
      businessRes.error?.message ?? campaignsRes.error?.message,
    );
    return {
      business: null,
      campaigns: [],
      error: "Unable to load business profile.",
    };
  }

  return {
    business: (businessRes.data as SalesBusinessRecord | null) ?? null,
    campaigns: (campaignsRes.data ?? []) as SalesCampaignRecord[],
    error: null,
  };
}
