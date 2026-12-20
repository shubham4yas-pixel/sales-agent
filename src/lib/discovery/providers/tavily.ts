import { getSalesAgentTavilyApiKey } from "@/lib/config/env";
import { normalizeBusinessName, normalizeDomain } from "../dedup";
import { parseHttpOrHttpsUrl, isRestrictedSocialDomain } from "../ssrf-guard";
import type {
  DiscoveryCandidate,
  DiscoveryProvider,
  DiscoveryProviderResult,
  DiscoveryProviderSearchContext,
} from "../types";

const TAVILY_SEARCH_ENDPOINT = "https://api.tavily.com/search";
const DEFAULT_TAVILY_TIMEOUT_MS = 12_000;

const TAVILY_EXCLUDED_DOMAINS = [
  "linkedin.com",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "tiktok.com",
  "wikipedia.org",
  "crunchbase.com",
  "justdial.com",
  "indiamart.com",
  "tradeindia.com",
  "glassdoor.com",
  "ambitionbox.com",
  "reddit.com",
  "quora.com",
  "yourstory.com",
  "inc42.com",
  "entrackr.com",
  "livemint.com",
  "moneycontrol.com",
  "vogue.in",
  "elle.in",
  "amazon.in",
  "amazon.com",
  "flipkart.com",
  "myntra.com",
  "nykaa.com",
  "meesho.com",
  "shopify.com",
];

interface TavilyResultItem {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  score?: unknown;
}

interface TavilyApiResponse {
  results?: TavilyResultItem[];
  query?: string;
}

export function buildTavilySearchQueries(context: DiscoveryProviderSearchContext): string[] {
  const maxQueryCount = context.maxResults >= 25 ? 3 : 2;
  const supplied = (context.searchQueries ?? [])
    .map((q) => q.trim())
    .filter((q) => q.length > 0);
  if (supplied.length > 0) {
    return Array.from(new Set(supplied)).slice(0, maxQueryCount);
  }

  const customQuery = context.customQuery?.trim();
  if (customQuery) {
    return [customQuery];
  }

  const country = context.targetCountry?.trim() || context.targetCountries[0] || "";
  const location = context.targetLocation?.trim() || "";
  const industry = context.targetIndustry?.trim() || context.targetIndustries[0] || "";
  const businessType = context.targetBusinessType?.trim() || "";
  const keywordTerms = context.keywords.slice(0, 4).filter(Boolean);

  const primaryParts = [
    industry,
    businessType,
    country,
    location,
    ...keywordTerms.slice(0, 2),
    "official website contact",
  ].filter(Boolean);

  const queries: string[] = [];
  if (primaryParts.length > 0) {
    queries.push(primaryParts.join(" "));
  }

  // Add a second query targeting support / WhatsApp / ecommerce storefront signals for higher yield (~30 results)
  if (context.maxResults > 15) {
    const secondaryTerms = [
      industry || context.businessIndustry || "brands",
      country,
      keywordTerms[0] ?? "online store",
      "shop about us customer support",
    ].filter(Boolean);
    const secondQuery = secondaryTerms.join(" ");
    if (secondQuery && secondQuery !== queries[0]) {
      queries.push(secondQuery);
    }
  }

  if (queries.length === 0) {
    queries.push(`${context.businessName} target business customers official website`);
  }

  return queries.slice(0, maxQueryCount);
}

function inferCompanyNameFromTitleAndDomain(
  rawTitle: string | null,
  domain: string | null,
): string | null {
  if (rawTitle) {
    const stripped = rawTitle
      .split(/\s+[|\-–—:]\s+/)[0]
      ?.replace(/\b(official website|home|homepage|online store)\b/gi, "")
      .trim();
    if (stripped && stripped.length >= 2 && stripped.length <= 100) {
      return stripped;
    }
  }
  if (domain) {
    const label = domain.split(".")[0];
    if (label) {
      return label.charAt(0).toUpperCase() + label.slice(1);
    }
  }
  return null;
}

