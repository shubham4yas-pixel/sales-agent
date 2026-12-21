import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  JsonValue,
  SalesPipelineStage,
  SalesPriorityTier,
  SalesProspectRecord,
  SalesProspectReviewStatus,
} from "@/types/database";
import {
  UUID_REGEX,
  type ProspectQueueFilter,
  type ProspectReviewCounts,
} from "@/lib/discovery/types";

export interface ProspectQueueItem {
  id: string;
  business_id: string;
  campaign_id: string;
  discovery_job_id: string | null;
  business_name: string;
  website_url: string | null;
  normalized_domain: string | null;
  industry: string | null;
  business_type: string | null;
  country: string | null;
  location: string | null;
  company_size: string | null;
  description: string | null;
  products_services: string | null;
  public_email: string | null;
  public_phone: string | null;
  social_profiles: Record<string, string>;
  whatsapp_detected: boolean;
  whatsapp_signals: string[];
  widget_vendors: string[];
  pipeline_stage: SalesPipelineStage;
  priority: SalesPriorityTier;
  latest_score: number | null;
  source: string;
  source_url: string | null;
  discovered_at: string;
  review_status: SalesProspectReviewStatus;
  reviewed_at: string | null;
  rejection_reason: string | null;
  possible_duplicate_of: string | null;
  duplicate_dismissed: boolean;
  duplicate_target_name: string | null;
  duplicate_target_domain: string | null;
  extraction_method: string | null;
  fetch_error: string | null;
  source_evidence: string | null;
}

function asStringMap(raw: JsonValue): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "string" && val.trim()) {
      result[key] = val.trim();
    }
  }
  return result;
}

function parseChannelSignals(raw: JsonValue): {
  whatsapp_detected: boolean;
  whatsapp_signals: string[];
  widget_vendors: string[];
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { whatsapp_detected: false, whatsapp_signals: [], widget_vendors: [] };
  }
  const obj = raw as Record<string, unknown>;
  return {
    whatsapp_detected: Boolean(obj.whatsapp_detected),
    whatsapp_signals: Array.isArray(obj.whatsapp_signals)
      ? obj.whatsapp_signals.filter((s): s is string => typeof s === "string")
      : [],
    widget_vendors: Array.isArray(obj.widget_vendors)
      ? obj.widget_vendors.filter((s): s is string => typeof s === "string")
      : [],
  };
}

function parseDiscoveryMetadataSummary(raw: JsonValue): {
  extraction_method: string | null;
  fetch_error: string | null;
  source_evidence: string | null;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { extraction_method: null, fetch_error: null, source_evidence: null };
  }
  const obj = raw as Record<string, unknown>;
  return {
    extraction_method:
      typeof obj.extraction_method === "string" ? obj.extraction_method : null,
    fetch_error: typeof obj.fetch_error === "string" ? obj.fetch_error : null,
    source_evidence: typeof obj.source_evidence === "string" ? obj.source_evidence : null,
  };
}

