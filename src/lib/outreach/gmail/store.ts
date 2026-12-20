import type { SupabaseClient } from "@supabase/supabase-js";
import { getSalesAgentGmailConfig } from "@/lib/config/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database, SalesGmailConnectionRecord, SalesGmailConnectionStatus } from "@/types/database";
import {
  getGmailProfile,
  refreshGmailAccessToken,
  revokeGoogleToken,
} from "./client";
import { decryptOAuthToken, encryptOAuthToken } from "./crypto";

/**
 * Non-secret connection projection safe for UI components and API responses.
 * NEVER includes access tokens, refresh tokens, or encrypted blobs.
 */
export interface SafeGmailConnectionStatus {
  schemaReady: boolean;
  oauthConfigured: boolean;
  encryptionConfigured: boolean;
  allowedEmail: string | null;
  connected: boolean;
  status: SalesGmailConnectionStatus | "not_connected";
  gmailAddress: string | null;
  isDefaultSender: boolean;
  scopes: string[];
  lastConnectedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  lastError: string | null;
}

function isMissingRelation(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the table|relation .* does not exist/i.test(error.message ?? "")
  );
}

function tryGetAdminClient(override?: SupabaseClient<Database>): SupabaseClient<Database> | null {
  if (override) return override;
  try {
    return getSupabaseAdminClient();
  } catch {
    return null;
  }
}

export async function getSafeGmailConnectionStatus(
  businessId: string,
  adminClientOverride?: SupabaseClient<Database>,
): Promise<SafeGmailConnectionStatus> {
  const cfg = getSalesAgentGmailConfig();
  const base: SafeGmailConnectionStatus = {
    schemaReady: false,
    oauthConfigured: cfg.oauthConfigured,
    encryptionConfigured: cfg.encryptionConfigured,
    allowedEmail: cfg.allowedEmail,
    connected: false,
    status: "not_connected",
    gmailAddress: null,
    isDefaultSender: false,
    scopes: [],
    lastConnectedAt: null,
    lastSyncedAt: null,
    lastSyncError: null,
    lastError: null,
  };

  const admin = tryGetAdminClient(adminClientOverride);
  if (!admin) return base;

  const { data, error } = await admin
    .from("sales_gmail_connections")
    .select(
      "gmail_address, status, is_default_sender, scopes, last_connected_at, last_synced_at, last_sync_error, last_error",
    )
    .eq("business_id", businessId)
    .maybeSingle();

  if (isMissingRelation(error)) return base;
  if (error) return { ...base, schemaReady: true, lastError: "Unable to query Gmail status." };
  if (!data) return { ...base, schemaReady: true };

  return {
    ...base,
    schemaReady: true,
    connected: data.status === "connected",
    status: data.status,
    gmailAddress: data.gmail_address,
    isDefaultSender: data.is_default_sender,
    scopes: data.scopes ?? [],
    lastConnectedAt: data.last_connected_at,
    lastSyncedAt: data.last_synced_at,
    lastSyncError: data.last_sync_error,
    lastError: data.last_error,
  };
}

export async function saveGmailOAuthConnection(input: {
  businessId: string;
  gmailAddress: string;
  expectedGmailAddress: string | null;
  scopes: string[];
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number;
  historyId: string | null;
  connectedByUserId: string;
  adminClientOverride?: SupabaseClient<Database>;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const admin = tryGetAdminClient(input.adminClientOverride);
  if (!admin) {
    return { ok: false, message: "SUPABASE_SERVICE_ROLE_KEY is required on the server." };
  }

  // Preserve existing encrypted refresh token if Google omits refresh_token on reconnect
  let encryptedRefreshToken: string | null = null;
  if (input.refreshToken) {
    encryptedRefreshToken = encryptOAuthToken(input.refreshToken);
  } else {
    const { data: existing } = await admin
      .from("sales_gmail_connections")
      .select("encrypted_refresh_token")
      .eq("business_id", input.businessId)
      .maybeSingle();
    encryptedRefreshToken = existing?.encrypted_refresh_token ?? null;
  }

  if (!encryptedRefreshToken) {
    return {
      ok: false,
      message: "Google did not return a refresh token. Reconnect and grant offline access.",
    };
  }

  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + input.expiresInSeconds * 1000).toISOString();
  const encryptedAccessToken = encryptOAuthToken(input.accessToken);

  const { error } = await admin.from("sales_gmail_connections").upsert(
    {
      business_id: input.businessId,
      gmail_address: input.gmailAddress.trim().toLowerCase(),
      expected_gmail_address: input.expectedGmailAddress?.trim().toLowerCase() ?? null,
      status: "connected",
      is_default_sender: true,
      scopes: input.scopes,
      encrypted_access_token: encryptedAccessToken,
      encrypted_refresh_token: encryptedRefreshToken,
      token_expires_at: expiresAtIso,
      last_history_id: input.historyId,
      last_connected_at: nowIso,
      last_error: null,
      last_sync_error: null,
      connected_by: input.connectedByUserId,
    },
    { onConflict: "business_id" },
  );

  if (error) {
    if (isMissingRelation(error)) {
      return {
        ok: false,
        message: "Run docs/migrations/004_gmail_integration.sql in Supabase first.",
      };
    }
    return { ok: false, message: "Failed to persist encrypted Gmail connection." };
  }

  return { ok: true };
}

