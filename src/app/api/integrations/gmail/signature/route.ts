import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { getGmailSendAsSignature } from "@/lib/outreach/gmail/client";
import { getValidGmailAccessToken } from "@/lib/outreach/gmail/store";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json(
      { ok: false, error: access.message },
      { status: access.status, headers: NO_STORE },
    );
  }

  const businessId = request.nextUrl.searchParams.get("businessId")?.trim() ?? "";
  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json(
      { ok: false, error: "Valid businessId is required." },
      { status: 400, headers: NO_STORE },
    );
  }

  const tokenRes = await getValidGmailAccessToken(businessId);
  if (!tokenRes.ok) {
    return NextResponse.json(
      { ok: false, error: tokenRes.message },
      { status: 400, headers: NO_STORE },
    );
  }

  const sigRes = await getGmailSendAsSignature(tokenRes.accessToken, tokenRes.gmailAddress);
  if (!sigRes.ok) {
    return NextResponse.json(
      {
        ok: false,
        gmailAddress: tokenRes.gmailAddress,
        error: sigRes.message,
      },
      { status: 400, headers: NO_STORE },
    );
  }

  // Return safe plain-text preview (no raw HTML injected into client DOM)
  return NextResponse.json(
    {
      ok: true,
      gmailAddress: sigRes.signature.sendAsEmail,
      displayName: sigRes.signature.displayName,
      configured: Boolean(sigRes.signature.htmlSignature || sigRes.signature.plainTextSignature),
      hasHtmlFormatting: Boolean(sigRes.signature.htmlSignature),
      plainTextPreview: sigRes.signature.plainTextSignature?.slice(0, 800) ?? null,
    },
    { status: 200, headers: NO_STORE },
  );
}
