import crypto from "node:crypto";
import { getPublicSiteOrigin, getSalesAgentUnsubscribeSecret } from "@/lib/config/env";

export interface UnsubscribeTokenPayload {
  businessId: string;
  prospectId: string;
  email: string;
  exp: number;
}

function signPayload(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function createUnsubscribeToken(
  payload: Omit<UnsubscribeTokenPayload, "exp">,
  options?: { secretOverride?: string | null; ttlDays?: number },
): string | null {
  const secret =
    options?.secretOverride !== undefined
      ? options.secretOverride
      : getSalesAgentUnsubscribeSecret();
  if (!secret || secret.length < 16) return null;

  const ttlDays = options?.ttlDays ?? 180;
  const fullPayload: UnsubscribeTokenPayload = {
    businessId: payload.businessId,
    prospectId: payload.prospectId,
    email: payload.email.trim().toLowerCase(),
    exp: Math.floor(Date.now() / 1000) + ttlDays * 86_400,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString("base64url");
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  options?: { secretOverride?: string | null },
): UnsubscribeTokenPayload | null {
  const secret =
    options?.secretOverride !== undefined
      ? options.secretOverride
      : getSalesAgentUnsubscribeSecret();
  if (!secret || secret.length < 16) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expected = signPayload(encoded, secret);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as UnsubscribeTokenPayload;
    if (
      !decoded ||
      typeof decoded.businessId !== "string" ||
      typeof decoded.prospectId !== "string" ||
      typeof decoded.email !== "string" ||
      typeof decoded.exp !== "number"
    ) {
      return null;
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      businessId: decoded.businessId,
      prospectId: decoded.prospectId,
      email: decoded.email.trim().toLowerCase(),
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

export function buildUnsubscribeUrl(
  payload: Omit<UnsubscribeTokenPayload, "exp">,
  options?: { originOverride?: string | null; secretOverride?: string | null },
): string | null {
  const origin =
    options?.originOverride !== undefined
      ? options.originOverride
      : getPublicSiteOrigin();
  if (!origin) return null;
  const token = createUnsubscribeToken(payload, { secretOverride: options?.secretOverride });
  if (!token) return null;
  return `${origin.replace(/\/+$/, "")}/api/unsubscribe?token=${encodeURIComponent(token)}`;
}
