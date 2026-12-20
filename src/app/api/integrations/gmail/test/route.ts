import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { sendGmailSelfTestEmail } from "@/lib/outreach/gmail/test-email";
import { createServerSupabaseClient } from "@/lib/supabase/server";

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
  const recipientEmail =
    typeof body.recipientEmail === "string" ? body.recipientEmail.trim() : "";
  const confirmed = body.confirmed === true;

  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json(
      { ok: false, error: "Valid businessId is required." },
      { status: 400, headers: NO_STORE },
    );
  }

  if (!confirmed) {
    return NextResponse.json(
      { ok: false, error: "Explicit confirmation is required before sending a test email." },
      { status: 400, headers: NO_STORE },
    );
  }

  let businessName: string | null = null;
  try {
    const supabase = await createServerSupabaseClient();
    const { data: business } = await supabase
      .from("sales_businesses")
      .select("name")
      .eq("id", businessId)
      .maybeSingle();
    businessName = business?.name ?? null;
  } catch {
    businessName = null;
  }

  const result = await sendGmailSelfTestEmail({
    businessId,
    businessName,
    adminUserId: access.user.id,
    adminEmail: access.user.email,
    recipientEmail,
    confirmed,
  });

  return NextResponse.json(result, {
    status: result.ok ? 200 : 400,
    headers: NO_STORE,
  });
}
