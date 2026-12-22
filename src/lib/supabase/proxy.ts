import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
  getClearedCookieOptions,
} from "@/lib/auth/constants";
import { sanitizeRelativePath } from "@/lib/security/redirect";
import type { Database } from "@/types/database";
import { getSupabaseEnv } from "./env";

export const PUBLIC_PREFIXES = [
  "/login",
  "/auth/callback",
  "/auth/error",
  "/api/health",
  "/api/unsubscribe",
  "/api/track",
  "/api/webhooks/resend",
  "/api/cron/tick",
];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function redirectWithCookies(
  target: URL,
  sourceResponse: NextResponse,
): NextResponse {
  const redirectResponse = NextResponse.redirect(target);
  sourceResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });
  return redirectResponse;
}

/**
 * Evaluates unauthenticated/authenticated routing rules cleanly.
 * Separated so automated security tests can exercise route gating deterministically.
 */
export function evaluateRouteProtection(params: {
  pathname: string;
  search: string;
  method: string;
  isAuthenticated: boolean;
}): { action: "next" } | { action: "redirect"; location: string } | { action: "unauthorized_api" } {
  const { pathname, search, method, isAuthenticated } = params;

  if (!isAuthenticated && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return { action: "unauthorized_api" };
    }
    const safeNext = sanitizeRelativePath(`${pathname}${search}`, "/dashboard");
    const loginPath =
      safeNext && safeNext !== "/login"
        ? `/login?next=${encodeURIComponent(safeNext)}`
        : "/login";
    return { action: "redirect", location: loginPath };
  }

  const isNav = method === "GET" || method === "HEAD";
  if (isAuthenticated && isNav && (pathname === "/login" || pathname === "/")) {
    return { action: "redirect", location: "/dashboard" };
  }

  return { action: "next" };
}

export async function updateSessionAndProtectRoutes(request: NextRequest) {
  const { url, anonKey, isConfigured } = getSupabaseEnv();
  const { pathname, search } = request.nextUrl;

  if (pathname === "/api/health") {
    return NextResponse.next({ request });
  }

  if (!isConfigured) {
    if (!isPublicPath(pathname)) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          { error: "Supabase environment is not configured." },
          { status: 503 },
        );
      }
      return NextResponse.redirect(new URL("/login", request.url));
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    if (request.cookies.has(ACTIVE_BUSINESS_COOKIE)) {
      supabaseResponse.cookies.set(
        ACTIVE_BUSINESS_COOKIE,
        "",
        getClearedCookieOptions(),
      );
    }
    if (request.cookies.has(ACTIVE_CAMPAIGN_COOKIE)) {
      supabaseResponse.cookies.set(
        ACTIVE_CAMPAIGN_COOKIE,
        "",
        getClearedCookieOptions(),
      );
    }
  }

  const decision = evaluateRouteProtection({
    pathname,
    search,
    method: request.method,
    isAuthenticated: Boolean(user),
  });

  if (decision.action === "unauthorized_api") {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (decision.action === "redirect") {
    return redirectWithCookies(new URL(decision.location, request.url), supabaseResponse);
  }

  return supabaseResponse;
}
