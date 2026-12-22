import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProspectResearchClient } from "@/components/prospects/ProspectResearchClient";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { UUID_REGEX } from "@/lib/discovery/types";
import { getSafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";
import { buildEmailTrackingSummaries } from "@/lib/outreach/tracking-summary";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SalesGmailThreadRecord } from "@/types/database";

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
  const [researchRes, draftsRes, dmsRes, activitiesRes, followupsRes, gmailThreadsRes] = await Promise.all([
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
      .limit(60),
    supabase
      .from("sales_followups")
      .select("*")
      .match(scope)
      .order("due_at", { ascending: true }),
    supabase
      .from("sales_gmail_threads")
      .select("draft_id, direction, gmail_message_id, gmail_thread_id, sender_email, recipient_email, status, sent_at, replied_at")
      .match(scope)
      .order("sent_at", { ascending: false })
      .limit(50),
  ]);

  const activities = activitiesRes.data ?? [];
  const gmailThreads = (gmailThreadsRes.error ? [] : (gmailThreadsRes.data ?? [])) as Array<
    Pick<
      SalesGmailThreadRecord,
      "draft_id" | "direction" | "gmail_message_id" | "gmail_thread_id" | "sender_email" | "recipient_email" | "status" | "sent_at" | "replied_at"
    >
  >;
  const { byDraftId: trackingByDraft, rollup: trackingRollup } = buildEmailTrackingSummaries({
    activities,
    gmailThreads,
  });

  // Extract preserved original AI snapshots & latest saved HTML / To / CC / BCC overrides
  const draftMetaById: Record<
    string,
    {
      originalSubject: string | null;
      originalBody: string | null;
      originalBodyHtml: string | null;
      bodyHtml: string | null;
      recipientOverride: string | null;
      cc: string[];
      bcc: string[];
    }
  > = {};
  const chronological = [...activities].sort(
    (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at),
  );
  for (const act of chronological) {
    if (act.activity_type !== "draft_edited" || !act.draft_id) continue;
    const m =
      act.metadata && typeof act.metadata === "object" && !Array.isArray(act.metadata)
        ? (act.metadata as Record<string, unknown>)
        : {};
    const cur = draftMetaById[act.draft_id] ?? {
      originalSubject: null,
      originalBody: null,
      originalBodyHtml: null,
      bodyHtml: null,
      recipientOverride: null,
      cc: [],
      bcc: [],
    };
    if (!cur.originalBody && typeof m.original_body === "string") {
      cur.originalBody = m.original_body;
      cur.originalSubject = typeof m.original_subject === "string" ? m.original_subject : null;
      cur.originalBodyHtml = typeof m.original_body_html === "string" ? m.original_body_html : null;
    }
    if (typeof m.body_html === "string" && m.body_html.trim()) {
      cur.bodyHtml = m.body_html;
    }
    if (typeof m.recipient_override === "string" && m.recipient_override.trim()) {
      cur.recipientOverride = m.recipient_override.trim();
    }
    if (Array.isArray(m.cc)) {
      cur.cc = m.cc.filter((x): x is string => typeof x === "string");
    }
    if (Array.isArray(m.bcc)) {
      cur.bcc = m.bcc.filter((x): x is string => typeof x === "string");
    }
    draftMetaById[act.draft_id] = cur;
  }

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
      activities={activities}
      followups={followupsRes.data ?? []}
      trackingByDraft={trackingByDraft}
      trackingRollup={trackingRollup}
      draftMetaById={draftMetaById}
      senderBusinessName={context.activeBusiness.name}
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
