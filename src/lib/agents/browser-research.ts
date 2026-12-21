import { getSalesAgentBrowserProviderConfig } from "@/lib/config/env";
import { normalizeDomain } from "@/lib/discovery/dedup";
import {
  decodeHtmlEntities,
  extractWebsiteMetadata,
  type FetchLike,
} from "@/lib/discovery/public-fetcher";
import {
  isRestrictedSocialDomain,
  parseHttpOrHttpsUrl,
  validatePublicFetchUrl,
  type DnsResolver,
} from "@/lib/discovery/ssrf-guard";
import type { BrowserPageResult, BrowserResearchReport } from "./types";

const MAX_BYTES_PER_PAGE = 512 * 1024;
const MAX_REDIRECTS = 3;

const COMMON_SUBPATHS: Array<{ path: string; pageType: BrowserPageResult["pageType"] }> = [
  { path: "/contact-us", pageType: "contact" },
  { path: "/contact", pageType: "contact" },
  { path: "/about-us", pageType: "about" },
  { path: "/about", pageType: "about" },
  { path: "/services", pageType: "products" },
  { path: "/team", pageType: "team" },
  { path: "/leadership", pageType: "team" },
  { path: "/faq", pageType: "faq" },
  // Healthcare
  { path: "/appointments", pageType: "contact" },
  { path: "/book-appointment", pageType: "contact" },
  { path: "/departments", pageType: "products" },
  { path: "/doctors", pageType: "team" },
  // Real estate
  { path: "/projects", pageType: "products" },
  { path: "/properties", pageType: "products" },
  // Education
  { path: "/admissions", pageType: "contact" },
  { path: "/courses", pageType: "products" },
  { path: "/programs", pageType: "products" },
  // Hospitality
  { path: "/rooms", pageType: "products" },
  { path: "/booking", pageType: "contact" },
  { path: "/reservations", pageType: "contact" },
  // Professional / fitness
  { path: "/practice-areas", pageType: "products" },
  { path: "/memberships", pageType: "products" },
  // E-commerce / D2C
  { path: "/pages/contact", pageType: "contact" },
  { path: "/pages/contact-us", pageType: "contact" },
  { path: "/pages/faq", pageType: "faq" },
  { path: "/pages/about-us", pageType: "about" },
  { path: "/pages/shipping-policy", pageType: "policy" },
  { path: "/pages/return-policy", pageType: "policy" },
];

const ECOMMERCE_PATTERNS: Array<[RegExp, string]> = [
  [/cdn\.shopify\.com|myshopify\.com|shopify\.theme|window\.shopify/i, "Shopify"],
  [/woocommerce|wp-content\/plugins\/woocommerce/i, "WooCommerce"],
  [/mage\/cookies|magento/i, "Magento"],
  [/gokwik/i, "GoKwik Checkout"],
  [/magic\.razorpay|razorpay\.com\/v1\/magic|razorpay/i, "Razorpay"],
  [/shiprocket/i, "Shiprocket"],
  [/clickpost/i, "ClickPost"],
  [/shopflo/i, "Shopflo"],
  [/kwikpass/i, "KwikPass"],
  [/unicommerce/i, "Unicommerce"],
  [/nitro\.ai|bik\.ai/i, "BIK"],
  [/limechat/i, "LimeChat"],
  [/haptik/i, "Haptik"],
  [/yellow\.ai|yellowmessenger/i, "Yellow.ai"],
  [/zendesk/i, "Zendesk"],
  [/freshdesk|freshchat/i, "Freshdesk/Freshchat"],
  [/gorgias/i, "Gorgias"],
  [/intercom/i, "Intercom"],
  [/kustomer/i, "Kustomer"],
  [/tawk\.to/i, "Tawk.to"],
];

