import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { runGmailReplySyncDiagnostic } from "@/lib/outreach/gmail/diagnostic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json(
      { ok: false, error: access.message },
      { status: access.status, headers: NO_STORE },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    body =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON body." },
      { status: 400, headers: NO_STORE },
    );
  }

  const businessId = typeof body.businessId === "string" ? body.businessId.trim() : "";
  const testThreadId = typeof body.testThreadId === "string" ? body.testThreadId.trim() : null;

  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json(
      { ok: false, error: "Valid businessId is required." },
      { status: 400, headers: NO_STORE },
    );
  }

  const result = await runGmailReplySyncDiagnostic({
    businessId,
    adminUserId: access.user.id,
    testThreadId,
  });

  return NextResponse.json(result, {
    status: result.ok ? 200 : 400,
    headers: NO_STORE,
  });
}