export async function listProspectsForReview(
  supabase: SupabaseClient<Database>,
  input: {
    businessId: string;
    campaignId?: string | null;
    filter?: ProspectQueueFilter;
    search?: string;
    industry?: string;
    limit?: number;
  },
): Promise<{
  items: ProspectQueueItem[];
  counts: ProspectReviewCounts;
  industries: string[];
}> {
  const emptyCounts: ProspectReviewCounts = {
    all: 0,
    pending_review: 0,
    approved: 0,
    rejected: 0,
    duplicates: 0,
  };

  if (!UUID_REGEX.test(input.businessId)) {
    return { items: [], counts: emptyCounts, industries: [] };
  }

  let query = supabase
    .from("sales_prospects")
    .select("*")
    .eq("business_id", input.businessId)
    .order("discovered_at", { ascending: false })
    .limit(input.limit ?? 250);

  if (input.campaignId && UUID_REGEX.test(input.campaignId)) {
    query = query.eq("campaign_id", input.campaignId);
  }

  const { data: rows, error } = await query;
  if (error || !rows) {
    return { items: [], counts: emptyCounts, industries: [] };
  }

  const typedRows = rows as SalesProspectRecord[];
  const industries = Array.from(
    new Set(
      typedRows
        .map((r) => r.industry?.trim())
        .filter((ind): ind is string => Boolean(ind)),
    ),
  ).sort((a, b) => a.localeCompare(b));
  const counts: ProspectReviewCounts = {
    all: typedRows.length,
    pending_review: typedRows.filter((r) => r.review_status === "pending_review").length,
    approved: typedRows.filter((r) => r.review_status === "approved").length,
    rejected: typedRows.filter((r) => r.review_status === "rejected").length,
    duplicates: typedRows.filter(
      (r) => r.possible_duplicate_of !== null && !r.duplicate_dismissed,
    ).length,
  };

  // Resolve same-business duplicate references so the reviewer sees what record matched
  const dupIds = Array.from(
    new Set(
      typedRows
        .map((row) => row.possible_duplicate_of)
        .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id)),
    ),
  );

  const dupLookup = new Map<string, { business_name: string; normalized_domain: string | null }>();
  if (dupIds.length > 0) {
    const { data: dupRows } = await supabase
      .from("sales_prospects")
      .select("id, business_name, normalized_domain")
      .eq("business_id", input.businessId)
      .in("id", dupIds);

    for (const d of dupRows ?? []) {
      dupLookup.set(d.id, {
        business_name: d.business_name,
        normalized_domain: d.normalized_domain,
      });
    }
  }

  const activeFilter = input.filter ?? "pending_review";
  const searchTerm = input.search?.trim().toLowerCase() ?? "";
  const industryFilter = input.industry?.trim().toLowerCase() ?? "";

  const filtered = typedRows.filter((row) => {
    if (industryFilter && (row.industry ?? "").trim().toLowerCase() !== industryFilter) {
      return false;
    }
    if (activeFilter === "pending_review" && row.review_status !== "pending_review") {
      return false;
    }
    if (activeFilter === "approved" && row.review_status !== "approved") {
      return false;
    }
    if (activeFilter === "rejected" && row.review_status !== "rejected") {
      return false;
    }
    if (
      activeFilter === "duplicates" &&
      (row.possible_duplicate_of === null || row.duplicate_dismissed)
    ) {
      return false;
    }

    if (searchTerm) {
      const haystack = [
        row.business_name,
        row.normalized_domain ?? "",
        row.industry ?? "",
        row.location ?? "",
        row.country ?? "",
        row.source,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(searchTerm);
    }

    return true;
  });

  const items: ProspectQueueItem[] = filtered.map((row) => {
    const signals = parseChannelSignals(row.channel_signals);
    const meta = parseDiscoveryMetadataSummary(row.discovery_metadata);
    const dupTarget = row.possible_duplicate_of
      ? dupLookup.get(row.possible_duplicate_of)
      : undefined;

    return {
      id: row.id,
      business_id: row.business_id,
      campaign_id: row.campaign_id,
      discovery_job_id: row.discovery_job_id,
      business_name: row.business_name,
      website_url: row.website_url,
      normalized_domain: row.normalized_domain,
      industry: row.industry,
      business_type: row.business_type,
      country: row.country,
      location: row.location,
      company_size: row.company_size,
      description: row.description,
      products_services: row.products_services,
      public_email: row.public_email,
      public_phone: row.public_phone,
      social_profiles: asStringMap(row.social_profiles),
      whatsapp_detected: signals.whatsapp_detected,
      whatsapp_signals: signals.whatsapp_signals,
      widget_vendors: signals.widget_vendors,
      pipeline_stage: row.pipeline_stage,
      priority: row.priority,
      latest_score: row.latest_score,
      source: row.source,
      source_url: row.source_url,
      discovered_at: row.discovered_at,
      review_status: row.review_status,
      reviewed_at: row.reviewed_at,
      rejection_reason: row.rejection_reason,
      possible_duplicate_of: row.possible_duplicate_of,
      duplicate_dismissed: row.duplicate_dismissed,
      duplicate_target_name: dupTarget?.business_name ?? null,
      duplicate_target_domain: dupTarget?.normalized_domain ?? null,
      extraction_method: meta.extraction_method,
      fetch_error: meta.fetch_error,
      source_evidence: meta.source_evidence,
    };
  });

  return { items, counts, industries };
}