const WHATSAPP_SUPPORT_PATTERNS: Array<[RegExp, string]> = [
  [/wa\.me\/\d+|api\.whatsapp\.com\/send|whatsapp:\/\//i, "Direct WhatsApp link (wa.me / api.whatsapp.com)"],
  [/interakt/i, "Interakt WhatsApp widget"],
  [/wati\.io|clare\.ai|\bwati\b/i, "WATI WhatsApp widget"],
  [/aisensy/i, "AiSensy WhatsApp platform"],
  [/gupshup/i, "Gupshup WhatsApp platform"],
  [/gallabox/i, "Gallabox WhatsApp widget"],
  [/delightchat/i, "DelightChat widget"],
  [/doubletick/i, "DoubleTick WhatsApp platform"],
  [/zoko/i, "Zoko WhatsApp platform"],
  [/quickreply/i, "QuickReply.ai WhatsApp platform"],
  [/limechat/i, "LimeChat WhatsApp widget"],
];

function classifyPageType(urlStr: string): BrowserPageResult["pageType"] {
  const lower = urlStr.toLowerCase();
  if (/contact|support|help|care|appointment|admission|reservation|booking|enquir/.test(lower)) return "contact";
  if (/faq|question/.test(lower)) return "faq";
  if (/about|story|mission|brand|who-we-are/.test(lower)) return "about";
  if (/team|founder|leadership|doctor|faculty|partner/.test(lower)) return "team";
  if (/shipping|return|refund|policy|terms|privacy/.test(lower)) return "policy";
  if (/product|collection|shop|service|department|project|propert|course|program|room|suite|practice-area|membership|package/.test(lower)) return "products";
  return "other";
}

function detectEcommerceSignals(html: string): string[] {
  const found: string[] = [];
  for (const [pattern, label] of ECOMMERCE_PATTERNS) {
    if (pattern.test(html) && !found.includes(label)) {
      found.push(label);
    }
  }
  return found;
}

function detectWhatsAppSignals(html: string, text: string): string[] {
  const found: string[] = [];
  for (const [pattern, label] of WHATSAPP_SUPPORT_PATTERNS) {
    if (pattern.test(html) && !found.includes(label)) {
      found.push(label);
    }
  }
  if (found.length === 0 && /\bwhatsapp\b/i.test(text)) {
    found.push("WhatsApp mentioned in public page text");
  }
  return found;
}

function detectSupportChannels(html: string, text: string, emails: string[], phones: string[]): string[] {
  const channels = new Set<string>();
  if (emails.length > 0 || /mailto:/i.test(html)) channels.add("Email enquiry/support");
  if (phones.length > 0 || /tel:|toll[- ]?free|1800[-\s]?\d{3}/i.test(html + " " + text)) channels.add("Phone enquiry desk");
  if (/contact\s+form|send\s+us\s+a\s+message|submit\s+a\s+request|request\s+a?\s*call\s*back|enquire\s+now|get\s+in\s+touch/i.test(text)) channels.add("Web enquiry / callback form");
  if (/live\s+chat|chat\s+with\s+us|freshchat|intercom|zendesk|gorgias|tawk\.to/i.test(html + " " + text)) channels.add("Live chat widget");
  if (/wa\.me\/|api\.whatsapp\.com|whatsapp\s+(?:helpline|support|chat|us|\+?\d)/i.test(html + " " + text)) channels.add("WhatsApp enquiry link");
  if (/book\s+(?:an?\s+)?appointment|schedule\s+(?:a\s+)?(?:visit|consultation|call|demo)/i.test(text)) channels.add("Appointment / consultation booking");
  if (/site\s+visit|schedule\s+(?:a\s+)?site\s+visit|download\s+brochure/i.test(text)) channels.add("Site visit / brochure intake");
  if (/admission|counsell?ing|demo\s+class|apply\s+now/i.test(text)) channels.add("Admissions / counselling enquiries");
  if (/reservation|check\s+availability|book\s+now|banquet|event\s+enquiry/i.test(text)) channels.add("Booking / reservation enquiries");
  if (/free\s+trial|membership\s+enquir|book\s+(?:a\s+)?(?:class|service|test\s+drive)/i.test(text)) channels.add("Trial / service booking intake");
  if (/track\s+(?:your\s+)?order|order\s+tracking/i.test(text)) channels.add("Order tracking portal");
  if (/return|refund|exchange/i.test(text)) channels.add("Returns/refunds workflow");
  return Array.from(channels);
}

function extractPricingHints(text: string): string[] {
  const hints: string[] = [];
  const priceMatches = text.match(/(?:₹|Rs\.?|INR)\s?\d{2,3}(?:,\d{3})*(?:\.\d{1,2})?/gi) ?? [];
  const numericValues = priceMatches
    .map((raw) => Number.parseFloat(raw.replace(/[^\d.]/g, "")))
    .filter((val) => Number.isFinite(val) && val >= 49 && val <= 500_000);
  if (numericValues.length >= 2) {
    const min = Math.min(...numericValues);
    const max = Math.max(...numericValues);
    hints.push(`Observed public price mentions: ₹${min.toLocaleString("en-IN")} – ₹${max.toLocaleString("en-IN")}`);
  } else if (numericValues.length === 1) {
    hints.push(`Observed public price mention: ₹${numericValues[0].toLocaleString("en-IN")}`);
  }
  const freeShip = text.match(/free\s+(?:standard\s+)?shipping\s+(?:on\s+all\s+orders\s+)?(?:above|over)\s*(?:₹|Rs\.?|INR)\s?[\d,]+/i);
  if (freeShip) hints.push(freeShip[0].trim());
  return hints.slice(0, 4);
}

function extractGrowthSignals(text: string): string[] {
  const signals: string[] = [];
  const patterns: Array<[RegExp, string]> = [
    [/\b\d+\s*(?:\+|lakh|million|crore)\s*(?:happy\s+)?(?:customers?|patients?|students?|clients?|families|guests?|members?)\b/i, "Public customer/patient/student milestone mentioned"],
    [/\b\d+\s*\+?\s*(?:branches|clinics|hospitals|cent(?:re|er)s|campuses|properties|projects|hotels|resorts|studios|offices|cities|locations)\b/i, "Multi-location footprint mentioned"],
    [/\b(?:available\s+at|sold\s+(?:on|at)|find\s+us\s+at)\b[^.]{0,80}\b(?:nykaa|amazon|flipkart|myntra|blinkit|zepto|swiggy|stores)\b/i, "Omnichannel / marketplace distribution mentioned"],
    [/\b(?:exclusive|flagship)\s+stores?\b|\bfind\s+a\s+store\b|\bstore\s+locator\b|\bour\s+locations\b|\bbranches\b/i, "Physical locations / branch network mentioned"],
    [/\b(?:we['’]?re\s+hiring|open\s+positions|careers)\b/i, "Hiring / careers page link present"],
    [/\b(?:download\s+(?:the|our)\s+app|google\s+play|app\s+store)\b/i, "Mobile app distribution mentioned"],
    [/\b(?:nabh|nabl|jci|rera|aicte|ugc|naac|iso\s+9001)\b/i, "Industry accreditation / registration mentioned"],
    [/\b(?:featured\s+in|as\s+seen\s+in|award[- ]winning)\b/i, "Press / media / award mentions section"],
  ];
  for (const [pattern, label] of patterns) {
    const m = text.match(pattern);
    if (m) signals.push(`${label}: "${m[0].replace(/\s+/g, " ").trim().slice(0, 110)}"`);
  }
  return signals.slice(0, 6);
}

function extractLeadershipMentionsFromText(
  text: string,
  sourceUrl: string,
): Array<{ name: string; role: string; quote: string; sourceUrl: string }> {
  const mentions: Array<{ name: string; role: string; quote: string; sourceUrl: string }> = [];
  const seen = new Set<string>();
  const roleRegex =
    /(?:[Ff]ounded\s+by\s+|[Cc]o-?[Ff]ounded\s+by\s+|(?:[Ff]ounder(?:s|\s*&\s*[Cc][Ee][Oo])?|[Mm]anaging\s+[Dd]irector|[Mm]edical\s+[Dd]irector|[Mm]anaging\s+[Pp]artner|[Gg]eneral\s+[Mm]anager|[Hh]ead\s+of\s+[Oo]perations|[Hh]ead\s+of\s+[Ss]ales|[Hh]ead\s+of\s+[Aa]dmissions|[Dd]ean|[Pp]rincipal|[Cc][Ee][Oo])[:\s\-–—]+)(?:Dr\.?\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g;

  let match: RegExpExecArray | null = roleRegex.exec(text);
  while (match !== null) {
    const rawPrefix = match[0];
    const hasDr = /\bDr\.?\s+/.test(rawPrefix);
    const candidateName = (hasDr ? `Dr. ${match[1].trim()}` : match[1].trim());
    const lowerName = candidateName.toLowerCase();
    // Filter common false-positive capitalized phrases
    if (
      candidateName.length >= 5 &&
      candidateName.length <= 45 &&
      !/^(?:Dr\.\s+)?(Our |The |India|About|Read |More |Click |Shop |Join |Free |Best |Learn |Contact|Services|Departments)/i.test(candidateName) &&
      !seen.has(lowerName)
    ) {
      seen.add(lowerName);
      const start = Math.max(0, match.index - 20);
      const end = Math.min(text.length, match.index + match[0].length + 50);
      const quote = text.slice(start, end).replace(/\s+/g, " ").trim();
      const role = /co-?found/i.test(rawPrefix)
        ? "Co-founder"
        : /medical\s+director/i.test(rawPrefix)
          ? "Medical Director"
          : /managing\s+director/i.test(rawPrefix)
            ? "Managing Director"
            : /managing\s+partner/i.test(rawPrefix)
              ? "Managing Partner"
              : /general\s+manager/i.test(rawPrefix)
                ? "General Manager"
                : /head\s+of\s+operations/i.test(rawPrefix)
                  ? "Head of Operations"
                  : /head\s+of\s+sales/i.test(rawPrefix)
                    ? "Head of Sales"
                    : /head\s+of\s+admissions/i.test(rawPrefix)
                      ? "Head of Admissions"
                      : /dean/i.test(rawPrefix)
                        ? "Dean"
                        : /principal/i.test(rawPrefix)
                          ? "Principal"
                          : /ceo/i.test(rawPrefix)
                            ? "Founder & CEO"
                            : "Founder";
      mentions.push({ name: candidateName, role, quote, sourceUrl });
      if (mentions.length >= 6) break;
    }
    match = roleRegex.exec(text);
  }

  return mentions;
}

function discoverInternalLinks(html: string, baseUrl: string, allowedHost: string): Array<{ url: string; pageType: BrowserPageResult["pageType"] }> {
  const found: Array<{ url: string; pageType: BrowserPageResult["pageType"]; priority: number }> = [];
  const seen = new Set<string>();
  const hrefRegex = /href\s*=\s*["']([^"'#]+)["']/gi;

  let match: RegExpExecArray | null = hrefRegex.exec(html);
  while (match !== null) {
    const rawHref = decodeHtmlEntities(match[1].trim());
    if (rawHref.startsWith("mailto:") || rawHref.startsWith("tel:") || rawHref.startsWith("javascript:")) {
      match = hrefRegex.exec(html);
      continue;
    }
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        match = hrefRegex.exec(html);
        continue;
      }
      const host = resolved.hostname.toLowerCase().replace(/^www\./, "");
      if (host !== allowedHost) {
        match = hrefRegex.exec(html);
        continue;
      }
      resolved.hash = "";
      const pathLower = resolved.pathname.toLowerCase();
      if (/\.(jpg|jpeg|png|gif|svg|webp|css|js|pdf|xml|ico|woff2?)$/i.test(pathLower)) {
        match = hrefRegex.exec(html);
        continue;
      }
      const cleanUrl = resolved.toString();
      if (seen.has(cleanUrl) || cleanUrl === baseUrl) {
        match = hrefRegex.exec(html);
        continue;
      }

      let priority = 0;
      let pageType: BrowserPageResult["pageType"] = "other";
      if (/contact|support|help|appointment|admission|reservation|booking|enquir/.test(pathLower)) {
        priority = 100;
        pageType = "contact";
      } else if (/faq/.test(pathLower)) {
        priority = 90;
        pageType = "faq";
      } else if (/service|department|project|propert|course|program|room|practice-area|membership/.test(pathLower)) {
        priority = 88;
        pageType = "products";
      } else if (/about|our-story|story|who-we-are/.test(pathLower)) {
        priority = 85;
        pageType = "about";
      } else if (/team|founder|leadership|doctor|faculty|partner/.test(pathLower)) {
        priority = 82;
        pageType = "team";
      } else if (/return|refund|shipping/.test(pathLower)) {
        priority = 70;
        pageType = "policy";
      }

      if (priority > 0) {
        seen.add(cleanUrl);
        found.push({ url: cleanUrl, pageType, priority });
      }
    } catch {
      // Ignore malformed links
    }
    match = hrefRegex.exec(html);
  }

  return found
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 6)
    .map(({ url, pageType }) => ({ url, pageType }));
}

async function readBoundedHtml(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let total = 0;
  let result = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      total += slice.byteLength;
      result += decoder.decode(slice, { stream: true });
      if (total >= maxBytes) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel error
    }
  }
  result += decoder.decode();
  return result;
}

