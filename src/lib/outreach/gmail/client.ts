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

/**
 * Builds an RFC 2822 UTF-8 plain-text MIME message encoded in base64url
 * for the official Gmail API `users.messages.send` endpoint.
 * All headers are strictly sanitized against CRLF injection.
 */
export function buildRawMimeMessage(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
  replyTo?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  unsubscribeUrl?: string | null;
}): string {
  const from = sanitizeHeaderValue(input.from);
  const to = sanitizeHeaderValue(input.to);
  if (!EMAIL_PATTERN.test(to)) {
    throw new Error("Invalid recipient email address.");
  }

  const lines: string[] = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeMimeHeaderWord(input.subject)}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
  ];

  if (input.replyTo && EMAIL_PATTERN.test(input.replyTo.trim())) {
    lines.push(`Reply-To: ${sanitizeHeaderValue(input.replyTo)}`);
  }
  if (input.inReplyTo?.trim()) {
    const cleanRef = sanitizeHeaderValue(input.inReplyTo);
    lines.push(`In-Reply-To: ${cleanRef}`);
    lines.push(`References: ${sanitizeHeaderValue(input.references || cleanRef)}`);
  }
  if (input.unsubscribeUrl?.trim()) {
    const cleanUrl = sanitizeHeaderValue(input.unsubscribeUrl);
    if (/^https?:\/\//i.test(cleanUrl)) {
      lines.push(`List-Unsubscribe: <${cleanUrl}>`);
      lines.push(`List-Unsubscribe-Post: List-Unsubscribe=One-Click`);
    }
  }

  const bodyText = input.unsubscribeUrl?.trim()
    ? `${input.body.trim()}\n\n---\nTo opt out of future emails: ${input.unsubscribeUrl.trim()}`
    : input.body.trim();

  const raw = `${lines.join("\r\n")}\r\n\r\n${bodyText.replace(/\r?\n/g, "\r\n")}`;
  return Buffer.from(raw, "utf8").toString("base64url");
}

export type GmailSendResult =
  | {
      ok: true;
      provider: "gmail";
      messageId: string;
      threadId: string;
      rfcMessageId: string | null;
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
  to: string;
  subject: string;
  text: string;
  replyTo?: string | null;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  unsubscribeUrl?: string | null;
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

  let raw: string;
  try {
    raw = buildRawMimeMessage({
      from: input.from,
      to: recipient,
      subject: input.subject,
      body: input.text,
      replyTo: input.replyTo,
      inReplyTo: input.inReplyTo,
      references: input.references,
      unsubscribeUrl: input.unsubscribeUrl,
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
  const payload: { raw: string; threadId?: string } = { raw };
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
