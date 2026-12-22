import crypto from "node:crypto";
import { getSalesAgentResendConfig } from "@/lib/config/env";

const RESEND_SEND_URL = "https://api.resend.com/emails";

export interface SendEmailInput {
  to: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string | null;
  idempotencyKey: string;
  unsubscribeUrl?: string | null;
  replyTo?: string | null;
  tags?: Array<{ name: string; value: string }>;
  configOverride?: { apiKey: string | null; from: string | null; replyTo?: string | null };
  fetchImpl?: typeof fetch;
}

export type SendEmailResult =
  | { ok: true; provider: "resend"; messageId: string; status: "sent" }
  | {
      ok: false;
      provider: "resend";
      errorCode: "unconfigured" | "invalid_recipient" | "rate_limited" | "provider_error";
      message: string;
      retryable: boolean;
    };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendEmailViaResend(input: SendEmailInput): Promise<SendEmailResult> {
  const config = input.configOverride ?? getSalesAgentResendConfig();
  if (!config.apiKey || !config.from) {
    return {
      ok: false,
      provider: "resend",
      errorCode: "unconfigured",
      message: "Email sending requires SALES_AGENT_RESEND_API_KEY and SALES_AGENT_EMAIL_FROM.",
      retryable: false,
    };
  }

  const recipient = input.to.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(recipient)) {
    return {
      ok: false,
      provider: "resend",
      errorCode: "invalid_recipient",
      message: "Recipient email address is invalid.",
      retryable: false,
    };
  }

  const headers: Record<string, string> = {};
  if (input.unsubscribeUrl) {
    headers["List-Unsubscribe"] = `<${input.unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  const bodyText = input.unsubscribeUrl
    ? `${input.text.trim()}\n\n---\nTo opt out of future emails: ${input.unsubscribeUrl}`
    : input.text.trim();

  const fetchImpl = input.fetchImpl ?? fetch;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetchImpl(RESEND_SEND_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
          "Idempotency-Key": input.idempotencyKey.slice(0, 200),
        },
        signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({
          from: config.from,
          to: [recipient],
          cc: input.cc && input.cc.length > 0 ? input.cc : undefined,
          bcc: input.bcc && input.bcc.length > 0 ? input.bcc : undefined,
          reply_to: input.replyTo ?? config.replyTo ?? undefined,
          subject: input.subject.slice(0, 200),
          text: bodyText,
          html: input.html || undefined,
          headers: Object.keys(headers).length > 0 ? headers : undefined,
          tags: input.tags?.slice(0, 6),
        }),
      });

      if (response.status === 429) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        return {
          ok: false,
          provider: "resend",
          errorCode: "rate_limited",
          message: "Resend rate limit reached. Retry later.",
          retryable: true,
        };
      }

      if (response.status >= 500) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        return {
          ok: false,
          provider: "resend",
          errorCode: "provider_error",
          message: `Resend server error (HTTP ${response.status}).`,
          retryable: true,
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          provider: "resend",
          errorCode: "provider_error",
          message: `Resend rejected message (HTTP ${response.status}).`,
          retryable: false,
        };
      }

      const json = (await response.json()) as { id?: string };
      if (!json.id) {
        return {
          ok: false,
          provider: "resend",
          errorCode: "provider_error",
          message: "Resend did not return a message ID.",
          retryable: false,
        };
      }

      return { ok: true, provider: "resend", messageId: json.id, status: "sent" };
    } catch {
      if (attempt === 0) continue;
      return {
        ok: false,
        provider: "resend",
        errorCode: "provider_error",
        message: "Network failure communicating with Resend.",
        retryable: true,
      };
    }
  }

  return {
    ok: false,
    provider: "resend",
    errorCode: "provider_error",
    message: "Email send exhausted retries.",
    retryable: true,
  };
}

/**
 * Verifies Svix/Resend webhook HMAC-SHA256 signatures (svix-id, svix-timestamp, svix-signature).
 * Fails closed when secret is missing or timestamp skew exceeds 5 minutes.
 */
export function verifyResendWebhookSignature(input: {
  rawBody: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secretOverride?: string | null;
}): boolean {
  const secret =
    input.secretOverride !== undefined
      ? input.secretOverride
      : getSalesAgentResendConfig().webhookSecret;
  if (!secret || !input.svixId || !input.svixTimestamp || !input.svixSignature) {
    return false;
  }

  const ts = Number.parseInt(input.svixTimestamp, 10);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    return false;
  }

  const strippedSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = Buffer.from(strippedSecret, "base64");
  const signedContent = `${input.svixId}.${input.svixTimestamp}.${input.rawBody}`;
  const expected = crypto.createHmac("sha256", key).update(signedContent).digest("base64");

  const providedSigs = input.svixSignature
    .split(/\s+/)
    .map((entry) => entry.split(",")[1])
    .filter((v): v is string => Boolean(v));

  for (const sig of providedSigs) {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}
