import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface SalesAgentAdminUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
}

export interface AdminEmailAllowlistResult {
  configured: boolean;
  allowedEmails: ReadonlySet<string>;
}

export type AdminAccessCheckResult =
  | {
      ok: true;
      user: SalesAgentAdminUser;
      schemaReady: true;
    }
  | {
      ok: false;
      reason: "unauthenticated" | "forbidden" | "schema_not_ready";
      status: 401 | 403 | 503;
      message: string;
      user?: SalesAgentAdminUser;
    };

function assertServerOnly(fnName: string): void {
  if (typeof window !== "undefined") {
    throw new Error(`${fnName} must only execute on the server.`);
  }
}

/**
 * Strictly parses comma-separated administrator email addresses from
 * `SALES_AGENT_ADMIN_EMAILS`. Fails closed when missing, empty, or malformed.
 */
export function parseSalesAgentAdminEmails(
  rawValue: string | undefined = process.env.SALES_AGENT_ADMIN_EMAILS,
): AdminEmailAllowlistResult {
  assertServerOnly("parseSalesAgentAdminEmails");

  if (typeof rawValue !== "string") {
    return { configured: false, allowedEmails: new Set() };
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { configured: false, allowedEmails: new Set() };
  }

  const tokens = trimmed.split(",").map((part) => part.trim().toLowerCase());
  if (tokens.some((token) => token.length === 0 || !EMAIL_REGEX.test(token))) {
    return { configured: false, allowedEmails: new Set() };
  }

  return {
    configured: true,
    allowedEmails: new Set(tokens),
  };
}

/**
 * Verifies that an email address belongs to a verified user in `SALES_AGENT_ADMIN_EMAILS`.
 */
export function isAllowlistedSalesAdminEmail(
  email: string | null | undefined,
  emailConfirmed: boolean,
  rawAllowlist?: string | undefined,
): boolean {
  assertServerOnly("isAllowlistedSalesAdminEmail");

  if (!emailConfirmed || typeof email !== "string") {
    return false;
  }

  const normalized = email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(normalized)) {
    return false;
  }

  const allowlist = parseSalesAgentAdminEmails(rawAllowlist);
  if (!allowlist.configured) {
    return false;
  }

  return allowlist.allowedEmails.has(normalized);
}

export interface VerifySalesAdminDeps {
  rawAllowlist?: string | undefined;
  getAuthenticatedUser?: () => Promise<SalesAgentAdminUser | null>;
  checkDbSalesAdmin?: () => Promise<{
    isAdmin: boolean;
    errorCode?: string | null;
    errorMessage?: string | null;
  }>;
}

/**
 * Dual-layer fail-closed authorization verifier:
 *   1. Valid Supabase authenticated user with verified email.
 *   2. Email matches configured `SALES_AGENT_ADMIN_EMAILS`.
 *   3. PostgreSQL `public.is_sales_admin()` returns true for `auth.uid()`.
 */
export async function verifySalesAgentAdminAccess(
  deps: VerifySalesAdminDeps = {},
): Promise<AdminAccessCheckResult> {
  assertServerOnly("verifySalesAgentAdminAccess");

  let user: SalesAgentAdminUser | null = null;
  if (deps.getAuthenticatedUser) {
    user = await deps.getAuthenticatedUser();
  } else {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user: authUser },
      error,
    } = await supabase.auth.getUser();

    if (!error && authUser && authUser.email) {
      user = {
        id: authUser.id,
        email: authUser.email,
        emailConfirmed: Boolean(authUser.email_confirmed_at),
      };
    }
  }

  if (!user) {
    return {
      ok: false,
      reason: "unauthenticated",
      status: 401,
      message: "Authentication required.",
    };
  }

  if (
    !isAllowlistedSalesAdminEmail(
      user.email,
      user.emailConfirmed,
      deps.rawAllowlist,
    )
  ) {
    return {
      ok: false,
      reason: "forbidden",
      status: 403,
      message:
        "Access denied. Your verified email is not on the SALES_AGENT_ADMIN_EMAILS allowlist.",
      user,
    };
  }

  let dbCheck: {
    isAdmin: boolean;
    errorCode?: string | null;
    errorMessage?: string | null;
  };

  if (deps.checkDbSalesAdmin) {
    dbCheck = await deps.checkDbSalesAdmin();
  } else {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("is_sales_admin");
    dbCheck = {
      isAdmin: Boolean(data),
      errorCode: error?.code ?? null,
      errorMessage: error?.message ?? null,
    };
  }

  if (
    dbCheck.errorCode === "PGRST202" ||
    dbCheck.errorCode === "42883" ||
    dbCheck.errorCode === "42P01" ||
    dbCheck.errorMessage?.includes("is_sales_admin")
  ) {
    return {
      ok: false,
      reason: "schema_not_ready",
      status: 503,
      message:
        "Database migration docs/migrations/001_sales_agent_standalone.sql has not been applied to your Supabase project yet.",
      user,
    };
  }

  if (dbCheck.errorMessage || !dbCheck.isAdmin) {
    return {
      ok: false,
      reason: "forbidden",
      status: 403,
      message:
        "Access denied. Your account is not registered as active in public.sales_admins.",
      user,
    };
  }

  return {
    ok: true,
    user,
    schemaReady: true,
  };
}

/**
 * Page/layout guard for authenticated app routes.
 */
export async function requireSalesAgentSession(
  nextPath = "/dashboard",
): Promise<AdminAccessCheckResult> {
  await connection();
  const result = await verifySalesAgentAdminAccess();

  if (!result.ok && result.reason === "unauthenticated") {
    const safeTarget = nextPath.startsWith("/") ? nextPath : "/dashboard";
    redirect(`/login?next=${encodeURIComponent(safeTarget)}`);
  }

  return result;
}
