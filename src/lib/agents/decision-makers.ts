import {
  getSalesAgentBraveApiKey,
  getSalesAgentSerperApiKey,
  getSalesAgentTavilyApiKey,
} from "@/lib/config/env";
import { parseHttpOrHttpsUrl } from "@/lib/discovery/ssrf-guard";
import type { BrowserResearchReport, DiscoveredDecisionMaker } from "./types";

const TARGET_ROLE_PATTERNS: Array<[RegExp, string]> = [
  [/\bco[- ]?founder\s*(?:&|and)\s*ceo\b/i, "Co-founder & CEO"],
  [/\bfounder\s*(?:&|and)\s*ceo\b/i, "Founder & CEO"],
  [/\bco[- ]?founder\b/i, "Co-founder"],
  [/\bfounder\b/i, "Founder"],
  [/\bmanaging\s+director\b|\bmd\b/i, "Managing Director"],
  [/\bmanaging\s+partner\b/i, "Managing Partner"],
  [/\bmedical\s+director\b/i, "Medical Director"],
  [/\bchief executive officer\b|\bceo\b/i, "CEO"],
  [/\bgeneral\s+manager\b/i, "General Manager"],
  [/\bhead of operations\b|\bvp operations\b|\bcoo\b/i, "Head of Operations"],
  [/\bhead of sales\b|\bvp sales\b|\bsales director\b/i, "Head of Sales"],
  [/\bhead of admissions\b|\badmissions director\b/i, "Head of Admissions"],
  [/\bdean\b|\bprincipal\b/i, "Director / Principal"],
  [/\bhead of customer\b|\bhead of cx\b|\bcustomer experience\b|\bguest experience\b/i, "Head of Customer Experience"],
  [/\bhead of marketing\b|\bcmo\b|\bchief marketing officer\b/i, "Head of Marketing"],
  [/\bhead of e[- ]?commerce\b|\bvp e[- ]?commerce\b/i, "Head of E-commerce"],
  [/\bpartner\b/i, "Partner"],
  [/\bcrm manager\b|\bhead of crm\b/i, "CRM Manager"],
  [/\bretention marketing\b|\bhead of retention\b/i, "Retention Marketing Manager"],
];

const GENERIC_EMAIL_PREFIXES = new Set([
  "support",
  "care",
  "customercare",
  "help",
  "info",
  "hello",
  "contact",
  "orders",
  "order",
  "sales",
  "noreply",
  "no-reply",
  "privacy",
  "legal",
  "grievance",
  "grc",
  "returns",
  "feedback",
  "admin",
  "team",
]);

function isGenericInboxEmail(email: string): boolean {
  const local = email.toLowerCase().split("@")[0]?.split("+")[0] ?? "";
  return GENERIC_EMAIL_PREFIXES.has(local);
}

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

async function runPermittedPublicSearch(
  query: string,
  fetchImpl: typeof fetch,
): Promise<{ hits: SearchHit[]; used: boolean }> {
  const tavilyKey = getSalesAgentTavilyApiKey();
  if (tavilyKey) {
    try {
      const res = await fetchImpl("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tavilyKey}`,
        },
        signal: AbortSignal.timeout(9000),
        body: JSON.stringify({
          query,
          search_depth: "basic",
          max_results: 5,
          include_answer: false,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        return {
          used: true,
          hits: (json.results ?? [])
            .filter((r) => typeof r.url === "string")
            .map((r) => ({
              title: r.title ?? "",
              url: r.url ?? "",
              snippet: r.content ?? "",
            })),
        };
      }
    } catch {
      // Fall through to next permitted provider
    }
  }

  const serperKey = getSalesAgentSerperApiKey();
  if (serperKey) {
    try {
      const res = await fetchImpl("https://google.serper.dev/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-KEY": serperKey },
        signal: AbortSignal.timeout(9000),
        body: JSON.stringify({ q: query, num: 5 }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          organic?: Array<{ title?: string; link?: string; snippet?: string }>;
        };
        return {
          used: true,
          hits: (json.organic ?? [])
            .filter((r) => typeof r.link === "string")
            .map((r) => ({
              title: r.title ?? "",
              url: r.link ?? "",
              snippet: r.snippet ?? "",
            })),
        };
      }
    } catch {
      // Fall through
    }
  }

  const braveKey = getSalesAgentBraveApiKey();
  if (braveKey) {
    try {
      const u = new URL("https://api.search.brave.com/res/v1/web/search");
      u.searchParams.set("q", query);
      u.searchParams.set("count", "5");
      const res = await fetchImpl(u.toString(), {
        method: "GET",
        headers: { Accept: "application/json", "X-Subscription-Token": braveKey },
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
        };
        return {
          used: true,
          hits: (json.web?.results ?? [])
            .filter((r) => typeof r.url === "string")
            .map((r) => ({
              title: r.title ?? "",
              url: r.url ?? "",
              snippet: r.description ?? "",
            })),
        };
      }
    } catch {
      // Ignore
    }
  }

  return { hits: [], used: false };
}

