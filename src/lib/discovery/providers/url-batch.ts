import { normalizeBusinessName, normalizeDomain } from "../dedup";
import { parseHttpOrHttpsUrl } from "../ssrf-guard";
import type { DiscoveryCandidate } from "../types";

const MAX_URL_BATCH_LINES = 100;

export interface ManualProspectInput {
  businessName: string;
  websiteUrl?: string | null;
  industry?: string | null;
  country?: string | null;
  location?: string | null;
  description?: string | null;
  publicEmail?: string | null;
  publicPhone?: string | null;
  sourceUrl?: string | null;
}

export interface UrlBatchParseResult {
  candidates: DiscoveryCandidate[];
  warnings: string[];
}

export function buildManualCandidate(input: ManualProspectInput): DiscoveryCandidate {
  const cleanName = input.businessName.trim();
  const parsedWebsite = input.websiteUrl ? parseHttpOrHttpsUrl(input.websiteUrl) : null;
  const website = parsedWebsite ? parsedWebsite.toString() : null;
  const domain = website ? normalizeDomain(website) : null;

  if (!cleanName && !domain) {
    throw new Error("Provide a business name or a valid website URL.");
  }

  const resolvedName =
    cleanName ||
    (domain
      ? domain.split(".")[0].charAt(0).toUpperCase() + domain.split(".")[0].slice(1)
      : "Unknown Business");

  const country = input.country?.trim() || null;
  const dedupeKey = domain
    ? `domain:${domain}`
    : `name:${normalizeBusinessName(resolvedName)}|${(country ?? "").toLowerCase()}`;

  const parsedSource = input.sourceUrl ? parseHttpOrHttpsUrl(input.sourceUrl) : null;

  return {
    dedupeKey,
    sourceType: "manual",
    companyName: resolvedName,
    website,
    domain,
    industry: input.industry?.trim() || null,
    country,
    city: input.location?.trim() || null,
    description: input.description?.trim() || null,
    contactEmail: input.publicEmail?.trim() || null,
    contactPhone: input.publicPhone?.trim() || null,
    sourceUrl: parsedSource?.toString() ?? website,
    rawSnippet: input.description?.trim() || null,
  };
}

/**
 * Parses lines of either `https://brand.in` or `Brand Name | https://brand.in`.
 */
export function parseUrlBatchInput(
  rawLines: string,
  defaults?: {
    country?: string | null;
    industry?: string | null;
    location?: string | null;
  },
): UrlBatchParseResult {
  if (typeof rawLines !== "string" || rawLines.trim().length === 0) {
    throw new Error("Paste one or more public website URLs.");
  }

  const lines = rawLines
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error("Paste one or more public website URLs.");
  }

  if (lines.length > MAX_URL_BATCH_LINES) {
    throw new Error(`URL batch exceeds the ${MAX_URL_BATCH_LINES}-URL limit per job.`);
  }

  const seenKeys = new Set<string>();
  const candidates: DiscoveryCandidate[] = [];
  const warnings: string[] = [];

  lines.forEach((line, index) => {
    let explicitName: string | null = null;
    let rawUrl = line;

    if (line.includes("|")) {
      const [namePart, ...rest] = line.split("|");
      explicitName = namePart.trim() || null;
      rawUrl = rest.join("|").trim();
    }

    const parsed = parseHttpOrHttpsUrl(rawUrl);
    if (!parsed) {
      warnings.push(`Line ${index + 1}: invalid URL skipped (${line.slice(0, 60)}).`);
      return;
    }

    const domain = normalizeDomain(parsed.toString());
    if (!domain) {
      warnings.push(`Line ${index + 1}: URL missing valid domain (${line.slice(0, 60)}).`);
      return;
    }

    const dedupeKey = `domain:${domain}`;
    if (seenKeys.has(dedupeKey)) {
      warnings.push(`Line ${index + 1}: duplicate domain skipped (${domain}).`);
      return;
    }
    seenKeys.add(dedupeKey);

    const inferredName =
      explicitName ||
      domain.split(".")[0].charAt(0).toUpperCase() + domain.split(".")[0].slice(1);

    candidates.push({
      dedupeKey,
      sourceType: "url_batch",
      companyName: inferredName,
      website: parsed.toString(),
      domain,
      industry: defaults?.industry ?? null,
      country: defaults?.country ?? null,
      city: defaults?.location ?? null,
      description: null,
      contactEmail: null,
      contactPhone: null,
      sourceUrl: parsed.toString(),
      rawSnippet: null,
    });
  });

  if (candidates.length === 0) {
    throw new Error("No valid public website URLs were found in the batch.");
  }

  return { candidates, warnings };
}
