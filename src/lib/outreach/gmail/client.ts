const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Minimum Gmail API scopes required for:
 *   - Sending approved personalised outreach emails (`gmail.send`)
 *   - Verifying connected mailbox address, reading History API events, and
 *     reading reply bodies for Reply Intelligence classification (`gmail.readonly`)
 */
export const GMAIL_REQUIRED_SCOPES = Object.freeze([
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").trim();
}

function encodeMimeHeaderWord(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

export function buildGmailAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  loginHint?: string | null;
}): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_REQUIRED_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", input.state);
  if (input.loginHint && EMAIL_PATTERN.test(input.loginHint.trim())) {
    url.searchParams.set("login_hint", input.loginHint.trim().toLowerCase());
  }
  return url.toString();
}

export interface GoogleTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number;
  scopes: string[];
}

export async function exchangeGmailAuthCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; tokens: GoogleTokenResponse } | { ok: false; message: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(12_000),
      body: new URLSearchParams({
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });
    if (!res.ok) {
      return { ok: false, message: `Google token exchange failed (HTTP ${res.status}).` };
    }
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!json.access_token) {
      return { ok: false, message: "Google did not return an access token." };
    }
    return {
      ok: true,
      tokens: {
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? null,
        expiresInSeconds: Math.max(60, Number(json.expires_in ?? 3600) || 3600),
        scopes: typeof json.scope === "string"
          ? json.scope.split(/\s+/).filter(Boolean)
          : [],
      },
    };
  } catch {
    return { ok: false, message: "Network error exchanging Google OAuth authorization code." };
  }
}

export async function refreshGmailAccessToken(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | { ok: true; accessToken: string; expiresInSeconds: number; scopes: string[] }
  | { ok: false; revoked: boolean; message: string }
> {
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(12_000),
      body: new URLSearchParams({
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        grant_type: "refresh_token",
      }).toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const revoked = res.status === 400 && /invalid_grant/i.test(text);
      return {
        ok: false,
        revoked,
        message: revoked
          ? "Gmail authorization was revoked or expired. Reconnect in Settings."
          : `Failed to refresh Gmail access token (HTTP ${res.status}).`,
      };
    }
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!json.access_token) {
      return { ok: false, revoked: false, message: "Google returned no access token on refresh." };
    }
    return {
      ok: true,
      accessToken: json.access_token,
      expiresInSeconds: Math.max(60, Number(json.expires_in ?? 3600) || 3600),
      scopes: typeof json.scope === "string"
        ? json.scope.split(/\s+/).filter(Boolean)
        : [],
    };
  } catch {
    return { ok: false, revoked: false, message: "Network error refreshing Gmail access token." };
  }
}

export async function revokeGoogleToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(8_000),
      body: new URLSearchParams({ token }).toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getGmailProfile(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<
  | { ok: true; emailAddress: string; historyId: string | null }
  | { ok: false; message: string }
> {
  try {
    const res = await fetchImpl(`${GMAIL_API_BASE}/profile`, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, message: `Unable to fetch Gmail profile (HTTP ${res.status}).` };
    }
    const json = (await res.json()) as { emailAddress?: string; historyId?: string };
    if (!json.emailAddress || !EMAIL_PATTERN.test(json.emailAddress)) {
      return { ok: false, message: "Gmail profile did not contain a valid email address." };
    }
    return {
      ok: true,
      emailAddress: json.emailAddress.trim().toLowerCase(),
      historyId: json.historyId ? String(json.historyId) : null,
    };
  } catch {
    return { ok: false, message: "Network error verifying Gmail profile." };
  }
}

export interface GmailSendAsSignature {
  sendAsEmail: string;
  displayName: string | null;
  htmlSignature: string | null;
  plainTextSignature: string | null;
  isPrimary: boolean;
}

