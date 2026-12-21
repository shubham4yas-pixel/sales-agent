import { getSalesAgentSerperApiKey } from "@/lib/config/env";
import { normalizeBusinessName, normalizeDomain } from "../dedup";
import { isRestrictedSocialDomain, parseHttpOrHttpsUrl } from "../ssrf-guard";
import { buildDiscoveryQueryPlans } from "./tavily";
import type {
  DiscoveryCandidate,
  DiscoveryProvider,
  DiscoveryProviderResult,
  DiscoveryProviderSearchContext,
} from "../types";

const SERPER_ENDPOINT = "https://google.serper.dev/search";

interface SerperOrganicItem {
  title?: unknown;
  link?: unknown;
  snippet?: unknown;
}

export class SerperDiscoveryProvider implements DiscoveryProvider {
  readonly kind = "serper" as const;

  isConfigured(): boolean {
    return getSalesAgentSerperApiKey() !== null;
  }

  async search(context: DiscoveryProviderSearchContext): Promise<DiscoveryProviderResult> {
    const apiKey = getSalesAgentSerperApiKey();
    if (!apiKey) {
      throw new Error(
        "Serper search is not configured. Add SALES_AGENT_SERPER_API_KEY to enable it.",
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
      let response: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetch(SERPER_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-API-KEY": apiKey,
            },
            signal: AbortSignal.timeout(12_000),
            body: JSON.stringify({
              q: query,
              num: Math.min(20, targetCap),
              gl: /india/i.test(context.targetCountry ?? "") ? "in" : undefined,
            }),
          });
        } catch {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          throw new Error("Serper search failed: network error or timeout.");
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
            ? "Serper rejected SALES_AGENT_SERPER_API_KEY."
            : status === 429
              ? "Serper rate limit reached."
              : `HTTP ${status}`;
        throw new Error(`Serper search failed: ${detail}`);
      }

      const payload = (await response.json()) as { organic?: SerperOrganicItem[] };
      for (const item of payload.organic ?? []) {
        if (candidates.length >= targetCap) break;
        const rawUrl = typeof item.link === "string" ? item.link.trim() : "";
        const parsed = parseHttpOrHttpsUrl(rawUrl);
        if (!parsed || isRestrictedSocialDomain(parsed.hostname)) continue;
        const domain = normalizeDomain(parsed.toString());
        if (!domain || excludedSet.has(domain) || seen.has(`domain:${domain}`)) continue;
        seen.add(`domain:${domain}`);

        const title = typeof item.title === "string" ? item.title.trim() : null;
        const snippet = typeof item.snippet === "string" ? item.snippet.trim() : null;
        const companyName =
          title?.split(/\s+[|\-–—:]\s+/)[0]?.trim().slice(0, 100) ||
          domain.split(".")[0];
        const normName = normalizeBusinessName(companyName);
        if (normName && seen.has(`name:${normName}`)) continue;
        if (normName) seen.add(`name:${normName}`);

        candidates.push({
          dedupeKey: `domain:${domain}`,
          sourceType: "serper",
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
      warnings.push("Serper returned no business websites for those search criteria.");
    }

    return { provider: "serper", candidates, queriesExecuted: queries, warnings };
  }
}
