import { NextRequest, NextResponse } from "next/server";
import { suppressContact } from "@/lib/outreach/suppression";
import { verifyUnsubscribeToken } from "@/lib/outreach/unsubscribe";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

async function handleUnsubscribe(token: string | null) {
  if (!token) {
    return NextResponse.json({ ok: false, error: "Missing unsubscribe token." }, { status: 400 });
  }
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    return NextResponse.json({ ok: false, error: "Invalid or expired unsubscribe token." }, { status: 403 });
  }
  let supabase;
  try {
    supabase = getSupabaseAdminClient();
  } catch {
    return NextResponse.json({ ok: false, error: "Service unavailable." }, { status: 503 });
  }

  const { data: prospect } = await supabase
    .from("sales_prospects")
    .select("id, campaign_id, normalized_domain")
    .eq("id", verified.prospectId)
    .eq("business_id", verified.businessId)
    .maybeSingle();

  if (!prospect) {
    return NextResponse.json({ ok: true, message: "Your address has been opted out." }, { status: 200 });
  }

  await suppressContact(supabase, {
    businessId: verified.businessId,
    campaignId: prospect.campaign_id,
    prospectId: prospect.id,
    email: verified.email,
    domain: prospect.normalized_domain,
    reason: "unsubscribed",
    source: "one_click_unsubscribe",
  });

  return NextResponse.json(
    { ok: true, message: "You have been unsubscribed and will not receive further messages." },
    { status: 200 },
  );
}

export async function GET(request: NextRequest) {
  return handleUnsubscribe(request.nextUrl.searchParams.get("token"));
}

export async function POST(request: NextRequest) {
  return handleUnsubscribe(request.nextUrl.searchParams.get("token"));
}
