import { Suspense } from "react";
import type { Metadata } from "next";
import { OutreachConsoleClient, type OutreachQueueRow } from "@/components/outreach/OutreachConsoleClient";
import { Card } from "@/components/ui/Card";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { getLinkedInWorkflowReadiness } from "@/lib/outreach/linkedin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  SalesDecisionMakerRecord,
  SalesOutreachDraftRecord,
  SalesProspectRecord,
} from "@/types/database";

export const metadata: Metadata = {
  title: "Approval & Outreach",
};

async function OutreachContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  if (!context.activeBusiness || !context.activeCampaign) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        Select a business profile and campaign to review outreach messages.
      </Card>
    );
  }

  const businessId = context.activeBusiness.id;
  const campaignId = context.activeCampaign.id;
  const supabase = await createServerSupabaseClient();

  const [draftsRes, prospectsRes, dmsRes] = await Promise.all([
    supabase
      .from("sales_outreach_drafts")
      .select("*")
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("sales_prospects")
      .select("*")
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId),
    supabase
      .from("sales_decision_makers")
      .select("*")
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId),
  ]);

  const prospects = new Map(
    ((prospectsRes.data ?? []) as SalesProspectRecord[]).map((p) => [p.id, p]),
  );
  const dmsByProspect = new Map<string, SalesDecisionMakerRecord>();
  for (const dm of (dmsRes.data ?? []) as SalesDecisionMakerRecord[]) {
    const existing = dmsByProspect.get(dm.prospect_id);
    if (!existing || (dm.is_primary && !existing.is_primary)) {
      dmsByProspect.set(dm.prospect_id, dm);
    }
  }

  const rows: OutreachQueueRow[] = ((draftsRes.data ?? []) as SalesOutreachDraftRecord[])
    .map((d) => {
      const p = prospects.get(d.prospect_id);
      const dm = dmsByProspect.get(d.prospect_id);
      const email = dm?.public_business_email ?? p?.public_email ?? null;
      return {
        id: d.id,
        prospect_id: d.prospect_id,
        prospect_name: p?.business_name ?? "Unknown Prospect",
        prospect_score: p?.latest_score ?? null,
        prospect_domain: p?.normalized_domain ?? null,
        channel: d.channel,
        approach: d.approach,
        subject: d.subject,
        body: d.body,
        status: d.status,
        verified_detail_referenced: d.verified_detail_referenced,
        business_capability_referenced: d.business_capability_referenced,
        contact_name: dm?.full_name ?? null,
        contact_role: dm?.designation ?? null,
        contact_email: email,
        contact_email_verified: Boolean(dm?.verification_status === "verified" && dm.public_business_email),
        contact_profile_url: dm?.public_profile_url ?? null,
        suppressed: Boolean(p?.notes?.includes("[SUPPRESSED:")),
      };
    })
    .sort((a, b) => (b.prospect_score ?? 0) - (a.prospect_score ?? 0));

  const runtime = getSalesAgentRuntimeSummary();
  const li = getLinkedInWorkflowReadiness();

  return (
    <OutreachConsoleClient
      businessId={businessId}
      campaignId={campaignId}
      campaignName={context.activeCampaign.name}
      rows={rows}
      emailProviderConfigured={runtime.emailProviderConfigured}
      linkedinNote={li.reason}
      whatsappConfigured={runtime.whatsappConfigured}
    />
  );
}

export default function OutreachPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={3} rows={4} />}>
      <OutreachContent />
    </Suspense>
  );
}
