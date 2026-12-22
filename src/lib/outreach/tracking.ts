import crypto from "node:crypto";
import net from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getPublicSiteOrigin,
  getSalesAgentGmailConfig,
  getSalesAgentTrackingSecret,
  getSalesAgentUnsubscribeSecret,
} from "@/lib/config/env";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { UUID_REGEX } from "@/lib/discovery/types";
import type { Database, JsonValue } from "@/types/database";
import { escapeHtml } from "./gmail/client";
import type { GmailApiMessage } from "./gmail/client";
import { getGmailHeader, extractEmailAddress, extractPlainTextFromGmailPayload } from "./gmail/client";
import { prepareEmailHtmlForDelivery } from "./rich-text";
import { isContactSuppressed } from "./suppression";

/** Exact valid 43-byte 1x1 transparent GIF buffer */
export const TRACKING_PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export const TRACKING_TOKEN_TTL_DAYS = 180;
export const PREFETCH_WINDOW_SECONDS = 10;
export const TRACKING_DEDUPE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

export type TrackingEventType =
  | "opened"
  | "opened_proxy"
  | "opened_automated"
  | "clicked"
  | "clicked_scanner"
  | "delivered"
  | "bounced";

export type TrackingClientCategory =
  | "standard_client"
  | "google_image_proxy"
  | "yahoo_image_proxy"
  | "apple_mpp_proxy"
  | "security_scanner"
  | "prefetched_immediately";

export interface TrackingClientClassification {
  category: TrackingClientCategory;
  isAutomated: boolean;
  isProxy: boolean;
  isLikelyHuman: boolean;
  label: string;
  explanation: string;
}

export interface TrackingTokenPayload {
  v: 1;
  k: "o" | "c";
  tid: string; // trackingId
  bid: string; // businessId
  cid: string; // campaignId
  pid: string; // prospectId
  did: string; // draftId
  u?: string; // destination URL (click only)
  lid?: string; // short hash of URL (click only)
  iat: number;
  exp: number;
}

export interface EmailTrackingContext {
  trackingId: string;
  businessId: string;
  campaignId: string;
  prospectId: string;
  draftId: string;
  sentAtUnix?: number;
}

function deriveDomainSubkey(masterSecret: string): string {
  return crypto
    .createHmac("sha256", masterSecret)
    .update("salesagent-email-tracking-v1")
    .digest("hex");
}

/**
 * Resolves the server-only HMAC signing key for tracking tokens.
 * Prefers dedicated `SALES_AGENT_TRACKING_SECRET`, then derives a domain-separated
 * subkey from `SALES_AGENT_UNSUBSCRIBE_SECRET` or `SALES_AGENT_TOKEN_ENCRYPTION_KEY`
 * so native tracking works immediately on existing Vercel Gmail OAuth deployments
 * without requiring an extra manual secret. Never exposes raw secrets.
 */
export function resolveTrackingSigningSecret(override?: string | null): string | null {
  if (override !== undefined) {
    return override && override.length >= 16 ? override : null;
  }
  const dedicated = getSalesAgentTrackingSecret();
  if (dedicated && dedicated.length >= 16) return dedicated;
  const unsub = getSalesAgentUnsubscribeSecret();
  if (unsub && unsub.length >= 16) return deriveDomainSubkey(unsub);
  const encKey = getSalesAgentGmailConfig().encryptionKey;
  if (encKey && encKey.length >= 32) return deriveDomainSubkey(encKey);
  return null;
}

/**
 * Returns the public HTTPS origin for tracking pixels and click redirect links.
 * Prefers `NEXT_PUBLIC_SITE_URL`, falling back to Vercel's automatic production host
 * when present. Rejects non-HTTP(S) origins.
 */
export function getTrackingPublicOrigin(override?: string | null): string | null {
  if (override !== undefined) {
    return override ? override.replace(/\/+$/, "") : null;
  }
  const explicit = getPublicSiteOrigin();
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;

  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd && !/[/?#@\s]/.test(vercelProd) && !/^localhost\b/i.test(vercelProd)) {
    return `https://${vercelProd.replace(/\/+$/, "")}`;
  }
  return null;
}

function signEncoded(encoded: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
}

function isPrivateOrBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!lower) return true;
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "metadata.google.internal"
  ) {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) {
      return true;
    }
    return false;
  }
  return false;
}