async function fetchViaRemoteBrowser(
  url: string,
  config: { url: string; apiKey: string },
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<{ html: string; finalUrl: string; httpStatus: number } | null> {
  try {
    const response = await fetchImpl(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        url,
        formats: ["html"],
        onlyMainContent: false,
      }),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      html?: string;
      data?: { html?: string; metadata?: { sourceURL?: string; statusCode?: number } };
      finalUrl?: string;
      statusCode?: number;
    };
    const html = payload.html ?? payload.data?.html;
    if (typeof html !== "string" || html.length < 50) return null;
    return {
      html: html.slice(0, MAX_BYTES_PER_PAGE),
      finalUrl: payload.data?.metadata?.sourceURL ?? payload.finalUrl ?? url,
      httpStatus: payload.data?.metadata?.statusCode ?? payload.statusCode ?? 200,
    };
  } catch {
    return null;
  }
}

async function fetchSinglePublicPage(
  rawUrl: string,
  pageTypeHint: BrowserPageResult["pageType"],
  options?: {
    timeoutMs?: number;
    dnsResolver?: DnsResolver;
    fetchImpl?: FetchLike;
    allowRemoteBrowser?: boolean;
  },
): Promise<{ page: BrowserPageResult; rawHtml: string }> {
  const timeoutMs = options?.timeoutMs ?? 8000;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = new Date().toISOString();

  const errorPage = (url: string, status: number, reason: string): { page: BrowserPageResult; rawHtml: string } => ({
    rawHtml: "",
    page: {
      requestedUrl: rawUrl,
      finalUrl: url,
      pageType: pageTypeHint,
      httpStatus: status,
      title: null,
      metaDescription: null,
      textExcerpt: "",
      emails: [],
      phones: [],
      socialLinks: [],
      whatsappDetected: false,
      whatsappSignals: [],
      ecommerceSignals: [],
      supportChannels: [],
      pricingHints: [],
      growthSignals: [],
      leadershipMentions: [],
      fetchedAt: now,
      fetchMethod: "http_ssrf_safe",
      fetchError: reason,
    },
  });

  let currentUrl = rawUrl;
  let finalUrl = rawUrl;
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validation = await validatePublicFetchUrl(currentUrl, {
      dnsResolver: options?.dnsResolver,
    });
    if (!validation.ok) {
      return errorPage(currentUrl, 0, validation.reason);
    }
    finalUrl = validation.url.toString();

    try {
      response = await fetchImpl(finalUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": "SalesAgentResearch/1.0 (+public-business-research)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
        },
      });
    } catch (error) {
      const reason =
        error instanceof Error && error.name === "TimeoutError"
          ? "Website request timed out."
          : "Website request failed or host unreachable.";
      return errorPage(finalUrl, 0, reason);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        return errorPage(finalUrl, response.status, "Invalid or excessive redirects.");
      }
      try {
        currentUrl = new URL(location, finalUrl).toString();
      } catch {
        return errorPage(finalUrl, response.status, "Malformed redirect URL.");
      }
      continue;
    }
    break;
  }

  let html = "";
  let httpStatus = response?.status ?? 0;
  let fetchMethod: BrowserPageResult["fetchMethod"] = "http_ssrf_safe";

  if (response && response.status < 400) {
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml") &&
      !contentType.includes("text/plain")
    ) {
      return errorPage(finalUrl, response.status, `Unsupported content type (${contentType.split(";")[0]}).`);
    }
    html = await readBoundedHtml(response, MAX_BYTES_PER_PAGE);
  } else {
    // Optional remote headless browser fallback for JS-gated or blocked public pages (never social/CAPTCHA bypass)
    const browserConfig = options?.allowRemoteBrowser !== false ? getSalesAgentBrowserProviderConfig() : { url: null, apiKey: null, configured: false };
    const parsedFinal = parseHttpOrHttpsUrl(finalUrl);
    if (browserConfig.configured && browserConfig.url && browserConfig.apiKey && parsedFinal && !isRestrictedSocialDomain(parsedFinal.hostname)) {
      const remote = await fetchViaRemoteBrowser(
        finalUrl,
        { url: browserConfig.url, apiKey: browserConfig.apiKey },
        fetchImpl,
        Math.min(timeoutMs + 6000, 15_000),
      );
      if (remote) {
        html = remote.html;
        finalUrl = remote.finalUrl;
        httpStatus = remote.httpStatus;
        fetchMethod = "remote_browser";
      }
    }
    if (!html) {
      return errorPage(finalUrl, httpStatus, `Public website returned HTTP ${httpStatus || 0}.`);
    }
  }

  const meta = extractWebsiteMetadata(html, finalUrl, httpStatus, now);
  const ecommerceSignals = detectEcommerceSignals(html);
  const whatsappSignals = detectWhatsAppSignals(html, meta.textExcerpt);
  const supportChannels = detectSupportChannels(html, meta.textExcerpt, meta.emails, meta.phones);
  const pricingHints = extractPricingHints(meta.textExcerpt);
  const growthSignals = extractGrowthSignals(meta.textExcerpt);
  const leadershipMentions = extractLeadershipMentionsFromText(meta.textExcerpt, finalUrl);

  return {
    rawHtml: html,
    page: {
      requestedUrl: rawUrl,
      finalUrl,
      pageType: pageTypeHint === "other" ? classifyPageType(finalUrl) : pageTypeHint,
      httpStatus,
      title: meta.title,
      metaDescription: meta.metaDescription,
      textExcerpt: meta.textExcerpt.slice(0, 3600),
      emails: meta.emails,
      phones: meta.phones,
      socialLinks: meta.socialLinks,
      whatsappDetected: whatsappSignals.length > 0,
      whatsappSignals,
      ecommerceSignals,
      supportChannels,
      pricingHints,
      growthSignals,
      leadershipMentions,
      fetchedAt: now,
      fetchMethod,
      fetchError: null,
    },
  };
}

