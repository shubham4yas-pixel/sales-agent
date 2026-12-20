import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { getSalesAgentGmailConfig } from "@/lib/config/env";
import { UUID_REGEX } from "@/lib/discovery/types";
import { buildGmailAuthorizationUrl } from "@/lib/outreach/gmail/client";
import { createGmailOAuthState, GMAIL_OAUTH_NONCE_COOKIE } from "@/lib/outreach/gmail/crypto";

export async function GET(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status });
  }

  const businessId = request.nextUrl.searchParams.get("businessId")?.trim() ?? "";
  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.redirect(new URL("/settings?gmail=invalid_business", request.url));
  }

  const cfg = getSalesAgentGmailConfig();
  if (!cfg.oauthConfigured || !cfg.clientId || !cfg.redirectUri) {
    return NextResponse.redirect(new URL("/settings?gmail=oauth_unconfigured", request.url));
  }
  if (!cfg.encryptionConfigured) {
    return NextResponse.redirect(new URL("/settings?gmail=encryption_unconfigured", request.url));
  }

  const { state, nonce } = createGmailOAuthState({
    userId: access.user.id,
    businessId,
  });

  const authUrl = buildGmailAuthorizationUrl({
    clientId: cfg.clientId,
    redirectUri: cfg.redirectUri,
    state,
    loginHint: cfg.allowedEmail,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(GMAIL_OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/integrations/gmail",
    maxAge: 600,
  });
  return response;
}