export class TavilyDiscoveryProvider implements DiscoveryProvider {
  readonly kind = "tavily" as const;

  isConfigured(): boolean {
    return getSalesAgentTavilyApiKey() !== null;
  }

  async search(context: DiscoveryProviderSearchContext): Promise<DiscoveryProviderResult> {
    const apiKey = getSalesAgentTavilyApiKey();
    if (!apiKey) {
      throw new Error(
        "Tavily search is not configured yet. Add SALES_AGENT_TAVILY_API_KEY to .env.local or use CSV import / URL batch discovery.",
      );
    }

    const queries = buildTavilySearchQueries(context);
    const targetCap = Math.max(1, Math.min(context.maxResults, 50));
    const perQueryLimit = Math.min(20, Math.ceil(targetCap / queries.length) + 3);

    const seenKeys = new Set<string>();
    const candidates: DiscoveryCandidate[] = [];
    const warnings: string[] = [];

    for (const query of queries) {
      if (candidates.length >= targetCap) break;

      let response: Response | null = null;
      let lastErrorMessage: string | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetch(TAVILY_SEARCH_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            signal: AbortSignal.timeout(DEFAULT_TAVILY_TIMEOUT_MS),
            body: JSON.stringify({
              query,
              search_depth: "basic",
              max_results: perQueryLimit,
              include_answer: false,
              include_raw_content: false,
              exclude_domains: TAVILY_EXCLUDED_DOMAINS,
            }),
          });
        } catch (err) {
          lastErrorMessage =
            err instanceof Error && err.name === "TimeoutError"
              ? "Tavily search timed out."
              : "Network error reaching Tavily API.";
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          break;
        }

        if ((response.status === 429 || response.status >= 500) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        break;
      }

      if (!response) {
        throw new Error(`Tavily search request failed: ${lastErrorMessage ?? "unreachable"}`);
      }

      if (!response.ok) {
        let safeDetail = `HTTP ${response.status}`;
        if (response.status === 401 || response.status === 403) {
          safeDetail = "Tavily rejected the configured SALES_AGENT_TAVILY_API_KEY.";
        } else if (response.status === 429) {
          safeDetail = "Tavily rate limit reached.";
        } else if (response.status === 432 || response.status === 433) {
          safeDetail = "Tavily API usage or credit limit reached.";
        }
        throw new Error(`Tavily search request failed: ${safeDetail}`);
      }

      const payload = (await response.json()) as TavilyApiResponse;
      const items = Array.isArray(payload.results) ? payload.results : [];

      for (const item of items) {
        if (candidates.length >= targetCap) break;
        const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
        const parsed = parseHttpOrHttpsUrl(rawUrl);
        if (!parsed) continue;

        if (isRestrictedSocialDomain(parsed.hostname)) continue;

        const domain = normalizeDomain(parsed.toString());
        if (!domain) continue;

        const title = typeof item.title === "string" ? item.title.trim() : null;
        const snippet = typeof item.content === "string" ? item.content.trim() : null;
        const companyName = inferCompanyNameFromTitleAndDomain(title, domain);

        const dedupeKey = `domain:${domain}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        candidates.push({
          dedupeKey,
          sourceType: "tavily",
          companyName,
          website: parsed.toString(),
          domain,
          industry: context.targetIndustry ?? null,
          country: context.targetCountry ?? null,
          city: context.targetLocation ?? null,
          description: snippet ? snippet.slice(0, 400) : null,
          contactEmail: null,
          contactPhone: null,
          sourceUrl: parsed.toString(),
          rawSnippet: snippet ? snippet.slice(0, 600) : null,
        });

        // Suppress duplicate business names if domain variant slipped in
        const normalizedName = normalizeBusinessName(companyName);
        if (normalizedName) {
          seenKeys.add(`name:${normalizedName}`);
        }
      }
    }

    if (candidates.length === 0) {
      warnings.push("Tavily returned no non-directory business websites for those search criteria.");
    }

    return {
      provider: "tavily",
      candidates,
      queriesExecuted: queries,
      warnings,
    };
  }
}
