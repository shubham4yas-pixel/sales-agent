import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSalesAgentCronSecret } from "@/lib/config/env";
import { advanceCampaignExecutionStep, extractPlanFromNotes } from "@/lib/agents/orchestrator";
import { syncGmailRepliesForBusiness } from "@/lib/outreach/gmail/sync";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function isAuthorizedCron(request: NextRequest): boolean {
  const secret = getSalesAgentCronSecret();
  if (!secret || secret.length < 16) return false;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(auth, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handleTick(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }

  let supabase;
  try {
    supabase = getSupabaseAdminClient();
  } catch {
    return NextResponse.json({ ok: false, error: "Service role unconfigured." }, { status: 503, headers: NO_STORE });
  }

  const { data: activeCampaigns } = await supabase
    .from("sales_campaigns")
    .select("id, business_id, notes, created_by")
    .eq("status", "active")
    .order("updated_at", { ascending: true })
    .limit(3);

  const results: Array<{ campaignId: string; status: string; workedCount: number }> = [];
  for (const camp of activeCampaigns ?? []) {
    const plan = extractPlanFromNotes(camp.notes);
    if (!plan || plan.executionStatus !== "running") continue;
    const step = await advanceCampaignExecutionStep({
      supabase,
      businessId: camp.business_id,
      campaignId: camp.id,
      actorUserId: camp.created_by ?? "00000000-0000-0000-0000-000000000000",
      maxProspectsInStep: 2,
    });
    results.push({ campaignId: camp.id, status: step.status, workedCount: step.workedCount });
  }

  // Incrementally sync Gmail replies for connected businesses (best-effort)
  const gmailSyncs: Array<{ businessId: string; repliesMatched: number }> = [];
  const { data: connectedGmail } = await supabase
    .from("sales_gmail_connections")
    .select("business_id")
    .eq("status", "connected")
    .limit(5);
  for (const conn of connectedGmail ?? []) {
    try {
      const synced = await syncGmailRepliesForBusiness({
        businessId: conn.business_id,
        adminSupabaseOverride: supabase,
        supabaseOverride: supabase,
      });
      gmailSyncs.push({ businessId: conn.business_id, repliesMatched: synced.repliesMatched });
    } catch {
      // Ignore single-business sync error during cron tick
    }
  }

  return NextResponse.json(
    { ok: true, ticked: results.length, results, gmailSyncs },
    { status: 200, headers: NO_STORE },
  );
}

export async function GET(request: NextRequest) {
  return handleTick(request);
}

export async function POST(request: NextRequest) {
  return handleTick(request);
}
