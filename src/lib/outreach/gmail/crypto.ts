import crypto from "node:crypto";
import { getSalesAgentGmailConfig } from "@/lib/config/env";

const TOKEN_VERSION_PREFIX = "v1:";
const IV_LENGTH_BYTES = 12;
const STATE_TTL_SECONDS = 600; // 10 minutes

export const GMAIL_OAUTH_NONCE_COOKIE = "sa_gmail_oauth_nonce";

function deriveAesKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (trimmed.length < 32) {
    throw new Error("SALES_AGENT_TOKEN_ENCRYPTION_KEY must be at least 32 characters.");
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  try {
    const decoded = Buffer.from(trimmed, "base64");
    if (decoded.length === 32) return decoded;
  } catch {
    // Fall through to SHA-256 derivation of high-entropy string
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

function resolveKey(keyOverride?: string | null): Buffer {
  const raw =
    keyOverride !== undefined ? keyOverride : getSalesAgentGmailConfig().encryptionKey;
  if (!raw || raw.trim().length < 32) {
    throw new Error(
      "SALES_AGENT_TOKEN_ENCRYPTION_KEY is missing or too short (minimum 32 characters; recommended: openssl rand -hex 32).",
    );
  }
  return deriveAesKey(raw);
}

/**
 * Encrypts a sensitive OAuth token at rest using AES-256-GCM.
 * Output format: `v1:<iv_b64url>.<authTag_b64url>.<ciphertext_b64url>`.
 */
export function encryptOAuthToken(plaintext: string, keyOverride?: string | null): string {
  const key = resolveKey(keyOverride);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${TOKEN_VERSION_PREFIX}${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

/**
 * Decrypts a token previously encrypted with `encryptOAuthToken`.
 * Fails closed on tampered ciphertext, wrong key, or malformed envelope.
 */
export function decryptOAuthToken(envelope: string, keyOverride?: string | null): string {
  if (!envelope || !envelope.startsWith(TOKEN_VERSION_PREFIX)) {
    throw new Error("Invalid encrypted token envelope.");
  }
  const key = resolveKey(keyOverride);
  const parts = envelope.slice(TOKEN_VERSION_PREFIX.length).split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted token payload.");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(dataB64, "base64url");
  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== 16) {
    throw new Error("Corrupted token encryption parameters.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

export interface GmailOAuthStatePayload {
  userId: string;
  businessId: string;
  nonce: string;
  exp: number;
}

function signStateData(encoded: string, secretKey: Buffer): string {
  return crypto.createHmac("sha256", secretKey).update(`gmail-state:${encoded}`).digest("base64url");
}

export function createGmailOAuthState(
  input: { userId: string; businessId: string; nonce?: string },
  options?: { keyOverride?: string | null; ttlSeconds?: number },
): { state: string; nonce: string } {
  const secretKey = resolveKey(options?.keyOverride);
  const nonce = input.nonce ?? crypto.randomBytes(16).toString("base64url");
  const payload: GmailOAuthStatePayload = {
    userId: input.userId,
    businessId: input.businessId,
    nonce,
    exp: Math.floor(Date.now() / 1000) + (options?.ttlSeconds ?? STATE_TTL_SECONDS),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signStateData(encoded, secretKey);
  return { state: `${encoded}.${sig}`, nonce };
}

export function verifyGmailOAuthState(
  state: string,
  expectedNonce: string | null | undefined,
  options?: { keyOverride?: string | null },
): GmailOAuthStatePayload | null {
  if (!state || !expectedNonce) return null;
  let secretKey: Buffer;
  try {
    secretKey = resolveKey(options?.keyOverride);
  } catch {
    return null;
  }

  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signStateData(encoded, secretKey);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as GmailOAuthStatePayload;
    if (
      !parsed ||
      typeof parsed.userId !== "string" ||
      typeof parsed.businessId !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;

    const a = Buffer.from(parsed.nonce, "utf8");
    const b = Buffer.from(expectedNonce, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
