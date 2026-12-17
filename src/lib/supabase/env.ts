/**
 * Public Supabase environment configuration for the standalone SalesAgent project.
 * Accepts NEXT_PUBLIC_SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.
 */

const LOCALHOST_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

function isValidSupabaseUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (!parsed.hostname || parsed.username || parsed.password) {
    return false;
  }

  if (parsed.protocol === "https:") {
    return true;
  }

  if (
    process.env.NODE_ENV !== "production" &&
    parsed.protocol === "http:" &&
    LOCALHOST_HOSTNAMES.has(parsed.hostname.toLowerCase())
  ) {
    return true;
  }

  return false;
}

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
  isConfigured: boolean;
}

export function getSupabaseEnv(): SupabaseEnvConfig {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    "";

  return {
    url,
    anonKey,
    isConfigured: isValidSupabaseUrl(url) && anonKey.length > 0,
  };
}
