import { getSalesAgentBraveApiKey } from "@/lib/config/env";
import { normalizeBusinessName, normalizeDomain } from "../dedup";
import { isRestrictedSocialDomain, parseHttpOrHttpsUrl } from "../ssrf-guard";
import { buildDiscoveryQueryPlans } from "./tavily";
import type {
  DiscoveryCandidate,
  DiscoveryProvider,
  DiscoveryProviderResult,
  DiscoveryProviderSearchContext,
} from "../types";

const BRAVE_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";

interface BraveResultItem {
  title?: unknown;
  url?: unknown;
  description?: unknown;
}

export class BraveDiscoveryProvider implements DiscoveryProvider {
  readonly kind = "brave" as const;

  isConfigured(): boolean {
    return getSalesAgentBraveApiKey() !== null;
  }

  async search(context: DiscoveryProviderSearchContext): Promise<DiscoveryProviderResult> {
    const apiKey = getSalesAgentBraveApiKey();
    if (!apiKey) {
      throw new Error(
        "Brave search is not configured. Add SALES_AGENT_BRAVE_API_KEY to enable it.",
      );
    }

    const queryPlans = buildDiscoveryQueryPlans(context);
    const queries = queryPlans.map((p) => p.query);
    const targetCap = Math.max(1, Math.min(context.maxResults, 80));
    const excludedSet = new Set(
      (context.excludeDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^www\./, "")).filter(Boolean),
    );
    const seen = new Set<string>();
    const candidates: DiscoveryCandidate[] = [];
    const warnings: string[] = [];

    for (const plan of queryPlans) {
      if (candidates.length >= targetCap) break;
      const query = plan.query;
      const url = new URL(BRAVE_ENDPOINT);
      url.searchParams.set("q", query);
      url.searchParams.set("count", String(Math.min(20, targetCap)));
      if (/india/i.test(context.targetCountry ?? "")) {
        url.searchParams.set("country", "IN");
      }

      let response: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetch(url.toString(), {
            method: "GET",
            headers: {
              Accept: "application/json",
              "X-Subscription-Token": apiKey,
            },
            signal: AbortSignal.timeout(12_000),
          });
        } catch {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          throw new Error("Brave search failed: network error or timeout.");
        }
        if ((response.status === 429 || response.status >= 500) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        break;
      }

      if (!response || !response.ok) {
        const status = response?.status ?? 0;
        const detail =
          status === 401 || status === 403
            ? "Brave rejected SALES_AGENT_BRAVE_API_KEY."
            : status === 429
              ? "Brave rate limit reached."
              : `HTTP ${status}`;
        throw new Error(`Brave search failed: ${detail}`);
      }

      const payload = (await response.json()) as {
        web?: { results?: BraveResultItem[] };
      };
      for (const item of payload.web?.results ?? []) {
        if (candidates.length >= targetCap) break;
        const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
        const parsed = parseHttpOrHttpsUrl(rawUrl);
        if (!parsed || isRestrictedSocialDomain(parsed.hostname)) continue;
        const domain = normalizeDomain(parsed.toString());
        if (!domain || excludedSet.has(domain) || seen.has(`domain:${domain}`)) continue;
        seen.add(`domain:${domain}`);

        const title = typeof item.title === "string" ? item.title.trim() : null;
        const snippet = typeof item.description === "string" ? item.description.trim() : null;
        const companyName =
          title?.split(/\s+[|\-–—:]\s+/)[0]?.trim().slice(0, 100) ||
          domain.split(".")[0];
        const normName = normalizeBusinessName(companyName);
        if (normName && seen.has(`name:${normName}`)) continue;
        if (normName) seen.add(`name:${normName}`);

        candidates.push({
          dedupeKey: `domain:${domain}`,
          sourceType: "brave",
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

    if (candidates.length === 0) {
      warnings.push("Brave returned no business websites for those search criteria.");
    }

    return { provider: "brave", candidates, queriesExecuted: queries, warnings };
  }
}