/**
 * Strict open-redirect guard for click-tracking URLs.
 * Only permits safe external http(s) URLs with no embedded credentials,
 * no loopback/private hosts, and never wraps unsubscribe or tracking URLs.
 */
export function validateSafeTrackingRedirectUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\r\n\0\t]/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  if (isPrivateOrBlockedHostname(parsed.hostname)) return null;

  const lowerPath = parsed.pathname.toLowerCase();
  if (lowerPath.startsWith("/api/unsubscribe") || lowerPath.startsWith("/api/track/")) {
    return null;
  }
  return parsed.toString();
}

export function createTrackingToken(
  input: Omit<TrackingTokenPayload, "v" | "iat" | "exp"> & { iat?: number },
  options?: { secretOverride?: string | null; ttlDays?: number },
): string | null {
  const secret = resolveTrackingSigningSecret(options?.secretOverride);
  if (!secret) return null;

  if (
    !input.tid ||
    input.tid.length > 80 ||
    !UUID_REGEX.test(input.bid) ||
    !UUID_REGEX.test(input.cid) ||
    !UUID_REGEX.test(input.pid) ||
    !UUID_REGEX.test(input.did)
  ) {
    return null;
  }

  let safeUrl: string | undefined;
  let linkId: string | undefined;
  if (input.k === "c") {
    const validated = input.u ? validateSafeTrackingRedirectUrl(input.u) : null;
    if (!validated) return null;
    safeUrl = validated;
    linkId =
      input.lid ||
      crypto.createHash("sha256").update(validated).digest("base64url").slice(0, 12);
  }

  const now = input.iat ?? Math.floor(Date.now() / 1000);
  const ttlDays = options?.ttlDays ?? TRACKING_TOKEN_TTL_DAYS;
  const payload: TrackingTokenPayload = {
    v: 1,
    k: input.k,
    tid: input.tid,
    bid: input.bid,
    cid: input.cid,
    pid: input.pid,
    did: input.did,
    ...(safeUrl ? { u: safeUrl, lid: linkId } : {}),
    iat: now,
    exp: now + ttlDays * 86_400,
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signEncoded(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyTrackingToken(
  token: string,
  expectedKind: "o" | "c",
  options?: { secretOverride?: string | null; nowUnix?: number },
): TrackingTokenPayload | null {
  const secret = resolveTrackingSigningSecret(options?.secretOverride);
  if (!secret || !token || token.length > 4096) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expected = signEncoded(encoded, secret);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<TrackingTokenPayload>;
    if (!decoded || decoded.v !== 1 || decoded.k !== expectedKind) return null;
    if (
      typeof decoded.tid !== "string" ||
      !decoded.tid ||
      decoded.tid.length > 80 ||
      typeof decoded.bid !== "string" ||
      !UUID_REGEX.test(decoded.bid) ||
      typeof decoded.cid !== "string" ||
      !UUID_REGEX.test(decoded.cid) ||
      typeof decoded.pid !== "string" ||
      !UUID_REGEX.test(decoded.pid) ||
      typeof decoded.did !== "string" ||
      !UUID_REGEX.test(decoded.did) ||
      typeof decoded.iat !== "number" ||
      typeof decoded.exp !== "number"
    ) {
      return null;
    }

    const now = options?.nowUnix ?? Math.floor(Date.now() / 1000);
    if (decoded.exp < now) return null;

    if (expectedKind === "c") {
      if (typeof decoded.u !== "string") return null;
      const safeUrl = validateSafeTrackingRedirectUrl(decoded.u);
      if (!safeUrl) return null;
      return {
        v: 1,
        k: "c",
        tid: decoded.tid,
        bid: decoded.bid,
        cid: decoded.cid,
        pid: decoded.pid,
        did: decoded.did,
        u: safeUrl,
        lid: typeof decoded.lid === "string" ? decoded.lid.slice(0, 24) : undefined,
        iat: decoded.iat,
        exp: decoded.exp,
      };
    }

    return {
      v: 1,
      k: "o",
      tid: decoded.tid,
      bid: decoded.bid,
      cid: decoded.cid,
      pid: decoded.pid,
      did: decoded.did,
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

export function buildOpenTrackingUrl(
  ctx: EmailTrackingContext,
  options?: { originOverride?: string | null; secretOverride?: string | null },
): string | null {
  const origin = getTrackingPublicOrigin(options?.originOverride);
  if (!origin) return null;
  const token = createTrackingToken(
    {
      k: "o",
      tid: ctx.trackingId,
      bid: ctx.businessId,
      cid: ctx.campaignId,
      pid: ctx.prospectId,
      did: ctx.draftId,
      iat: ctx.sentAtUnix,
    },
    { secretOverride: options?.secretOverride },
  );
  if (!token) return null;
  return `${origin}/api/track/open?t=${encodeURIComponent(token)}`;
}

export function buildClickTrackingUrl(
  ctx: EmailTrackingContext,
  destinationUrl: string,
  options?: { originOverride?: string | null; secretOverride?: string | null },
): string | null {
  const origin = getTrackingPublicOrigin(options?.originOverride);
  if (!origin) return null;
  const token = createTrackingToken(
    {
      k: "c",
      tid: ctx.trackingId,
      bid: ctx.businessId,
      cid: ctx.campaignId,
      pid: ctx.prospectId,
      did: ctx.draftId,
      u: destinationUrl,
      iat: ctx.sentAtUnix,
    },
    { secretOverride: options?.secretOverride },
  );
  if (!token) return null;
  return `${origin}/api/track/click?t=${encodeURIComponent(token)}`;
}

const URL_IN_TEXT_REGEX = /\b((?:https?:\/\/|www\.)[^\s<>"'`]+)/gi;

function splitTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0 && /[.,;:!?)'"\]]$/.test(url)) {
    const ch = url.slice(-1);
    // Keep balanced closing paren inside Wikipedia-style URLs
    if (ch === ")") {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes <= opens) break;
    }
    trailing = ch + trailing;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

/**
 * Converts a plain-text email body into safe HTML paragraphs and rewrites external
 * links into signed click-tracking redirects in the HTML part ONLY.
 * - The `text/plain` MIME part remains clean and unaltered.
 * - Unsubscribe links and existing `/api/track/` links are NEVER wrapped.
 * - The user's Gmail signature HTML is NEVER mutated.
 */
export function buildTrackedHtmlEmailBody(input: {
  plainBody: string;
  context: EmailTrackingContext;
  originOverride?: string | null;
  secretOverride?: string | null;
}): {
  htmlBody: string;
  pixelUrl: string | null;
  linksTracked: number;
  trackingEnabled: boolean;
} {
  const normalized = input.plainBody.replace(/\r\n/g, "\n").trim();
  const pixelUrl = buildOpenTrackingUrl(input.context, {
    originOverride: input.originOverride,
    secretOverride: input.secretOverride,
  });

  if (!normalized) {
    return {
      htmlBody: "",
      pixelUrl,
      linksTracked: 0,
      trackingEnabled: Boolean(pixelUrl),
    };
  }

  let linksTracked = 0;

  const paragraphs = normalized.split(/\n{2,}/).map((para) => {
    const renderedLines = para.split("\n").map((line) => {
      let out = "";
      let lastIndex = 0;
      URL_IN_TEXT_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = URL_IN_TEXT_REGEX.exec(line)) !== null) {
        const start = match.index;
        const rawMatched = match[1];
        out += escapeHtml(line.slice(lastIndex, start));

        const { url, trailing } = splitTrailingPunctuation(rawMatched);
        const candidateHref = /^www\./i.test(url) ? `https://${url}` : url;
        const trackedUrl = buildClickTrackingUrl(input.context, candidateHref, {
          originOverride: input.originOverride,
          secretOverride: input.secretOverride,
        });

        if (trackedUrl) {
          linksTracked++;
          out += `<a href="${escapeHtml(trackedUrl)}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline;">${escapeHtml(url)}</a>${escapeHtml(trailing)}`;
        } else {
          const safeHref = validateSafeTrackingRedirectUrl(candidateHref);
          if (safeHref) {
            out += `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline;">${escapeHtml(url)}</a>${escapeHtml(trailing)}`;
          } else {
            out += escapeHtml(rawMatched);
          }
        }
        lastIndex = start + rawMatched.length;
      }
      out += escapeHtml(line.slice(lastIndex));
      return out;
    });
    return `<p style="margin:0 0 12px 0;">${renderedLines.join("<br>")}</p>`;
  });

  return {
    htmlBody: paragraphs.join("\n"),
    pixelUrl,
    linksTracked,
    trackingEnabled: Boolean(pixelUrl),
  };
}

/**
 * Prepares sanitized rich-text email HTML (from the inline editor) for delivery:
 * - Defense-in-depth re-sanitization via `prepareEmailHtmlForDelivery`
 * - Gmail/Outlook-compatible inline margins, list padding, and link styles
 * - Signed click-tracking redirects on external `http(s)` anchors ONLY
 *   (never wraps `mailto:`, `/api/unsubscribe`, or `/api/track/` links)
 * - Always returns the formatted `htmlBody` even when tracking is disabled so
 *   bold/italic/underline/lists/links/alignment are faithfully delivered.
 */
export function buildTrackedFromSanitizedHtml(input: {
  sanitizedHtml: string;
  context: EmailTrackingContext;
  originOverride?: string | null;
  secretOverride?: string | null;
}): {
  htmlBody: string;
  pixelUrl: string | null;
  linksTracked: number;
  trackingEnabled: boolean;
} {
  const pixelUrl = buildOpenTrackingUrl(input.context, {
    originOverride: input.originOverride,
    secretOverride: input.secretOverride,
  });

  const prepared = prepareEmailHtmlForDelivery(input.sanitizedHtml, {
    rewriteHref: pixelUrl
      ? (safeHref) => {
          if (/^mailto:/i.test(safeHref)) return null;
          if (!validateSafeTrackingRedirectUrl(safeHref)) return null;
          return buildClickTrackingUrl(input.context, safeHref, {
            originOverride: input.originOverride,
            secretOverride: input.secretOverride,
          });
        }
      : undefined,
  });

  return {
    htmlBody: prepared.htmlBody,
    pixelUrl,
    linksTracked: prepared.linksTracked,
    trackingEnabled: Boolean(pixelUrl),
  };
}

const SCANNER_UA_REGEX =
  /\b(barracuda|mimecast|proofpoint|safelinks|atp|symantec|forcepoint|ironport|messagelabs|sophos|fireeye|checkpoint|fortimail|microsoft\s+office|ms-office|slackbot|linkedinbot|twitterbot|facebookexternalhit|whatsapp|discordbot|telegrambot|headlesschrome|phantomjs|python-requests|curl\/|wget\/|go-http-client|java\/|httpclient|okhttp|axios\/|node-fetch|undici|crawler|spider|scanner|preview|prefetch|bingpreview)\b/i;

/**
 * Classifies an open pixel or click request to avoid falsely reporting automated
 * fetches (Apple Mail Privacy Protection, security scanners, immediate prefetch)
 * as confirmed human opens.
 */
export function classifyTrackingRequest(input: {
  userAgent: string | null;
  sentAtUnix: number;
  kind: "open" | "click";
  nowUnix?: number;
  purposeHeader?: string | null;
}): TrackingClientClassification {
  const ua = (input.userAgent ?? "").trim();
  const now = input.nowUnix ?? Math.floor(Date.now() / 1000);
  const purpose = (input.purposeHeader ?? "").trim().toLowerCase();
  const elapsedSeconds = now - input.sentAtUnix;

  // 1. Explicit prefetch headers
  if (purpose.includes("prefetch") || purpose.includes("preview")) {
    return {
      category: "security_scanner",
      isAutomated: true,
      isProxy: false,
      isLikelyHuman: false,
      label: "Automated prefetch",
      explanation: "Mail client or gateway sent a prefetch/preview header.",
    };
  }

  // 2. Known security gateways, bots, link-previewers, CLI tools
  if (SCANNER_UA_REGEX.test(ua)) {
    return {
      category: "security_scanner",
      isAutomated: true,
      isProxy: false,
      isLikelyHuman: false,
      label: "Security scanner / bot",
      explanation: "Automated email security gateway or preview bot fetched this URL.",
    };
  }

  // 3. Apple Mail Privacy Protection typically uses a bare `Mozilla/5.0` UA via Apple proxy
  if (input.kind === "open" && (ua === "Mozilla/5.0" || /^Mozilla\/5\.0\s*\(compatible\)$/i.test(ua))) {
    return {
      category: "apple_mpp_proxy",
      isAutomated: true,
      isProxy: true,
      isLikelyHuman: false,
      label: "Apple Mail Privacy Proxy",
      explanation:
        "Bare proxy User-Agent characteristic of Apple Mail Privacy Protection (MPP), which preloads images automatically even when unread.",
    };
  }

  // 4. Google Image Proxy (Gmail web/app)
  if (/googleimageproxy|ggpht\.com/i.test(ua)) {
    return {
      category: "google_image_proxy",
      isAutomated: false,
      isProxy: true,
      isLikelyHuman: false,
      label: "Google Image Proxy (Gmail)",
      explanation:
        "Fetched via Gmail's image proxy — typically indicates the email was displayed, though Gmail may cache/prefetch or trigger when viewing your own Sent folder.",
    };
  }

  // 5. Yahoo Mail Proxy
  if (/yahoomailproxy/i.test(ua)) {
    return {
      category: "yahoo_image_proxy",
      isAutomated: false,
      isProxy: true,
      isLikelyHuman: false,
      label: "Yahoo Mail Proxy",
      explanation:
        "Fetched via Yahoo's image proxy — may reflect display or proxy caching rather than guaranteed human reading.",
    };
  }

  // 6. Immediate post-send automated scan window (<10 seconds after sending)
  if (elapsedSeconds >= 0 && elapsedSeconds < PREFETCH_WINDOW_SECONDS) {
    return {
      category: "prefetched_immediately",
      isAutomated: true,
      isProxy: false,
      isLikelyHuman: false,
      label: "Immediate post-send fetch",
      explanation: `Fetched only ${elapsedSeconds}s after sending, strongly indicating an automated gateway scan or sender preview rather than a recipient open.`,
    };
  }

  return {
    category: "standard_client",
    isAutomated: false,
    isProxy: false,
    isLikelyHuman: true,
    label: input.kind === "open" ? "Unproxied email client (likely human)" : "Standard browser (likely human)",
    explanation:
      input.kind === "open"
        ? "No known proxy or scanner signature detected, though email open pixels cannot guarantee 100% human reading."
        : "Standard browser navigation detected after initial send window.",
  };
}

export interface DetectedGmailBounce {
  isBounce: boolean;
  failedRecipient: string | null;
  reason: string;
}

const BOUNCE_SENDER_REGEX = /^(?:mailer-daemon|postmaster|mail[-_]?daemon|noreply-bounce)@/i;
const BOUNCE_SUBJECT_REGEX =
  /\b(delivery status notification|undeliverable|mail delivery failed|returned mail|address not found|message blocked|could not be delivered|delivery failure|delivery incomplete|permanent failure)\b/i;
const BOUNCE_BODY_REGEX =
  /\b(address not found|user unknown|mailbox unavailable|no such user|does not exist|recipient rejected|550[\s-]|554[\s-]|5\.1\.1|5\.2\.1|4\.2\.2|message wasn't delivered|delivery has failed|your message to .+ couldn't be delivered)\b/i;

/**
 * Deterministically detects Delivery Status Notification (DSN) bounce messages
 * so Gmail sync records them as `bounced`, suppresses future sends, and NEVER
 * misclassifies them as a prospect reply or generates a follow-up draft.
 */
export function detectGmailBounceDsn(message: GmailApiMessage): DetectedGmailBounce {
  const fromAddr = extractEmailAddress(getGmailHeader(message, "From")) ?? "";
  const subject = getGmailHeader(message, "Subject") ?? "";
  const contentType = (getGmailHeader(message, "Content-Type") ?? "").toLowerCase();
  const autoSubmitted = (getGmailHeader(message, "Auto-Submitted") ?? "").toLowerCase();
  const bodyText = extractPlainTextFromGmailPayload(message.payload) || message.snippet || "";

  const senderIsDaemon = BOUNCE_SENDER_REGEX.test(fromAddr);
  const subjectIsBounce = BOUNCE_SUBJECT_REGEX.test(subject);
  const isDeliveryReport =
    contentType.includes("delivery-status") ||
    (contentType.includes("multipart/report") && /delivery|bounce|fail/i.test(`${subject} ${bodyText}`));
  const bodyIsBounce = BOUNCE_BODY_REGEX.test(bodyText);

  const isBounce =
    isDeliveryReport ||
    (senderIsDaemon && (subjectIsBounce || bodyIsBounce)) ||
    (subjectIsBounce && bodyIsBounce) ||
    (autoSubmitted.includes("auto-replied") && subjectIsBounce);

  if (!isBounce) {
    return { isBounce: false, failedRecipient: null, reason: "" };
  }

  // Extract bounced recipient email (prefer explicit DSN lines or "to <addr>")
  const failedHeader = getGmailHeader(message, "X-Failed-Recipients");
  let failedRecipient = failedHeader ? extractEmailAddress(failedHeader) : null;
  if (!failedRecipient) {
    const recipientMatch = bodyText.match(
      /(?:your message (?:wasn't|could not be|was not) delivered to|final-recipient:\s*rfc822;\s*|original-recipient:\s*rfc822;\s*|couldn't be delivered to|failed.*?\bto\b)\s*<?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})>?/i,
    );
    if (recipientMatch) {
      failedRecipient = recipientMatch[1].toLowerCase();
    }
  }

  const smtpCodeMatch = bodyText.match(/\b([45]\d{2}(?:\s+[45]\.\d+\.\d+)?\s+[^\n.]{6,100})/);
  const reason = smtpCodeMatch
    ? smtpCodeMatch[1].trim()
    : subject.trim().slice(0, 120) || "Delivery Status Notification bounce received.";

  return { isBounce: true, failedRecipient, reason };
}

export async function recordEmailTrackingEvent(
  supabase: SupabaseClient<Database>,
  input: {
    businessId: string;
    campaignId: string;
    prospectId: string;
    draftId: string;
    trackingId: string;
    eventType: TrackingEventType;
    clientCategory: TrackingClientCategory;
    isAutomated: boolean;
    isProxy: boolean;
    label: string;
    explanation: string;
    targetUrl?: string | null;
    linkId?: string | null;
    gmailMessageId?: string | null;
    gmailThreadId?: string | null;
    provider?: string | null;
    providerEventId?: string | null;
    occurredAt?: string;
    respectOptOut?: boolean;
  },
): Promise<{ recorded: boolean; duplicate: boolean; skippedSuppressed: boolean }> {
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const occurredMs = Date.parse(occurredAt) || Date.now();

  // Respect opt-outs/suppressions for open/click analytics (still allow bounce/delivered records)
  if (
    input.respectOptOut !== false &&
    (input.eventType === "opened" ||
      input.eventType === "opened_proxy" ||
      input.eventType === "opened_automated" ||
      input.eventType === "clicked" ||
      input.eventType === "clicked_scanner")
  ) {
    const suppression = await isContactSuppressed(supabase, {
      businessId: input.businessId,
      prospectId: input.prospectId,
    });
    if (suppression.suppressed) {
      return { recorded: false, duplicate: false, skippedSuppressed: true };
    }
  }

  // Deterministic deduplication key (10-minute bucket for opens/clicks; unique provider ID for bounce/delivered)
  const bucket = Math.floor(occurredMs / TRACKING_DEDUPE_WINDOW_MS);
  const dedupeKey =
    input.eventType === "bounced" || input.eventType === "delivered"
      ? `${input.trackingId}:${input.eventType}:${input.providerEventId ?? input.gmailMessageId ?? "1"}`
      : `${input.trackingId}:${input.eventType}:${input.clientCategory}:${input.linkId ?? "open"}:${bucket}`;

  const caps = await detectExecutionSchemaCapabilities(supabase, {
    adminSupabase: supabase,
  });

  // 1. Optional dedicated table (migration 005) when applied
  if (caps.migration005Applied) {
    const { error: trackErr } = await supabase
      .from("sales_email_tracking_events" as never)
      .insert({
        business_id: input.businessId,
        campaign_id: input.campaignId,
        prospect_id: input.prospectId,
        draft_id: input.draftId,
        tracking_id: input.trackingId,
        event_type: input.eventType,
        client_category: input.clientCategory,
        is_automated: input.isAutomated,
        is_proxy: input.isProxy,
        target_url: input.targetUrl ?? null,
        gmail_message_id: input.gmailMessageId ?? null,
        gmail_thread_id: input.gmailThreadId ?? null,
        provider: input.provider ?? null,
        dedupe_key: dedupeKey,
        metadata: {
          label: input.label,
          explanation: input.explanation,
        },
        occurred_at: occurredAt,
      } as never);
    if (trackErr?.code === "23505") {
      return { recorded: false, duplicate: true, skippedSuppressed: false };
    }
  }

  // 2. Check existing `sales_activities` (migration 001 — always available!) for dedupe
  const { data: existingActs } = await supabase
    .from("sales_activities")
    .select("id, metadata")
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .eq("prospect_id", input.prospectId)
    .eq("draft_id", input.draftId)
    .eq("activity_type", "note")
    .order("occurred_at", { ascending: false })
    .limit(40);

  const isDuplicate = (existingActs ?? []).some((row) => {
    const meta = row.metadata;
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return false;
    return (meta as Record<string, unknown>).dedupe_key === dedupeKey;
  });

  if (isDuplicate) {
    return { recorded: false, duplicate: true, skippedSuppressed: false };
  }

  // Lookup Gmail message/thread IDs if caller didn't supply them (e.g. open/click HTTP hit)
  let gmailMessageId = input.gmailMessageId ?? null;
  let gmailThreadId = input.gmailThreadId ?? null;
  if (!gmailMessageId && !gmailThreadId && caps.migration004Applied) {
    const { data: thread } = await supabase
      .from("sales_gmail_threads")
      .select("gmail_message_id, gmail_thread_id")
      .eq("business_id", input.businessId)
      .eq("draft_id", input.draftId)
      .eq("direction", "outbound")
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (thread) {
      gmailMessageId = thread.gmail_message_id;
      gmailThreadId = thread.gmail_thread_id;
    }
  }

  const summary =
    input.eventType === "clicked"
      ? `Email link clicked (${input.label}): ${input.targetUrl ?? "link"}`
      : input.eventType === "clicked_scanner"
        ? `Automated link scan (${input.label}): ${input.targetUrl ?? "link"}`
        : input.eventType === "bounced"
          ? `Email bounced (DSN): ${input.explanation}`
          : input.eventType === "delivered"
            ? `Email delivery confirmed by ${input.provider ?? "provider"}.`
            : input.eventType === "opened"
              ? `Email opened (${input.label}).`
              : input.eventType === "opened_proxy"
                ? `Email image loaded via proxy (${input.label}).`
                : `Automated image fetch detected (${input.label}) — not a confirmed human open.`;

  await supabase.from("sales_activities").insert({
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: input.prospectId,
    draft_id: input.draftId,
    activity_type: "note",
    channel: "email",
    summary,
    metadata: {
      event_kind: "email_tracking",
      tracking_id: input.trackingId,
      tracking_event_type: input.eventType,
      client_category: input.clientCategory,
      is_automated: input.isAutomated,
      is_proxy: input.isProxy,
      label: input.label,
      explanation: input.explanation,
      target_url: input.targetUrl ?? null,
      gmail_message_id: gmailMessageId,
      gmail_thread_id: gmailThreadId,
      provider: input.provider ?? (gmailMessageId ? "gmail" : null),
      provider_event_id: input.providerEventId ?? null,
      dedupe_key: dedupeKey,
    } as unknown as JsonValue,
    occurred_at: occurredAt,
  });

  // Also mirror into migration 003 `sales_outreach_events` when applied
  if (caps.migration003Applied) {
    const mapped003 =
      input.eventType === "opened" || input.eventType === "opened_proxy"
        ? "opened"
        : input.eventType === "clicked"
          ? "clicked"
          : input.eventType === "bounced" || input.eventType === "delivered"
            ? input.eventType
            : null;
    if (mapped003) {
      const { data: msg } = await supabase
        .from("sales_outreach_messages")
        .select("id")
        .eq("business_id", input.businessId)
        .eq("draft_id", input.draftId)
        .eq("direction", "outbound")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (msg?.id) {
        await supabase.from("sales_outreach_events").insert({
          business_id: input.businessId,
          campaign_id: input.campaignId,
          prospect_id: input.prospectId,
          message_id: msg.id,
          event_type: mapped003,
          provider_event_id: dedupeKey,
          payload: {
            tracking_id: input.trackingId,
            client_category: input.clientCategory,
            is_automated: input.isAutomated,
            is_proxy: input.isProxy,
            target_url: input.targetUrl ?? null,
            gmail_message_id: gmailMessageId,
            gmail_thread_id: gmailThreadId,
          } as unknown as JsonValue,
          occurred_at: occurredAt,
        });
      }
    }
  }

  return { recorded: true, duplicate: false, skippedSuppressed: false };
}