/**
 * Browser Research Agent: navigates a public business website safely (SSRF-guarded,
 * no restricted social scraping, no anti-bot/CAPTCHA bypass) across homepage and
 * key subpages (contact, FAQ, about, shipping/returns, team) to gather verified evidence.
 */
export async function runBrowserResearch(input: {
  websiteUrl: string;
  additionalUrls?: string[];
  maxPages?: number;
  timeoutMs?: number;
  dnsResolver?: DnsResolver;
  fetchImpl?: FetchLike;
}): Promise<BrowserResearchReport> {
  const maxPages = Math.max(1, Math.min(input.maxPages ?? 5, 8));
  const parsed = parseHttpOrHttpsUrl(input.websiteUrl);
  const retrievedAt = new Date().toISOString();

  if (!parsed || isRestrictedSocialDomain(parsed.hostname)) {
    return {
      primaryUrl: input.websiteUrl,
      normalizedDomain: normalizeDomain(input.websiteUrl),
      pages: [],
      failedUrls: [{ url: input.websiteUrl, reason: "Invalid or restricted domain." }],
      companyLinkedInUrl: null,
      allEmails: [],
      allPhones: [],
      ecommerceStack: [],
      supportChannels: [],
      whatsappDetected: false,
      whatsappSignals: [],
      pricingHints: [],
      growthSignals: [],
      leadershipMentions: [],
      socialLinks: {},
      retrievedAt,
    };
  }

  const allowedHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const homeResult = await fetchSinglePublicPage(parsed.toString(), "homepage", {
    timeoutMs: input.timeoutMs,
    dnsResolver: input.dnsResolver,
    fetchImpl: input.fetchImpl,
  });

  const pages: BrowserPageResult[] = [];
  const failedUrls: Array<{ url: string; reason: string }> = [];
  const visited = new Set<string>([parsed.toString(), homeResult.page.finalUrl]);

  if (homeResult.page.fetchError) {
    failedUrls.push({ url: homeResult.page.requestedUrl, reason: homeResult.page.fetchError });
  } else {
    pages.push(homeResult.page);
  }

  // Queue additional URLs on the exact same domain (e.g. source_url or Tavily hits)
  const queue: Array<{ url: string; pageType: BrowserPageResult["pageType"] }> = [];
  for (const extra of input.additionalUrls ?? []) {
    const parsedExtra = parseHttpOrHttpsUrl(extra);
    if (!parsedExtra) continue;
    const host = parsedExtra.hostname.toLowerCase().replace(/^www\./, "");
    if (host === allowedHost && !visited.has(parsedExtra.toString())) {
      visited.add(parsedExtra.toString());
      queue.push({ url: parsedExtra.toString(), pageType: classifyPageType(parsedExtra.toString()) });
    }
  }

  // Discover high-signal internal links from homepage HTML
  if (homeResult.rawHtml) {
    const discovered = discoverInternalLinks(homeResult.rawHtml, homeResult.page.finalUrl, allowedHost);
    for (const item of discovered) {
      if (!visited.has(item.url)) {
        visited.add(item.url);
        queue.push(item);
      }
    }
  }

  // Add fallback common subpaths if queue is sparse (only probe if maxPages allows)
  if (queue.length < 3) {
    const origin = new URL(homeResult.page.finalUrl || parsed.toString()).origin;
    for (const sub of COMMON_SUBPATHS) {
      const url = `${origin}${sub.path}`;
      if (!visited.has(url)) {
        visited.add(url);
        queue.push({ url, pageType: sub.pageType });
      }
      if (queue.length >= maxPages + 2) break;
    }
  }

  const remainingBudget = Math.max(0, maxPages - pages.length);
  const toFetch = queue.slice(0, remainingBudget);

  if (toFetch.length > 0) {
    const subResults = await Promise.all(
      toFetch.map((target) =>
        fetchSinglePublicPage(target.url, target.pageType, {
          timeoutMs: input.timeoutMs ?? 6500,
          dnsResolver: input.dnsResolver,
          fetchImpl: input.fetchImpl,
          allowRemoteBrowser: false,
        }),
      ),
    );
    for (const result of subResults) {
      if (result.page.fetchError) {
        failedUrls.push({ url: result.page.requestedUrl, reason: result.page.fetchError });
      } else if (result.page.textExcerpt.length >= 60) {
        pages.push(result.page);
      }
    }
  }

  const emails = new Set<string>();
  const phones = new Set<string>();
  const ecommerceStack = new Set<string>();
  const supportChannels = new Set<string>();
  const whatsappSignals = new Set<string>();
  const pricingHints = new Set<string>();
  const growthSignals = new Set<string>();
  const socialLinks: Record<string, string> = {};
  const leadershipMentions: BrowserResearchReport["leadershipMentions"] = [];
  const seenLeaders = new Set<string>();

  for (const page of pages) {
    for (const e of page.emails) emails.add(e);
    for (const p of page.phones) phones.add(p);
    for (const s of page.ecommerceSignals) ecommerceStack.add(s);
    for (const c of page.supportChannels) supportChannels.add(c);
    for (const w of page.whatsappSignals) whatsappSignals.add(w);
    for (const pr of page.pricingHints) pricingHints.add(pr);
    for (const g of page.growthSignals) growthSignals.add(g);
    for (const link of page.socialLinks) {
      if (!socialLinks[link.platform]) {
        socialLinks[link.platform] = link.url;
      }
    }
    for (const leader of page.leadershipMentions) {
      const key = leader.name.toLowerCase();
      if (!seenLeaders.has(key)) {
        seenLeaders.add(key);
        leadershipMentions.push(leader);
      }
    }
  }

  const companyLinkedInUrl =
    socialLinks.linkedin && /linkedin\.com\/company\//i.test(socialLinks.linkedin)
      ? socialLinks.linkedin
      : socialLinks.linkedin ?? null;

  return {
    primaryUrl: pages[0]?.finalUrl ?? parsed.toString(),
    normalizedDomain: normalizeDomain(pages[0]?.finalUrl ?? parsed.toString()),
    pages,
    failedUrls,
    companyLinkedInUrl,
    allEmails: Array.from(emails).slice(0, 8),
    allPhones: Array.from(phones).slice(0, 8),
    ecommerceStack: Array.from(ecommerceStack),
    supportChannels: Array.from(supportChannels),
    whatsappDetected: whatsappSignals.size > 0,
    whatsappSignals: Array.from(whatsappSignals),
    pricingHints: Array.from(pricingHints).slice(0, 5),
    growthSignals: Array.from(growthSignals).slice(0, 6),
    leadershipMentions: leadershipMentions.slice(0, 6),
    socialLinks,
    retrievedAt,
  };
}
