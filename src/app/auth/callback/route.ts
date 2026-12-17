import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
  getClearedCookieOptions,
} from "@/lib/auth/constants";
import { sanitizeRelativePath } from "@/lib/security/redirect";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

function isAllowedOtpType(value: string | null): value is EmailOtpType {
  return value !== null && ALLOWED_OTP_TYPES.has(value as EmailOtpType);
}

function redirectWithClearedContext(targetUrl: string): NextResponse {
  const response = NextResponse.redirect(targetUrl);
  const cleared = getClearedCookieOptions();
  response.cookies.set(ACTIVE_BUSINESS_COOKIE, "", cleared);
  response.cookies.set(ACTIVE_CAMPAIGN_COOKIE, "", cleared);
  return response;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const typeParam = searchParams.get("type");
  const safeNext = sanitizeRelativePath(searchParams.get("next"), "/dashboard");

  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  const supabase = await createServerSupabaseClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
    }
    return redirectWithClearedContext(`${origin}${safeNext}`);
  }

  if (tokenHash && isAllowedOtpType(typeParam)) {
    const { error } = await supabase.auth.verifyOtp({
      type: typeParam,
      token_hash: tokenHash,
    });
    if (error) {
      return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
    }
    return redirectWithClearedContext(`${origin}${safeNext}`);
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
