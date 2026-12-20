import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProspectResearchClient } from "@/components/prospects/ProspectResearchClient";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { UUID_REGEX } from "@/lib/discovery/types";
import { getSafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Prospect Execution Dossier" };
export const maxDuration = 60;

export default async function ProspectResearchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!UUID_REGEX.test(id)) notFound();
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError || !context.activeBusiness) notFound();

  const businessId = context.activeBusiness.id;
  const supabase = await createServerSupabaseClient();
  const { data: prospect } = await supabase
    .from("sales_prospects")
    .select("*")
    .eq("id", id)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!prospect) notFound();

  const scope = { business_id: businessId, campaign_id: prospect.campaign_id, prospect_id: id };
  const [researchRes, draftsRes, dmsRes, activitiesRes, followupsRes] = await Promise.all([
    supabase
      .from("sales_research")
      .select("*")
      .match(scope)
      .order("researched_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("sales_outreach_drafts")
      .select("*")
      .match(scope)
      .order("created_at", { ascending: true }),
    supabase
      .from("sales_decision_makers")
      .select("*")
      .match(scope)
      .order("is_primary", { ascending: false }),
    supabase
      .from("sales_activities")
      .select("*")
      .match(scope)
      .order("occurred_at", { ascending: false })
      .limit(20),
    supabase
      .from("sales_followups")
      .select("*")
      .match(scope)
      .order("due_at", { ascending: true }),
  ]);

  const research = researchRes.data;
  const scoreRes = research
    ? await supabase
        .from("sales_scores")
        .select("*")
        .match(scope)
        .eq("research_id", research.id)
        .order("scored_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : await supabase
        .from("sales_scores")
        .select("*")
        .match(scope)
        .order("scored_at", { ascending: false })
        .limit(1)
        .maybeSingle();

  const [runtime, gmailStatus] = await Promise.all([
    Promise.resolve(getSalesAgentRuntimeSummary()),
    getSafeGmailConnectionStatus(businessId),
  ]);

  return (
    <ProspectResearchClient
      scope={{ businessId, campaignId: prospect.campaign_id, prospectId: id }}
      prospect={prospect}
      research={research}
      score={scoreRes.data ?? null}
      decisionMakers={dmsRes.data ?? []}
      drafts={draftsRes.data ?? []}
      activities={activitiesRes.data ?? []}
      followups={followupsRes.data ?? []}
      emailProviderConfigured={runtime.emailProviderConfigured}
      gmailConnected={gmailStatus.connected}
      gmailAddress={gmailStatus.gmailAddress}
      defaultEmailProvider={
        gmailStatus.connected && (gmailStatus.isDefaultSender || !runtime.emailProviderConfigured)
          ? "gmail"
          : "resend"
      }
    />
  );
}