export async function disconnectGmailConnection(
  businessId: string,
  adminClientOverride?: SupabaseClient<Database>,
): Promise<{ ok: boolean; message: string }> {
  const admin = tryGetAdminClient(adminClientOverride);
  if (!admin) return { ok: false, message: "Server admin client unavailable." };

  const { data } = await admin
    .from("sales_gmail_connections")
    .select("encrypted_refresh_token, encrypted_access_token")
    .eq("business_id", businessId)
    .maybeSingle();

  // Best-effort revocation at Google before wiping stored ciphertext
  if (data?.encrypted_refresh_token) {
    try {
      const refresh = decryptOAuthToken(data.encrypted_refresh_token);
      await revokeGoogleToken(refresh);
    } catch {
      // Ignore decrypt/revoke failure when disconnecting
    }
  } else if (data?.encrypted_access_token) {
    try {
      const access = decryptOAuthToken(data.encrypted_access_token);
      await revokeGoogleToken(access);
    } catch {
      // Ignore
    }
  }

  const { error } = await admin
    .from("sales_gmail_connections")
    .update({
      status: "disconnected",
      is_default_sender: false,
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      token_expires_at: null,
      last_error: null,
    })
    .eq("business_id", businessId);

  if (error && !isMissingRelation(error)) {
    return { ok: false, message: "Unable to disconnect Gmail connection." };
  }
  return { ok: true, message: "Gmail disconnected and stored tokens cleared." };
}

export async function setGmailDefaultSenderPreference(
  businessId: string,
  useGmailAsDefault: boolean,
  adminClientOverride?: SupabaseClient<Database>,
): Promise<{ ok: boolean; message: string }> {
  const admin = tryGetAdminClient(adminClientOverride);
  if (!admin) return { ok: false, message: "Server admin client unavailable." };
  const { error } = await admin
    .from("sales_gmail_connections")
    .update({ is_default_sender: useGmailAsDefault })
    .eq("business_id", businessId);
  if (error) return { ok: false, message: "Unable to update default email provider." };
  return {
    ok: true,
    message: useGmailAsDefault ? "Gmail set as default sender." : "Resend set as default sender.",
  };
}

/**
 * Returns a valid Gmail access token for `businessId`, automatically refreshing
 * and persisting the encrypted access token when expired or close to expiry.
 * Never returns or logs the refresh token.
 */
export async function getValidGmailAccessToken(
  businessId: string,
  options?: {
    adminClientOverride?: SupabaseClient<Database>;
    fetchImpl?: typeof fetch;
    forceRefresh?: boolean;
  },
): Promise<
  | {
      ok: true;
      accessToken: string;
      gmailAddress: string;
      lastHistoryId: string | null;
      connection: Pick<SalesGmailConnectionRecord, "id" | "business_id" | "gmail_address" | "last_history_id">;
    }
  | { ok: false; code: "unconfigured" | "not_connected" | "revoked" | "error"; message: string }
> {
  const cfg = getSalesAgentGmailConfig();
  if (!cfg.configured || !cfg.clientId || !cfg.clientSecret) {
    return {
      ok: false,
      code: "unconfigured",
      message: "Gmail OAuth credentials or SALES_AGENT_TOKEN_ENCRYPTION_KEY are missing.",
    };
  }

  const admin = tryGetAdminClient(options?.adminClientOverride);
  if (!admin) {
    return { ok: false, code: "error", message: "Server admin client unavailable." };
  }

  const { data: conn, error } = await admin
    .from("sales_gmail_connections")
    .select("*")
    .eq("business_id", businessId)
    .maybeSingle();

  if (isMissingRelation(error) || !conn || conn.status !== "connected") {
    return {
      ok: false,
      code: "not_connected",
      message: "Gmail is not connected for this business. Connect it in Settings.",
    };
  }

  const expiresMs = conn.token_expires_at ? Date.parse(conn.token_expires_at) : 0;
  const stillValid = !options?.forceRefresh && conn.encrypted_access_token && expiresMs - Date.now() > 60_000;

  if (stillValid && conn.encrypted_access_token) {
    try {
      const accessToken = decryptOAuthToken(conn.encrypted_access_token);
      return {
        ok: true,
        accessToken,
        gmailAddress: conn.gmail_address,
        lastHistoryId: conn.last_history_id,
        connection: conn,
      };
    } catch {
      // Fall through to refresh
    }
  }

  if (!conn.encrypted_refresh_token) {
    return {
      ok: false,
      code: "revoked",
      message: "No refresh token stored. Reconnect Gmail in Settings.",
    };
  }

  let refreshToken: string;
  try {
    refreshToken = decryptOAuthToken(conn.encrypted_refresh_token);
  } catch {
    return {
      ok: false,
      code: "error",
      message: "Stored Gmail token could not be decrypted. Check SALES_AGENT_TOKEN_ENCRYPTION_KEY or reconnect.",
    };
  }

  const refreshed = await refreshGmailAccessToken({
    refreshToken,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    fetchImpl: options?.fetchImpl,
  });

  if (!refreshed.ok) {
    await admin
      .from("sales_gmail_connections")
      .update({
        status: refreshed.revoked ? "revoked" : "error",
        last_error: refreshed.message,
      })
      .eq("business_id", businessId);
    return {
      ok: false,
      code: refreshed.revoked ? "revoked" : "error",
      message: refreshed.message,
    };
  }

  let historyId = conn.last_history_id;
  if (!historyId) {
    const profile = await getGmailProfile(refreshed.accessToken, options?.fetchImpl);
    if (profile.ok) historyId = profile.historyId;
  }

  await admin
    .from("sales_gmail_connections")
    .update({
      encrypted_access_token: encryptOAuthToken(refreshed.accessToken),
      token_expires_at: new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString(),
      last_history_id: historyId,
      last_error: null,
      status: "connected",
    })
    .eq("business_id", businessId);

  return {
    ok: true,
    accessToken: refreshed.accessToken,
    gmailAddress: conn.gmail_address,
    lastHistoryId: historyId,
    connection: { ...conn, last_history_id: historyId },
  };
}
