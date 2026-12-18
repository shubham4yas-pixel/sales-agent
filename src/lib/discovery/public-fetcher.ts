import type { ExtractedWebsiteInfo, SocialLinkEvidence } from "./types";
import { parseHttpOrHttpsUrl, validatePublicFetchUrl, type DnsResolver } from "./ssrf-guard";

const DEFAULT_FETCH_TIMEOUT_MS = 6000;
const MAX_HTML_BYTES = 512 * 1024; // 512 KB cap per page
const MAX_REDIRECTS = 3;

const IGNORED_EMAIL_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "wixpress.com",
  "sentry.io",
  "schema.org",
  "w3.org",
  "shopify.com",
]);

const WHATSAPP_WIDGET_VENDORS = [
  "interakt",
  "wati.io",
  "wati",
  "aisensy",
  "gupshup",
  "gallabox",
  "delightchat",
  "bik.ai",
  "zoko",
  "limechat",
  "quickreply",
  "tidio",
  "doubletick",
] as const;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    });
}

function cleanText(input: string | null | undefined, maxLength = 300): string | null {
  if (!input) return null;
  const decoded = decodeHtmlEntities(input).replace(/\s+/g, " ").trim();
  if (!decoded) return null;
  return decoded.length > maxLength ? `${decoded.slice(0, maxLength - 3).trim()}...` : decoded;
}