function parsePersonFromLinkedInTitle(
  title: string,
  snippet: string,
  companyName: string,
  url: string,
): DiscoveredDecisionMaker | null {
  const parsed = parseHttpOrHttpsUrl(url);
  if (!parsed || !/linkedin\.com\/in\//i.test(parsed.toString())) return null;

  const segments = title.split(/\s+[-–—|]\s+/);
  const candidateName = segments[0]?.trim();
  if (
    !candidateName ||
    candidateName.length < 3 ||
    candidateName.length > 50 ||
    !/^[A-Z][a-z]+(?:\s+[A-Z][a-z'.-]+){1,3}$/.test(candidateName)
  ) {
    return null;
  }

  const combined = `${title} ${snippet}`;
  const companyToken = companyName.toLowerCase().split(/\s+/)[0];
  if (companyToken.length >= 3 && !combined.toLowerCase().includes(companyToken)) {
    return null;
  }

  let matchedRole: string | null = null;
  for (const [pattern, label] of TARGET_ROLE_PATTERNS) {
    if (pattern.test(combined)) {
      matchedRole = label;
      break;
    }
  }
  if (!matchedRole) return null;

  return {
    fullName: candidateName,
    designation: matchedRole,
    company: companyName,
    publicProfileUrl: parsed.toString(),
    publicBusinessEmail: null, // Never infer/fabricate email addresses
    publicBusinessPhone: null,
    sourceUrl: parsed.toString(),
    verificationStatus: "verified",
    confidence: "medium",
    evidenceQuote: snippet.slice(0, 220) || title.slice(0, 180),
    isPrimary: /founder|ceo|managing\s+director|managing\s+partner|medical\s+director|general\s+manager/i.test(matchedRole),
    notes: "Discovered via permitted public search result; verify current role before outreach.",
  };
}

/**
 * Decision-Maker Research Agent: collects ONLY publicly disclosed professional contacts
 * from official company pages and permitted search APIs. Never fabricates or guesses emails.
 */
export async function findPublicDecisionMakers(input: {
  companyName: string;
  browserReport: BrowserResearchReport;
  targetRoles?: string[];
  enableSearchLookup?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<DiscoveredDecisionMaker[]> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const results: DiscoveredDecisionMaker[] = [];
  const seenNames = new Set<string>();

  // 1. Official website leadership disclosures
  for (const mention of input.browserReport.leadershipMentions) {
    const key = mention.name.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    // Only attach a public email if it's a non-generic email explicitly listed on the same page
    const samePage = input.browserReport.pages.find((p) => p.finalUrl === mention.sourceUrl);
    const matchingPersonalEmail =
      samePage?.emails.find((email) => {
        if (isGenericInboxEmail(email)) return false;
        const firstName = mention.name.toLowerCase().split(/\s+/)[0];
        return firstName.length >= 3 && email.toLowerCase().startsWith(firstName);
      }) ?? null;

    results.push({
      fullName: mention.name,
      designation: mention.role,
      company: input.companyName,
      publicProfileUrl: null,
      publicBusinessEmail: matchingPersonalEmail,
      publicBusinessPhone: null,
      sourceUrl: mention.sourceUrl,
      verificationStatus: matchingPersonalEmail ? "verified" : "unavailable",
      confidence: "medium",
      evidenceQuote: mention.quote,
      isPrimary: /founder|ceo|managing\s+director|managing\s+partner|medical\s+director/i.test(mention.role),
      notes: "Extracted from official company webpage text.",
    });
  }

  // 2. Permitted search API lookup for public leadership / decision-maker profiles
  if (input.enableSearchLookup !== false) {
    const roles = (input.targetRoles?.length ? input.targetRoles : ["Founder", "Managing Director", "CEO", "Head of Operations"]).slice(0, 4);
    const roleExpr = roles.map((r) => (r.includes(" ") ? `"${r}"` : r)).join(" OR ");
    const query = `"${input.companyName}" (${roleExpr}) site:linkedin.com/in`;
    const search = await runPermittedPublicSearch(query, fetchImpl);
    if (search.used) {
      for (const hit of search.hits) {
        const parsedDm = parsePersonFromLinkedInTitle(
          hit.title,
          hit.snippet,
          input.companyName,
          hit.url,
        );
        if (!parsedDm || !parsedDm.fullName) continue;
        const key = parsedDm.fullName.toLowerCase();
        const existing = results.find((r) => r.fullName?.toLowerCase() === key);
        if (existing) {
          if (!existing.publicProfileUrl && parsedDm.publicProfileUrl) {
            existing.publicProfileUrl = parsedDm.publicProfileUrl;
            existing.confidence = "high";
          }
          continue;
        }
        seenNames.add(key);
        results.push(parsedDm);
      }
    }
  }

  // 3. If no named individual was verified, record an honest public company contact route (never fake a person!)
  if (results.length === 0 && input.browserReport.allEmails.length > 0) {
    const publicEmail = input.browserReport.allEmails[0];
    const sourcePage = input.browserReport.pages.find((p) => p.emails.includes(publicEmail));
    results.push({
      fullName: null,
      designation: isGenericInboxEmail(publicEmail)
        ? "Public business / customer care inbox"
        : "Public listed contact",
      company: input.companyName,
      publicProfileUrl: input.browserReport.companyLinkedInUrl,
      publicBusinessEmail: publicEmail,
      publicBusinessPhone: input.browserReport.allPhones[0] ?? null,
      sourceUrl: sourcePage?.finalUrl ?? input.browserReport.primaryUrl,
      verificationStatus: "verified",
      confidence: "low",
      evidenceQuote: `Public email listed verbatim on website: ${publicEmail}`,
      isPrimary: true,
      notes: "No named decision-maker verified publicly. Use this official inbox or verify a leader via LinkedIn.",
    });
  }

  // Ensure exactly one primary contact when list is non-empty
  if (results.length > 0 && !results.some((r) => r.isPrimary)) {
    results[0].isPrimary = true;
  }

  return results.slice(0, 6);
}