function decodeHtmlEntitiesBasic(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely converts an HTML Gmail signature to clean readable plain text while
 * preserving line breaks and distinct link URLs.
 */
export function htmlSignatureToPlainText(html: string): string {
  if (!html || !html.trim()) return "";
  let s = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  // Convert anchor tags preserving distinct href URLs
  s = s.replace(/<a\s+[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const cleanText = decodeHtmlEntitiesBasic(inner.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    const cleanHref = decodeHtmlEntitiesBasic(href).trim();
    if (!cleanHref || /^(javascript|data):/i.test(cleanHref)) return cleanText;
    if (/^mailto:/i.test(cleanHref)) {
      const addr = cleanHref.slice(7);
      return cleanText && cleanText.toLowerCase() !== addr.toLowerCase() ? `${cleanText} (${addr})` : addr;
    }
    if (!cleanText || cleanText === cleanHref || cleanText.replace(/^https?:\/\//i, "") === cleanHref.replace(/^https?:\/\//i, "")) {
      return cleanText || cleanHref;
    }
    return `${cleanText} (${cleanHref})`;
  });

  s = s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:div|p|tr|li|h[1-6])>/gi, "\n")
    .replace(/<(?:div|p|tr|li|h[1-6])[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  s = decodeHtmlEntitiesBasic(s)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return s;
}

/**
 * Converts a plain-text email body into safe HTML preserving paragraphs and line breaks.
 * Escapes all user/content HTML characters to prevent injection.
 */
export function plainBodyToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  return normalized
    .split(/\n{2,}/)
    .map((para) => `<p style="margin:0 0 12px 0;">${escapeHtml(para).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

function normalizeForSignatureMatch(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Checks whether an outgoing email body already contains the configured signature
 * (or a standard Gmail signature block) so threaded follow-ups/replies never duplicate it.
 */
export function bodyAlreadyContainsSignature(
  plainBody: string,
  plainSignature: string | null | undefined,
  htmlSignature: string | null | undefined,
): boolean {
  if (/class=["'][^"']*gmail_signature[^"']*["']/i.test(plainBody)) return true;
  if (/(?:^|\n)--\s*\n/.test(plainBody.replace(/\r\n/g, "\n"))) return true;

  const candidatePlain =
    plainSignature?.trim() || (htmlSignature ? htmlSignatureToPlainText(htmlSignature) : "");
  if (!candidatePlain) return false;

  const normalizedBody = normalizeForSignatureMatch(plainBody);
  const meaningfulLines = candidatePlain
    .split("\n")
    .map((l) => normalizeForSignatureMatch(l))
    .filter((l) => l.length >= 6);

  if (meaningfulLines.length === 0) return false;

  const normalizedFullSig = normalizeForSignatureMatch(candidatePlain);
  if (normalizedFullSig.length >= 10 && normalizedBody.includes(normalizedFullSig)) {
    return true;
  }

  // Match if at least 2 distinct signature lines (or the sole long line) already appear
  const hits = meaningfulLines.filter((line) => normalizedBody.includes(line));
  if (meaningfulLines.length === 1 && hits.length === 1 && meaningfulLines[0].length >= 12) {
    return true;
  }
  return hits.length >= 2;
}

/**
 * Retrieves the configured Gmail send-as signature strictly via read-only GET.
 * Supported under the ALREADY-GRANTED `https://www.googleapis.com/auth/gmail.readonly` scope.
 * Never modifies the user's Gmail settings or signature.
 */
export async function getGmailSendAsSignature(
  accessToken: string,
  sendAsEmail: string,
  fetchImpl: typeof fetch = fetch,
): Promise<
  | { ok: true; signature: GmailSendAsSignature }
  | { ok: false; status: number; message: string }
> {
  const target = sendAsEmail.trim().toLowerCase();
  try {
    const directRes = await fetchImpl(
      `${GMAIL_API_BASE}/settings/sendAs/${encodeURIComponent(target)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8_000),
      },
    );

    if (directRes.ok) {
      const json = (await directRes.json()) as {
        sendAsEmail?: string;
        displayName?: string;
        signature?: string;
        isPrimary?: boolean;
      };
      const htmlSig = typeof json.signature === "string" && json.signature.trim()
        ? json.signature.trim()
        : null;
      return {
        ok: true,
        signature: {
          sendAsEmail: (json.sendAsEmail ?? target).trim().toLowerCase(),
          displayName: json.displayName?.trim() || null,
          htmlSignature: htmlSig,
          plainTextSignature: htmlSig ? htmlSignatureToPlainText(htmlSig) || null : null,
          isPrimary: Boolean(json.isPrimary),
        },
      };
    }

    // Fallback to sendAs list if direct lookup didn't match alias casing
    if (directRes.status === 404) {
      const listRes = await fetchImpl(`${GMAIL_API_BASE}/settings/sendAs`, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8_000),
      });
      if (listRes.ok) {
        const listJson = (await listRes.json()) as {
          sendAs?: Array<{
            sendAsEmail?: string;
            displayName?: string;
            signature?: string;
            isPrimary?: boolean;
          }>;
        };
        const entries = listJson.sendAs ?? [];
        const picked =
          entries.find((e) => e.sendAsEmail?.toLowerCase() === target) ??
          entries.find((e) => e.isPrimary) ??
          entries[0];
        if (picked) {
          const htmlSig = typeof picked.signature === "string" && picked.signature.trim()
            ? picked.signature.trim()
            : null;
          return {
            ok: true,
            signature: {
              sendAsEmail: (picked.sendAsEmail ?? target).trim().toLowerCase(),
              displayName: picked.displayName?.trim() || null,
              htmlSignature: htmlSig,
              plainTextSignature: htmlSig ? htmlSignatureToPlainText(htmlSig) || null : null,
              isPrimary: Boolean(picked.isPrimary),
            },
          };
        }
      }
    }

    return {
      ok: false,
      status: directRes.status,
      message: `Unable to read Gmail signature (HTTP ${directRes.status}).`,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "Network error reading Gmail signature.",
    };
  }
}

function formatFromHeader(email: string, displayName?: string | null): string {
  const cleanEmail = sanitizeHeaderValue(email);
  if (!displayName?.trim()) return cleanEmail;
  const cleanName = sanitizeHeaderValue(displayName).replace(/["\\<>]/g, "");
  if (!cleanName) return cleanEmail;
  const encoded = /^[\x20-\x7E]*$/.test(cleanName)
    ? `"${cleanName}"`
    : encodeMimeHeaderWord(cleanName);
  return `${encoded} <${cleanEmail}>`;
}

/**
 * Builds an RFC 2822 UTF-8 MIME message encoded in base64url for the official
 * Gmail API `users.messages.send` endpoint.
 * - Strictly sanitizes headers against CRLF injection.
 * - Appends Gmail signature cleanly (avoiding duplicates in threaded replies/follow-ups).
 * - Uses `multipart/alternative` (both `text/plain` and `text/html`) whenever an HTML
 *   signature or HTML body is present, preserving exact Gmail formatting.
 */
export function buildRawMimeMessage(input: {
  from: string;
  fromDisplayName?: string | null;
  to: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  htmlBody?: string | null;
  plainSignature?: string | null;
  htmlSignature?: string | null;
  replyTo?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  unsubscribeUrl?: string | null;
  trackingPixelUrl?: string | null;
}): { raw: string; signatureAppended: boolean } {
  const from = formatFromHeader(input.from, input.fromDisplayName);
  const to = sanitizeHeaderValue(input.to);
  if (!EMAIL_PATTERN.test(to)) {
    throw new Error("Invalid recipient email address.");
  }

  const alreadySigned = bodyAlreadyContainsSignature(
    input.body,
    input.plainSignature,
    input.htmlSignature,
  );
  const cleanHtmlSig = !alreadySigned && input.htmlSignature?.trim() ? input.htmlSignature.trim() : null;
  const cleanPlainSig =
    !alreadySigned
      ? input.plainSignature?.trim() || (cleanHtmlSig ? htmlSignatureToPlainText(cleanHtmlSig) : null)
      : null;
  const signatureAppended = Boolean(cleanHtmlSig || cleanPlainSig);

  const plainParts: string[] = [input.body.trim()];
  if (cleanPlainSig) {
    plainParts.push(`-- \n${cleanPlainSig}`);
  }
  if (input.unsubscribeUrl?.trim()) {
    plainParts.push(`---\nTo opt out of future emails: ${input.unsubscribeUrl.trim()}`);
  }
  const finalPlain = plainParts.join("\n\n").replace(/\r?\n/g, "\r\n");

  const safePixelUrl =
    input.trackingPixelUrl?.trim() && /^https?:\/\//i.test(input.trackingPixelUrl.trim())
      ? sanitizeHeaderValue(input.trackingPixelUrl.trim())
      : null;

  const useMultipart = Boolean(cleanHtmlSig || input.htmlBody?.trim() || safePixelUrl);

  const headers: string[] = [
    `From: ${from}`,
    `To: ${to}`,
  ];
  const safeCc = (input.cc ?? [])
    .map((addr) => sanitizeHeaderValue(addr).toLowerCase())
    .filter((addr) => EMAIL_PATTERN.test(addr));
  if (safeCc.length > 0) {
    headers.push(`Cc: ${Array.from(new Set(safeCc)).join(", ")}`);
  }
  const safeBcc = (input.bcc ?? [])
    .map((addr) => sanitizeHeaderValue(addr).toLowerCase())
    .filter((addr) => EMAIL_PATTERN.test(addr));
  if (safeBcc.length > 0) {
    headers.push(`Bcc: ${Array.from(new Set(safeBcc)).join(", ")}`);
  }
  headers.push(`Subject: ${encodeMimeHeaderWord(input.subject)}`);
  headers.push(`MIME-Version: 1.0`);

  if (input.replyTo && EMAIL_PATTERN.test(input.replyTo.trim())) {
    headers.push(`Reply-To: ${sanitizeHeaderValue(input.replyTo)}`);
  }
  if (input.inReplyTo?.trim()) {
    const cleanRef = sanitizeHeaderValue(input.inReplyTo);
    headers.push(`In-Reply-To: ${cleanRef}`);
    headers.push(`References: ${sanitizeHeaderValue(input.references || cleanRef)}`);
  }
  if (input.unsubscribeUrl?.trim()) {
    const cleanUrl = sanitizeHeaderValue(input.unsubscribeUrl);
    if (/^https?:\/\//i.test(cleanUrl)) {
      headers.push(`List-Unsubscribe: <${cleanUrl}>`);
      headers.push(`List-Unsubscribe-Post: List-Unsubscribe=One-Click`);
    }
  }

  if (!useMultipart) {
    headers.push(`Content-Type: text/plain; charset=UTF-8`);
    headers.push(`Content-Transfer-Encoding: 8bit`);
    const raw = `${headers.join("\r\n")}\r\n\r\n${finalPlain}`;
    return { raw: Buffer.from(raw, "utf8").toString("base64url"), signatureAppended };
  }

  const boundary = `sa_alt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);

  const htmlSegments: string[] = [
    input.htmlBody?.trim() || plainBodyToHtml(input.body),
  ];
  if (cleanHtmlSig) {
    htmlSegments.push(
      `<div dir="ltr" class="gmail_signature" data-sa-signature="true" style="margin-top:16px;">${cleanHtmlSig}</div>`,
    );
  }
  if (input.unsubscribeUrl?.trim()) {
    const safeUrl = escapeHtml(sanitizeHeaderValue(input.unsubscribeUrl));
    htmlSegments.push(
      `<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0 12px 0;">` +
        `<p style="font-size:12px;color:#6b7280;margin:0;">To opt out of future emails: <a href="${safeUrl}">${safeUrl}</a></p>`,
    );
  }
  if (safePixelUrl) {
    const escapedPixel = escapeHtml(safePixelUrl);
    htmlSegments.push(
      `<img src="${escapedPixel}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;opacity:0;margin:0;padding:0;" />`,
    );
  }
  const finalHtml = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827;">\n${htmlSegments.join("\n")}\n</body></html>`;

  const multipart = [
    ...headers,
    "",
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    "",
    finalPlain,
    "",
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    "",
    finalHtml.replace(/\r?\n/g, "\r\n"),
    "",
    `--${boundary}--`,
  ].join("\r\n");

  return {
    raw: Buffer.from(multipart, "utf8").toString("base64url"),
    signatureAppended,
  };
}

export type GmailSendResult =
  | {
      ok: true;
      provider: "gmail";
      messageId: string;
      threadId: string;
      rfcMessageId: string | null;
      signatureAppended: boolean;
    }
  | {
      ok: false;
      provider: "gmail";
      errorCode: "invalid_recipient" | "rate_limited" | "unauthorized" | "provider_error";
      message: string;
      retryable: boolean;
    };

export async function sendGmailMessage(input: {
  accessToken: string;
  from: string;
  fromDisplayName?: string | null;
  to: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  htmlBody?: string | null;
  plainSignature?: string | null;
  htmlSignature?: string | null;
  replyTo?: string | null;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  unsubscribeUrl?: string | null;
  trackingPixelUrl?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<GmailSendResult> {
  const recipient = input.to.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(recipient)) {
    return {
      ok: false,
      provider: "gmail",
      errorCode: "invalid_recipient",
      message: "Recipient email address is invalid.",
      retryable: false,
    };
  }

  let built: { raw: string; signatureAppended: boolean };
  try {
    built = buildRawMimeMessage({
      from: input.from,
      fromDisplayName: input.fromDisplayName,
      to: recipient,
      cc: input.cc,
      bcc: input.bcc,
      subject: input.subject,
      body: input.text,
      htmlBody: input.htmlBody,
      plainSignature: input.plainSignature,
      htmlSignature: input.htmlSignature,
      replyTo: input.replyTo,
      inReplyTo: input.inReplyTo,
      references: input.references,
      unsubscribeUrl: input.unsubscribeUrl,
      trackingPixelUrl: input.trackingPixelUrl,
    });
  } catch (err) {
    return {
      ok: false,
      provider: "gmail",
      errorCode: "invalid_recipient",
      message: err instanceof Error ? err.message : "Invalid email payload.",
      retryable: false,
    };
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  const payload: { raw: string; threadId?: string } = { raw: built.raw };
  if (input.threadId?.trim()) {
    payload.threadId = input.threadId.trim();
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchImpl(`${GMAIL_API_BASE}/messages/send`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify(payload),
      });

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          provider: "gmail",
          errorCode: "unauthorized",
          message: "Gmail API rejected authorization. Reconnect Gmail in Settings.",
          retryable: false,
        };
      }
      if (res.status === 429) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        return {
          ok: false,
          provider: "gmail",
          errorCode: "rate_limited",
          message: "Gmail API rate limit reached. Please retry shortly.",
          retryable: true,
        };
      }
      if (res.status >= 500) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        return {
          ok: false,
          provider: "gmail",
          errorCode: "provider_error",
          message: `Gmail server error (HTTP ${res.status}).`,
          retryable: true,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          provider: "gmail",
          errorCode: "provider_error",
          message: `Gmail rejected send request (HTTP ${res.status}).`,
          retryable: false,
        };
      }

      const json = (await res.json()) as { id?: string; threadId?: string };
      if (!json.id || !json.threadId) {
        return {
          ok: false,
          provider: "gmail",
          errorCode: "provider_error",
          message: "Gmail API did not return message ID and thread ID.",
          retryable: false,
        };
      }

      // Fetch RFC Message-ID header best-effort so future follow-ups thread properly
      let rfcMessageId: string | null = null;
      try {
        const metaRes = await fetchImpl(
          `${GMAIL_API_BASE}/messages/${encodeURIComponent(json.id)}?format=metadata&metadataHeaders=Message-ID`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${input.accessToken}` },
            signal: AbortSignal.timeout(6_000),
          },
        );
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as {
            payload?: { headers?: Array<{ name?: string; value?: string }> };
          };
          const header = meta.payload?.headers?.find(
            (h) => h.name?.toLowerCase() === "message-id",
          );
          if (header?.value) rfcMessageId = header.value.trim();
        }
      } catch {
        // Non-fatal: threadId still threads inside Gmail
      }

      return {
        ok: true,
        provider: "gmail",
        messageId: json.id,
        threadId: json.threadId,
        rfcMessageId,
        signatureAppended: built.signatureAppended,
      };
    } catch {
      if (attempt === 0) continue;
      return {
        ok: false,
        provider: "gmail",
        errorCode: "provider_error",
        message: "Network error communicating with Gmail API.",
        retryable: true,
      };
    }
  }

  return {
    ok: false,
    provider: "gmail",
    errorCode: "provider_error",
    message: "Gmail send exhausted retries.",
    retryable: true,
  };
}

export interface GmailHeader {
  name?: string;
  value?: string;
}

export interface GmailMessagePayloadPart {
  mimeType?: string;
  body?: { data?: string };
  headers?: GmailHeader[];
  parts?: GmailMessagePayloadPart[];
}

export interface GmailApiMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: GmailMessagePayloadPart;
}

export function getGmailHeader(message: GmailApiMessage, name: string): string | null {
  const lower = name.toLowerCase();
  const hit = message.payload?.headers?.find((h) => h.name?.toLowerCase() === lower);
  return hit?.value?.trim() || null;
}

export function extractEmailAddress(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const angleMatch = headerValue.match(/<([^>\s]+@[^>\s]+)>/);
  const raw = angleMatch ? angleMatch[1] : headerValue;
  const addrMatch = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/);
  return addrMatch ? addrMatch[0].toLowerCase() : null;
}

function decodeBase64Url(input: string): string {
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function stripQuotedReplyLines(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    if (/^On .+ wrote:\s*$/i.test(line.trim())) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break;
    if (line.trimStart().startsWith(">")) continue;
    kept.push(line);
  }
  const cleaned = kept.join("\n").trim();
  return cleaned || text.trim();
}

export function extractPlainTextFromGmailPayload(
  payload: GmailMessagePayloadPart | undefined,
): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return stripQuotedReplyLines(decodeBase64Url(payload.body.data));
  }
  if (payload.parts?.length) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data) {
        return stripQuotedReplyLines(decodeBase64Url(part.body.data));
      }
    }
    for (const part of payload.parts) {
      const nested = extractPlainTextFromGmailPayload(part);
      if (nested) return nested;
    }
  }
  if (payload.mimeType === "text/html" && payload.body?.data) {
    const html = decodeBase64Url(payload.body.data);
    return stripQuotedReplyLines(
      html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    );
  }
  return "";
}

export async function listGmailHistoryAddedMessages(input: {
  accessToken: string;
  startHistoryId: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | { ok: true; messageIds: string[]; latestHistoryId: string }
  | { ok: false; historyExpired: boolean; message: string }
> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const messageIds = new Set<string>();
  let latestHistoryId = input.startHistoryId;
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page++) {
    const url = new URL(`${GMAIL_API_BASE}/history`);
    url.searchParams.set("startHistoryId", input.startHistoryId);
    url.searchParams.set("historyTypes", "messageAdded");
    url.searchParams.set("maxResults", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    try {
      const res = await fetchImpl(url.toString(), {
        method: "GET",
        headers: { Authorization: `Bearer ${input.accessToken}` },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 404) {
        return {
          ok: false,
          historyExpired: true,
          message: "Gmail history cursor expired; falling back to tracked threads only.",
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          historyExpired: false,
          message: `Gmail history lookup failed (HTTP ${res.status}).`,
        };
      }
      const json = (await res.json()) as {
        history?: Array<{ messagesAdded?: Array<{ message?: { id?: string } }> }>;
        historyId?: string;
        nextPageToken?: string;
      };
      if (json.historyId) latestHistoryId = String(json.historyId);
      for (const h of json.history ?? []) {
        for (const added of h.messagesAdded ?? []) {
          if (added.message?.id) messageIds.add(added.message.id);
        }
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    } catch {
      return {
        ok: false,
        historyExpired: false,
        message: "Network error querying Gmail history.",
      };
    }
  }

  return { ok: true, messageIds: Array.from(messageIds), latestHistoryId };
}

export async function getGmailMessage(
  accessToken: string,
  messageId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GmailApiMessage | null> {
  try {
    const res = await fetchImpl(
      `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}?format=full`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as GmailApiMessage;
  } catch {
    return null;
  }
}

export async function getGmailThread(
  accessToken: string,
  threadId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; messages: GmailApiMessage[] } | null> {
  try {
    const res = await fetchImpl(
      `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}?format=full`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { id: string; messages?: GmailApiMessage[] };
    return { id: json.id, messages: json.messages ?? [] };
  } catch {
    return null;
  }
}
