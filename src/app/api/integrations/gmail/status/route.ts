import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { getSafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status, headers: NO_STORE });
  }
  const businessId = request.nextUrl.searchParams.get("businessId")?.trim() ?? "";
  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json({ ok: false, error: "Valid businessId required." }, { status: 400, headers: NO_STORE });
  }
  const status = await getSafeGmailConnectionStatus(businessId);
  return NextResponse.json({ ok: true, status }, { status: 200, headers: NO_STORE });
}
