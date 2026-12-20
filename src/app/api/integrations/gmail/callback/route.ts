import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { getSalesAgentGmailConfig } from "@/lib/config/env";
import {
  exchangeGmailAuthCode,
  getGmailProfile,
  GMAIL_REQUIRED_SCOPES,
} from "@/lib/outreach/gmail/client";
import { GMAIL_OAUTH_NONCE_COOKIE, verifyGmailOAuthState } from "@/lib/outreach/gmail/crypto";
import { saveGmailOAuthConnection } from "@/lib/outreach/gmail/store";

function redirectWithStatus(request: NextRequest, code: string) {
  const res = NextResponse.redirect(new URL(`/settings?gmail=${encodeURIComponent(code)}`, request.url));
  res.cookies.set(GMAIL_OAUTH_NONCE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/integrations/gmail",
    maxAge: 0,
  });
  return res;
}

export async function GET(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return redirectWithStatus(request, "unauthorized");
  }

  const oauthError = request.nextUrl.searchParams.get("error");
  if (oauthError) {
    return redirectWithStatus(request, oauthError === "access_denied" ? "access_denied" : "oauth_error");
  }

  const code = request.nextUrl.searchParams.get("code")?.trim();
  const state = request.nextUrl.searchParams.get("state")?.trim() ?? "";
  const nonceCookie = request.cookies.get(GMAIL_OAUTH_NONCE_COOKIE)?.value;

  if (!code) {
    return redirectWithStatus(request, "missing_code");
  }

  const verifiedState = verifyGmailOAuthState(state, nonceCookie);
  if (!verifiedState || verifiedState.userId !== access.user.id) {
    return redirectWithStatus(request, "invalid_state");
  }

  const cfg = getSalesAgentGmailConfig();
  if (!cfg.configured || !cfg.clientId || !cfg.clientSecret || !cfg.redirectUri) {
    return redirectWithStatus(request, "oauth_unconfigured");
  }

  const exchanged = await exchangeGmailAuthCode({
    code,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri: cfg.redirectUri,
  });
  if (!exchanged.ok) {
    return redirectWithStatus(request, "token_exchange_failed");
  }

  // Ensure minimum required scopes were granted
  const grantedSet = new Set(exchanged.tokens.scopes);
  const missingScope = GMAIL_REQUIRED_SCOPES.some((s) => !grantedSet.has(s));
  if (grantedSet.size > 0 && missingScope) {
    return redirectWithStatus(request, "missing_scopes");
  }

  const profile = await getGmailProfile(exchanged.tokens.accessToken);
  if (!profile.ok) {
    return redirectWithStatus(request, "profile_failed");
  }

  // Enforce optional exact account allowlist (e.g. info.clientweb@gmail.com)
  if (cfg.allowedEmail && profile.emailAddress !== cfg.allowedEmail) {
    return redirectWithStatus(request, "wrong_account");
  }

  const saved = await saveGmailOAuthConnection({
    businessId: verifiedState.businessId,
    gmailAddress: profile.emailAddress,
    expectedGmailAddress: cfg.allowedEmail,
    scopes: exchanged.tokens.scopes.length > 0 ? exchanged.tokens.scopes : [...GMAIL_REQUIRED_SCOPES],
    accessToken: exchanged.tokens.accessToken,
    refreshToken: exchanged.tokens.refreshToken,
    expiresInSeconds: exchanged.tokens.expiresInSeconds,
    historyId: profile.historyId,
    connectedByUserId: access.user.id,
  });

  if (!saved.ok) {
    return redirectWithStatus(
      request,
      /004_gmail_integration/.test(saved.message) ? "migration_required" : "save_failed",
    );
  }

  return redirectWithStatus(request, "connected");
}
