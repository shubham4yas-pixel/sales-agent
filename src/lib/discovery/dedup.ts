import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { parseHttpOrHttpsUrl } from "./ssrf-guard";

const LEGAL_SUFFIX_WORDS = new Set([
  "pvt",
  "private",
  "ltd",
  "limited",
  "llp",
  "inc",
  "incorporated",
  "llc",
  "corp",
  "corporation",
  "co",
  "company",
  "india",
]);

export function normalizeDomain(rawUrlOrDomain: string | null | undefined): string | null {
  if (!rawUrlOrDomain) return null;
  const parsed = parseHttpOrHttpsUrl(rawUrlOrDomain);
  if (!parsed) return null;
  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host || !host.includes(".")) return null;
  return host.replace(/^www\./, "");
}

export function normalizeBusinessName(rawName: string | null | undefined): string {
  if (!rawName) return "";
  return rawName
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeBusinessNameCore(rawName: string | null | undefined): string {
  const normalized = normalizeBusinessName(rawName);
  if (!normalized) return "";
  const tokens = normalized.split(/\s+/).filter((token) => !LEGAL_SUFFIX_WORDS.has(token));
  return tokens.join(" ") || normalized;
}

export interface DuplicateMatchResult {
  matchedProspectId: string | null;
  matchedReason: "domain" | "name" | null;
}

export interface ExistingProspectLookupRow {
  id: string;
  business_name: string;
  normalized_name: string;
  normalized_domain: string | null;
  country: string | null;
}

/**
 * Pure duplicate matcher scoped exclusively to records belonging to the SAME `business_id`.
 * Never merges automatically; returns the matched prospect ID so the UI can highlight and let
 * the human reviewer decide whether to keep or reject.
 */
export function matchDuplicateProspectInList(
  candidate: {
    normalizedDomain: string | null;
    normalizedName: string;
    country: string | null;
  },
  existingRecords: ExistingProspectLookupRow[],
): DuplicateMatchResult {
  if (candidate.normalizedDomain) {
    const domainHit = existingRecords.find(
      (record) =>
        record.normalized_domain !== null &&
        record.normalized_domain === candidate.normalizedDomain,
    );
    if (domainHit) {
      return {
        matchedProspectId: domainHit.id,
        matchedReason: "domain",
      };
    }
  }

  const candidateCoreName = normalizeBusinessNameCore(candidate.normalizedName);
  if (candidate.normalizedName) {
    const nameHit = existingRecords.find((record) => {
      if (record.normalized_name === candidate.normalizedName) {
        return true;
      }
      const existingCore = normalizeBusinessNameCore(record.normalized_name);
      if (!candidateCoreName || existingCore !== candidateCoreName) {
        return false;
      }
      if (candidate.country && record.country) {
        return (
          candidate.country.trim().toLowerCase() === record.country.trim().toLowerCase()
        );
      }
      return true;
    });

    if (nameHit) {
      return {
        matchedProspectId: nameHit.id,
        matchedReason: "name",
      };
    }
  }

  return {
    matchedProspectId: null,
    matchedReason: null,
  };
}

/**
 * Queries existing prospects strictly filtered by `business_id` to detect likely duplicates
 * without ever matching across business profiles.
 */
export async function findDuplicateProspectForBusiness(
  supabase: SupabaseClient<Database>,
  businessId: string,
  candidate: {
    normalizedDomain: string | null;
    normalizedName: string;
    country: string | null;
  },
): Promise<DuplicateMatchResult> {
  if (candidate.normalizedDomain) {
    const { data: domainMatches } = await supabase
      .from("sales_prospects")
      .select("id, business_name, normalized_name, normalized_domain, country")
      .eq("business_id", businessId)
      .eq("normalized_domain", candidate.normalizedDomain)
      .limit(1);

    if (domainMatches && domainMatches.length > 0) {
      return {
        matchedProspectId: domainMatches[0].id,
        matchedReason: "domain",
      };
    }
  }

  if (candidate.normalizedName) {
    const { data: exactNameMatches } = await supabase
      .from("sales_prospects")
      .select("id, business_name, normalized_name, normalized_domain, country")
      .eq("business_id", businessId)
      .eq("normalized_name", candidate.normalizedName)
      .limit(5);

    if (exactNameMatches && exactNameMatches.length > 0) {
      const result = matchDuplicateProspectInList(candidate, exactNameMatches);
      if (result.matchedProspectId) {
        return result;
      }
    }
  }

  return {
    matchedProspectId: null,
    matchedReason: null,
  };
}
