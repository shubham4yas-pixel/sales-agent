import { getSalesAgentTavilyApiKey } from "@/lib/config/env";
import { getIndustryPlaybook } from "@/lib/industries/taxonomy";
import { normalizeBusinessName, normalizeDomain } from "../dedup";
import { parseHttpOrHttpsUrl, isRestrictedSocialDomain } from "../ssrf-guard";
import type {
  DiscoveryCandidate,
  DiscoveryProvider,
  DiscoveryProviderResult,
  DiscoveryProviderSearchContext,
  DiscoveryQueryPlan,
} from "../types";

const TAVILY_SEARCH_ENDPOINT = "https://api.tavily.com/search";
const DEFAULT_TAVILY_TIMEOUT_MS = 12_000;

const TAVILY_EXCLUDED_DOMAINS = [
  // Social & reference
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
  "reddit.com",
  "quora.com",
  // Directories & job boards
  "justdial.com",
  "indiamart.com",
  "tradeindia.com",
  "sulekha.com",
  "yelp.com",
  "glassdoor.com",
  "ambitionbox.com",
  "naukri.com",
  // News & editorial listicles
  "yourstory.com",
  "inc42.com",
  "entrackr.com",
  "livemint.com",
  "moneycontrol.com",
  "economictimes.indiatimes.com",
  "timesofindia.indiatimes.com",
  "hindustantimes.com",
  "vogue.in",
  "elle.in",
  // E-commerce marketplaces
  "amazon.in",
  "amazon.com",
  "flipkart.com",
  "myntra.com",
  "nykaa.com",
  "meesho.com",
  "shopify.com",
  // Healthcare, real estate, education, hospitality & auto aggregators
  "practo.com",
  "1mg.com",
  "pharmeasy.in",
  "lybrate.com",
  "magicbricks.com",
  "99acres.com",
  "housing.com",
  "nobroker.in",
  "squareyards.com",
  "shiksha.com",
  "collegedunia.com",
  "careers360.com",
  "makemytrip.com",
  "goibibo.com",
  "booking.com",
  "agoda.com",
  "tripadvisor.in",
  "tripadvisor.com",
  "cardekho.com",
  "carwale.com",
  "zomato.com",
  "swiggy.com",
  "urbancompany.com",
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

export function buildDiscoveryQueryPlans(
  context: DiscoveryProviderSearchContext,
): DiscoveryQueryPlan[] {
  const maxQueryCount = context.maxResults >= 25 ? 6 : 3;

  if (context.queryPlans && context.queryPlans.length > 0) {
    return context.queryPlans
      .filter((qp) => qp.query.trim().length > 0)
      .slice(0, maxQueryCount)
      .map((qp) => ({
        query: qp.query.trim(),
        industry: qp.industry.trim() || context.targetIndustry || "B2B & Consumer Services",
        maxResults: Math.max(1, Math.min(20, qp.maxResults)),
      }));
  }

  const supplied = (context.searchQueries ?? [])
    .map((q) => q.trim())
    .filter((q) => q.length > 0);
  if (supplied.length > 0) {
    const perQuery = Math.min(20, Math.ceil(Math.max(1, context.maxResults) / Math.min(supplied.length, maxQueryCount)) + 3);
    const targetInds =
      context.targetIndustries.length > 0
        ? context.targetIndustries
        : (context.targetIndustry ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
    return Array.from(new Set(supplied))
      .slice(0, maxQueryCount)
      .map((query, idx) => ({
        query,
        industry:
          targetInds.length > 1
            ? targetInds[idx % targetInds.length]
            : targetInds[0] ?? context.targetIndustry ?? getIndustryPlaybook(query).canonicalLabel,
        maxResults: perQuery,
      }));
  }

  const customQuery = context.customQuery?.trim();
  if (customQuery) {
    return [
      {
        query: customQuery,
        industry: context.targetIndustry ?? getIndustryPlaybook(customQuery).canonicalLabel,
        maxResults: Math.min(20, context.maxResults),
      },
    ];
  }

  const country = context.targetCountry?.trim() || context.targetCountries[0] || "India";
  const location = context.targetLocation?.trim() || "";
  const geo = location ? `${location} ${country}` : country;
  const industryList = (context.targetIndustry ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const industries =
    industryList.length > 0
      ? industryList
      : context.targetIndustries.length > 0
        ? context.targetIndustries
        : ["Healthcare", "Real Estate", "Education & Training"];

  const plans: DiscoveryQueryPlan[] = [];
  const perIndustryCount = Math.max(5, Math.ceil(context.maxResults / industries.length));
  for (const ind of industries) {
    const pb = getIndustryPlaybook(ind);
    const subHint =
      ind.toLowerCase() !== pb.canonicalLabel.toLowerCase()
        ? [ind, context.keywords[0]].filter(Boolean).join(" ")
        : context.keywords[0] ?? null;
    const qs = pb.defaultSearchQueries(geo, subHint);
    for (const q of qs) {
      plans.push({
        query: q,
        industry: pb.canonicalLabel,
        maxResults: Math.min(20, perIndustryCount),
      });
      if (plans.length >= maxQueryCount) break;
    }
    if (plans.length >= maxQueryCount) break;
  }

  return plans.slice(0, maxQueryCount);
}

export function buildTavilySearchQueries(context: DiscoveryProviderSearchContext): string[] {
  return buildDiscoveryQueryPlans(context).map((p) => p.query);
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

    const queryPlans = buildDiscoveryQueryPlans(context);
    const queries = queryPlans.map((p) => p.query);
    const targetCap = Math.max(1, Math.min(context.maxResults, 80));

    const excludedSet = new Set(
      (context.excludeDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^www\./, "")).filter(Boolean),
    );
    const excludeDomainsPayload = Array.from(new Set([...TAVILY_EXCLUDED_DOMAINS, ...Array.from(excludedSet).slice(0, 80)]));

    const seenKeys = new Set<string>();
    const candidates: DiscoveryCandidate[] = [];
    const warnings: string[] = [];
    let skippedExisting = 0;

    for (const plan of queryPlans) {
      if (candidates.length >= targetCap) break;
      const query = plan.query;
      const perQueryLimit = Math.min(20, Math.max(5, plan.maxResults + 3));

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
              exclude_domains: excludeDomainsPayload,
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
        if (excludedSet.has(domain)) {
          skippedExisting++;
          continue;
        }

        const title = typeof item.title === "string" ? item.title.trim() : null;
        const snippet = typeof item.content === "string" ? item.content.trim() : null;
        const companyName = inferCompanyNameFromTitleAndDomain(title, domain);

        const dedupeKey = `domain:${domain}`;
        if (seenKeys.has(dedupeKey)) continue;
        const normalizedName = normalizeBusinessName(companyName);
        if (normalizedName && seenKeys.has(`name:${normalizedName}`)) continue;
        seenKeys.add(dedupeKey);
        if (normalizedName) seenKeys.add(`name:${normalizedName}`);

        candidates.push({
          dedupeKey,
          sourceType: "tavily",
          companyName,
          website: parsed.toString(),
          domain,
          industry: plan.industry || context.targetIndustry || null,
          country: context.targetCountry ?? null,
          city: context.targetLocation ?? null,
          description: snippet ? snippet.slice(0, 400) : null,
          contactEmail: null,
          contactPhone: null,
          sourceUrl: parsed.toString(),
          rawSnippet: snippet ? snippet.slice(0, 600) : null,
        });
      }
    }

    if (skippedExisting > 0) {
      warnings.push(`Excluded ${skippedExisting} previously discovered business domain(s) across campaigns.`);
    }
    if (candidates.length === 0) {
      warnings.push("Tavily returned no new non-directory business websites for those search criteria.");
    }

    return {
      provider: "tavily",
      candidates,
      queriesExecuted: queries,
      warnings,
    };
  }
}