function extractMetaContent(html: string, attrName: string, attrValues: string[]): string | null {
  const metaTagRegex = /<meta\s+[^>]*>/gi;
  const lowerValues = attrValues.map((val) => val.toLowerCase());
  const tags = html.match(metaTagRegex) ?? [];

  for (const tag of tags) {
    const attrPattern = new RegExp(
      `${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
      "i",
    );
    const attrMatch = tag.match(attrPattern);
    const foundAttr = (attrMatch?.[1] ?? attrMatch?.[2] ?? attrMatch?.[3] ?? "").toLowerCase();
    if (!lowerValues.includes(foundAttr)) continue;

    const contentMatch = tag.match(
      /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
    );
    const content = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? "";
    const cleaned = cleanText(content, 500);
    if (cleaned) return cleaned;
  }

  return null;
}

function extractJsonLdBlocks(html: string): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [];
  const regex = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  let match: RegExpExecArray | null = regex.exec(html);
  while (match !== null) {
    const rawJson = match[1]?.trim();
    if (rawJson && rawJson.length <= 100_000) {
      try {
        const parsed: unknown = JSON.parse(rawJson);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === "object" && !Array.isArray(item)) {
              blocks.push(item as Record<string, unknown>);
            }
          }
        } else if (parsed && typeof parsed === "object") {
          const obj = parsed as Record<string, unknown>;
          if (Array.isArray(obj["@graph"])) {
            for (const node of obj["@graph"]) {
              if (node && typeof node === "object" && !Array.isArray(node)) {
                blocks.push(node as Record<string, unknown>);
              }
            }
          }
          blocks.push(obj);
        }
      } catch {
        // Ignore malformed JSON-LD blocks
      }
    }
    match = regex.exec(html);
  }

  return blocks;
}

function collectValidEmails(rawSources: string[]): string[] {
  const found = new Set<string>();
  const emailRegex = /\b([a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})\b/g;

  for (const source of rawSources) {
    let match: RegExpExecArray | null = emailRegex.exec(source);
    while (match !== null) {
      const email = match[1].toLowerCase();
      const domain = email.split("@")[1] ?? "";
      const isAssetExtension = /\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(email);
      if (!isAssetExtension && domain && !IGNORED_EMAIL_DOMAINS.has(domain)) {
        found.add(email);
      }
      if (found.size >= 5) return [...found];
      match = emailRegex.exec(source);
    }
  }

  return [...found];
}

function collectValidPhones(html: string, textContent: string): string[] {
  const found = new Set<string>();

  const telRegex = /href\s*=\s*["']tel:([^"'?]+)["']/gi;
  let telMatch: RegExpExecArray | null = telRegex.exec(html);
  while (telMatch !== null) {
    const cleaned = telMatch[1].replace(/[^\d+\-() ]/g, "").trim();
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) {
      found.add(cleaned);
    }
    if (found.size >= 5) return [...found];
    telMatch = telRegex.exec(html);
  }

  // Conservative match for +91 or international formatted phone numbers in visible text
  const textPhoneRegex = /(?:\+91[\s-]?)?(?:[6-9]\d{9})\b|\+\d{1,3}[\s-]?\d{3,5}[\s-]?\d{4,7}\b/g;
  let textMatch: RegExpExecArray | null = textPhoneRegex.exec(textContent);
  while (textMatch !== null) {
    const candidate = textMatch[0].trim();
    const digits = candidate.replace(/\D/g, "");
    if (digits.length >= 10 && digits.length <= 14) {
      found.add(candidate);
    }
    if (found.size >= 5) return [...found];
    textMatch = textPhoneRegex.exec(textContent);
  }

  return [...found];
}

function extractSocialLinksFromHtml(html: string): SocialLinkEvidence[] {
  const seenPlatforms = new Set<string>();
  const results: SocialLinkEvidence[] = [];
  const hrefRegex = /href\s*=\s*["'](https?:\/\/[^"'\s>]+)["']/gi;

  let match: RegExpExecArray | null = hrefRegex.exec(html);
  while (match !== null) {
    const rawHref = match[1];
    const parsed = parseHttpOrHttpsUrl(rawHref);
    if (parsed) {
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      let platform: string | null = null;
      if (host === "instagram.com" || host.endsWith(".instagram.com")) platform = "instagram";
      else if (host === "linkedin.com" || host.endsWith(".linkedin.com")) platform = "linkedin";
      else if (host === "facebook.com" || host === "fb.com") platform = "facebook";
      else if (host === "youtube.com" || host.endsWith(".youtube.com")) platform = "youtube";
      else if (host === "x.com" || host === "twitter.com") platform = "x";

      if (platform && !seenPlatforms.has(platform)) {
        seenPlatforms.add(platform);
        results.push({ platform, url: parsed.toString() });
      }
    }
    match = hrefRegex.exec(html);
  }

  return results;
}

function stripHtmlToText(html: string, maxChars = 4000): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const withoutTags = withoutScripts.replace(/<[^>]+>/g, " ");
  const decoded = decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
  return decoded.length > maxChars ? decoded.slice(0, maxChars) : decoded;
}

export function extractWebsiteMetadata(
  html: string,
  finalUrl: string,
  httpStatus: number,
  fetchedAt: string = new Date().toISOString(),
): ExtractedWebsiteInfo {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = cleanText(titleMatch?.[1] ?? null, 180);

  const metaDescription =
    extractMetaContent(html, "name", ["description"]) ??
    extractMetaContent(html, "property", ["og:description", "twitter:description"]);

  const ogSiteName = extractMetaContent(html, "property", ["og:site_name"]);
  const ogTitle = extractMetaContent(html, "property", ["og:title"]);

  const jsonLdBlocks = extractJsonLdBlocks(html);
  let ldName: string | null = null;
  let ldDescription: string | null = null;
  let ldEmail: string | null = null;
  let ldPhone: string | null = null;
  let ldCountry: string | null = null;
  let ldCity: string | null = null;
  let ldType: string | null = null;

  for (const block of jsonLdBlocks) {
    const rawType = typeof block["@type"] === "string" ? block["@type"] : null;
    if (rawType && /Organization|Store|LocalBusiness|Brand|Corporation|MedicalBusiness|EducationalOrganization/i.test(rawType)) {
      if (!ldType) ldType = rawType;
      if (!ldName && typeof block.name === "string") ldName = cleanText(block.name, 120);
      if (!ldDescription && typeof block.description === "string") {
        ldDescription = cleanText(block.description, 500);
      }
      if (!ldEmail && typeof block.email === "string") ldEmail = block.email.replace(/^mailto:/i, "").trim();
      if (!ldPhone && typeof block.telephone === "string") ldPhone = block.telephone.trim();

      const address = block.address;
      if (address && typeof address === "object" && !Array.isArray(address)) {
        const addrObj = address as Record<string, unknown>;
        if (!ldCity && typeof addrObj.addressLocality === "string") {
          ldCity = cleanText(addrObj.addressLocality, 80);
        }
        if (!ldCountry && typeof addrObj.addressCountry === "string") {
          ldCountry = cleanText(addrObj.addressCountry, 80);
        }
      }
    }
  }

  const textExcerpt = stripHtmlToText(html, 4000);
  const mailtoMatches: string[] = [];
  const mailtoRegex = /href\s*=\s*["']mailto:([^"'?]+)["']/gi;
  let mailtoMatch: RegExpExecArray | null = mailtoRegex.exec(html);
  while (mailtoMatch !== null) {
    mailtoMatches.push(decodeURIComponent(mailtoMatch[1]));
    mailtoMatch = mailtoRegex.exec(html);
  }

  const emails = collectValidEmails([
    ...(ldEmail ? [ldEmail] : []),
    ...mailtoMatches,
    textExcerpt,
  ]);
  const phones = collectValidPhones(html, `${ldPhone ?? ""} ${textExcerpt}`);

  const lowerHtml = html.toLowerCase();
  const whatsappSignals: string[] = [];
  if (lowerHtml.includes("wa.me/") || lowerHtml.includes("api.whatsapp.com") || lowerHtml.includes("whatsapp://")) {
    whatsappSignals.push("Direct WhatsApp link (wa.me / api.whatsapp.com)");
  }
  for (const vendor of WHATSAPP_WIDGET_VENDORS) {
    if (lowerHtml.includes(vendor)) {
      whatsappSignals.push(`Detected ${vendor} messaging widget/script`);
    }
  }
  if (
    whatsappSignals.length === 0 &&
    /\bwhatsapp\b/i.test(textExcerpt)
  ) {
    whatsappSignals.push("WhatsApp mentioned on public webpage");
  }

  const socialLinks = extractSocialLinksFromHtml(html);

  const companyNameHint =
    ldName ??
    ogSiteName ??
    (title ? title.split(/\s+[|\-–—:]\s+/)[0]?.trim() || title : null) ??
    ogTitle;

  const locationHint =
    [ldCity, ldCountry].filter(Boolean).join(", ") || null;

  return {
    finalUrl,
    httpStatus,
    title,
    metaDescription: metaDescription ?? ldDescription,
    companyNameHint: cleanText(companyNameHint, 140),
    emails,
    phones,
    whatsappDetected: whatsappSignals.length > 0,
    whatsappSignals: whatsappSignals.slice(0, 5),
    socialLinks,
    industryHint: ldType,
    locationHint,
    textExcerpt,
    fetchedAt,
    fetchError: null,
  };
}

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let result = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - totalBytes;
        if (remaining <= 0) break;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        totalBytes += slice.byteLength;
        result += decoder.decode(slice, { stream: true });
        if (totalBytes >= maxBytes) break;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancellation errors
    }
  }

  result += decoder.decode();
  return result;
}

export async function fetchPublicWebsite(
  rawUrl: string,
  options?: {
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
    dnsResolver?: DnsResolver;
    fetchImpl?: FetchLike;
  },
): Promise<ExtractedWebsiteInfo> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? MAX_HTML_BYTES;
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECTS;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = new Date().toISOString();

  const buildErrorResult = (url: string, httpStatus: number, message: string): ExtractedWebsiteInfo => ({
    finalUrl: url,
    httpStatus,
    title: null,
    metaDescription: null,
    companyNameHint: null,
    emails: [],
    phones: [],
    whatsappDetected: false,
    whatsappSignals: [],
    socialLinks: [],
    industryHint: null,
    locationHint: null,
    textExcerpt: "",
    fetchedAt: now,
    fetchError: message,
  });

  let currentUrl = rawUrl;
  let response: Response | null = null;
  let finalValidatedUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validation = await validatePublicFetchUrl(currentUrl, {
      dnsResolver: options?.dnsResolver,
    });
    if (!validation.ok) {
      return buildErrorResult(currentUrl, 0, validation.reason);
    }

    finalValidatedUrl = validation.url.toString();

    try {
      response = await fetchImpl(finalValidatedUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": "SalesAgentDiscovery/1.0 (+public-business-metadata)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
        },
      });
    } catch (error) {
      const reason =
        error instanceof Error && error.name === "TimeoutError"
          ? "Website request timed out."
          : "Website request failed or host unreachable.";
      return buildErrorResult(finalValidatedUrl, 0, reason);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        return buildErrorResult(finalValidatedUrl, response.status, "Redirect response missing Location header.");
      }
      if (hop === maxRedirects) {
        return buildErrorResult(finalValidatedUrl, response.status, "Exceeded maximum redirect hops.");
      }
      try {
        currentUrl = new URL(location, finalValidatedUrl).toString();
      } catch {
        return buildErrorResult(finalValidatedUrl, response.status, "Malformed redirect URL.");
      }
      continue;
    }

    break;
  }

  if (!response) {
    return buildErrorResult(finalValidatedUrl, 0, "No HTTP response received.");
  }

  if (response.status >= 400) {
    return buildErrorResult(
      finalValidatedUrl,
      response.status,
      `Public website returned HTTP ${response.status}.`,
    );
  }

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (
    contentType &&
    !contentType.includes("text/html") &&
    !contentType.includes("application/xhtml+xml") &&
    !contentType.includes("text/plain")
  ) {
    return buildErrorResult(
      finalValidatedUrl,
      response.status,
      `Unsupported content type (${contentType.split(";")[0]}).`,
    );
  }

  const bodyText = await readBoundedResponseText(response, maxBytes);
  return extractWebsiteMetadata(bodyText, finalValidatedUrl, response.status, now);
}
