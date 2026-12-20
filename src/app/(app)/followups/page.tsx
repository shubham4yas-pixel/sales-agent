import { Suspense } from "react";
import type { Metadata } from "next";
import { FollowupsClient } from "@/components/followups/FollowupsClient";
import { Card } from "@/components/ui/Card";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";
import { getSafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SalesActivityRecord, SalesFollowupRecord } from "@/types/database";

export const metadata: Metadata = {
  title: "Replies & Follow-ups",
};

async function FollowupsContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  if (!context.activeBusiness || !context.activeCampaign) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        Select a business profile and campaign to view replies and follow-ups.
      </Card>
    );
  }

  const businessId = context.activeBusiness.id;
  const campaignId = context.activeCampaign.id;
  const supabase = await createServerSupabaseClient();

  const [prospectsRes, followupsRes, repliesRes, gmailStatus] = await Promise.all([
    supabase
      .from("sales_prospects")
      .select("id, business_name")
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .order("business_name", { ascending: true }),
    supabase
      .from("sales_followups")
      .select("*")
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .order("due_at", { ascending: true })
      .limit(100),
    supabase
      .from("sales_activities")
      .select("*")
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .eq("activity_type", "response_received")
      .order("occurred_at", { ascending: false })
      .limit(50),
    getSafeGmailConnectionStatus(businessId),
  ]);

  const prospects = (prospectsRes.data ?? []) as Array<{ id: string; business_name: string }>;
  const nameMap = new Map(prospects.map((p) => [p.id, p.business_name]));

  return (
    <FollowupsClient
      businessId={businessId}
      campaignId={campaignId}
      prospects={prospects}
      followups={((followupsRes.data ?? []) as SalesFollowupRecord[]).map((f) => ({
        id: f.id,
        prospect_id: f.prospect_id,
        prospect_name: nameMap.get(f.prospect_id) ?? "Prospect",
        due_at: f.due_at,
        status: f.status,
        recommendation_reason: f.recommendation_reason,
      }))}
      replies={((repliesRes.data ?? []) as SalesActivityRecord[]).map((a) => ({
        id: a.id,
        prospect_id: a.prospect_id,
        prospect_name: nameMap.get(a.prospect_id) ?? "Prospect",
        summary: a.summary,
        channel: a.channel,
        occurred_at: a.occurred_at,
      }))}
      gmailConnected={gmailStatus.connected}
      gmailAddress={gmailStatus.gmailAddress}
    />
  );
}

export default function FollowupsPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={2} rows={4} />}>
      <FollowupsContent />
    </Suspense>
  );
}
