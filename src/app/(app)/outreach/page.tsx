import { Suspense } from "react";
import type { Metadata } from "next";
import {
  QuickOutreachWorkspace,
  type WorkspaceDraftItem,
  type WorkspaceProspectItem,
} from "@/components/outreach/QuickOutreachWorkspace";
import { Card } from "@/components/ui/Card";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { UUID_REGEX } from "@/lib/discovery/types";
import { getSafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";
import { buildEmailTrackingSummaries } from "@/lib/outreach/tracking-summary";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  JsonValue,
  SalesActivityRecord,
  SalesDecisionMakerRecord,
  SalesGmailThreadRecord,
  SalesOutreachDraftRecord,
  SalesProspectRecord,
  SalesResearchRecord,
  SalesScoreRecord,
} from "@/types/database";

export const metadata: Metadata = {
  title: "Outreach Workspace",
};

function asObj(raw: JsonValue | null | undefined): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function asStrings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
}

async function OutreachContent({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string; prospect?: string }>;
}) {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  if (!context.activeBusiness) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        Select a business profile to open the Outreach Workspace.
      </Card>
    );
  }

  const params = await searchParams;
  const reqCampaign = params.campaign?.trim() ?? "";
  const reqProspect = params.prospect?.trim() ?? "";
  const matchedCampaign = UUID_REGEX.test(reqCampaign)
    ? context.businessCampaigns.find((c) => c.id === reqCampaign)
    : undefined;
  const targetCampaign = matchedCampaign ?? context.activeCampaign ?? context.businessCampaigns[0] ?? null;

  if (!targetCampaign) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        Create or select a campaign to review and send outreach emails.
      </Card>
    );
  }

  const businessId = context.activeBusiness.id;
  const campaignId = targetCampaign.id;
  const supabase = await createServerSupabaseClient();
  const scope = { business_id: businessId, campaign_id: campaignId };

  const [
    prospectsRes,
    dmsRes,
    researchRes,
    scoresRes,
    draftsRes,
    activitiesRes,
    followupsRes,
    gmailThreadsRes,
    gmailStatus,
  ] = await Promise.all([
    supabase
      .from("sales_prospects")
      .select("*")
      .match(scope)
      .order("latest_score", { ascending: false, nullsFirst: false })
      .limit(300),
    supabase.from("sales_decision_makers").select("*").match(scope).limit(600),
    supabase
      .from("sales_research")
      .select("prospect_id, business_fit_summary, verified_facts, researched_at")
      .match(scope)
      .order("researched_at", { ascending: false })
      .limit(400),
    supabase
      .from("sales_scores")
      .select("prospect_id, strongest_opportunity, recommended_use_case, scored_at")
      .match(scope)
      .order("scored_at", { ascending: false })
      .limit(400),
    supabase
      .from("sales_outreach_drafts")
      .select("*")
      .match(scope)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("sales_activities")
      .select("id, prospect_id, draft_id, activity_type, summary, metadata, occurred_at")
      .match(scope)
      .order("occurred_at", { ascending: false })
      .limit(1200),
    supabase
      .from("sales_followups")
      .select("prospect_id, due_at, status")
      .match(scope)
      .eq("status", "pending")
      .order("due_at", { ascending: true })
      .limit(300),
    supabase
      .from("sales_gmail_threads")
      .select("draft_id, direction, gmail_message_id, gmail_thread_id, sender_email, recipient_email, status, sent_at, replied_at")
      .match(scope)
      .limit(500),
    getSafeGmailConnectionStatus(businessId),
  ]);

  const prospects = (prospectsRes.data ?? []) as SalesProspectRecord[];
  const dms = (dmsRes.data ?? []) as SalesDecisionMakerRecord[];
  const researchRows = (researchRes.data ?? []) as Array<
    Pick<SalesResearchRecord, "prospect_id" | "business_fit_summary" | "verified_facts" | "researched_at">
  >;
  const scoreRows = (scoresRes.data ?? []) as Array<
    Pick<SalesScoreRecord, "prospect_id" | "strongest_opportunity" | "recommended_use_case" | "scored_at">
  >;
  const drafts = (draftsRes.data ?? []) as SalesOutreachDraftRecord[];
  const activities = (activitiesRes.data ?? []) as Array<
    Pick<SalesActivityRecord, "id" | "prospect_id" | "draft_id" | "activity_type" | "summary" | "metadata" | "occurred_at">
  >;
  const gmailThreads = (gmailThreadsRes.error ? [] : (gmailThreadsRes.data ?? [])) as Array<
    Pick<
      SalesGmailThreadRecord,
      "draft_id" | "direction" | "gmail_message_id" | "gmail_thread_id" | "sender_email" | "recipient_email" | "status" | "sent_at" | "replied_at"
    >
  >;

  const { byDraftId: trackingByDraft } = buildEmailTrackingSummaries({
    activities,
    gmailThreads,
  });

  // Extract preserved original AI snapshots & latest saved HTML / recipient / CC / BCC per draft
  const draftMetaById = new Map<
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
  >();
  // Iterate oldest -> newest so first `original_*` wins and latest `body_html`/`cc`/`bcc`/`recipient_override` wins
  const chronologicalActs = [...activities].sort(
    (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at),
  );
  for (const act of chronologicalActs) {
    if (act.activity_type !== "draft_edited" || !act.draft_id) continue;
    const m = asObj(act.metadata);
    const cur = draftMetaById.get(act.draft_id) ?? {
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
    if (Array.isArray(m.cc)) cur.cc = asStrings(m.cc);
    if (Array.isArray(m.bcc)) cur.bcc = asStrings(m.bcc);
    draftMetaById.set(act.draft_id, cur);
  }

  const dmsByProspect = new Map<string, SalesDecisionMakerRecord[]>();
  for (const dm of dms) {
    const arr = dmsByProspect.get(dm.prospect_id) ?? [];
    arr.push(dm);
    dmsByProspect.set(dm.prospect_id, arr);
  }
  const researchByProspect = new Map<string, (typeof researchRows)[number]>();
  for (const r of researchRows) {
    if (!researchByProspect.has(r.prospect_id)) researchByProspect.set(r.prospect_id, r);
  }
  const scoreByProspect = new Map<string, (typeof scoreRows)[number]>();
  for (const s of scoreRows) {
    if (!scoreByProspect.has(s.prospect_id)) scoreByProspect.set(s.prospect_id, s);
  }
  const draftsByProspect = new Map<string, SalesOutreachDraftRecord[]>();
  for (const d of drafts) {
    const arr = draftsByProspect.get(d.prospect_id) ?? [];
    arr.push(d);
    draftsByProspect.set(d.prospect_id, arr);
  }
  const activitiesByProspect = new Map<string, typeof activities>();
  for (const a of activities) {
    const arr = activitiesByProspect.get(a.prospect_id) ?? [];
    arr.push(a);
    activitiesByProspect.set(a.prospect_id, arr);
  }
  const followupByProspect = new Map<string, string>();
  for (const f of followupsRes.data ?? []) {
    if (!followupByProspect.has(f.prospect_id)) followupByProspect.set(f.prospect_id, f.due_at);
  }

  const workspaceProspects: WorkspaceProspectItem[] = prospects.map((p) => {
    const pDms = (dmsByProspect.get(p.id) ?? []).sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
    const primary = pDms[0] ?? null;
    const res = researchByProspect.get(p.id) ?? null;
    const sc = scoreByProspect.get(p.id) ?? null;
    const pDrafts = draftsByProspect.get(p.id) ?? [];
    const pActs = activitiesByProspect.get(p.id) ?? [];

    const rawFacts = Array.isArray(res?.verified_facts) ? res.verified_facts : [];
    const verifiedFacts = rawFacts
      .map((f) => asObj(f as JsonValue))
      .map((f) => ({
        topic: typeof f.topic === "string" ? f.topic : "evidence",
        quote: typeof f.quote === "string" ? f.quote : typeof f.claim === "string" ? f.claim : "",
        url: typeof f.url === "string" ? f.url : null,
      }))
      .filter((f) => f.quote.length > 0);

    const mappedDrafts: WorkspaceDraftItem[] = pDrafts.map((d) => {
      const dmMeta = draftMetaById.get(d.id);
      return {
        id: d.id,
        channel: d.channel,
        approach: d.approach,
        subject: d.subject,
        body: d.body,
        body_html: dmMeta?.bodyHtml ?? null,
        status: d.status,
        verified_detail_referenced: d.verified_detail_referenced,
        created_at: d.created_at,
        recipient_override: dmMeta?.recipientOverride ?? null,
        saved_cc: dmMeta?.cc ?? [],
        saved_bcc: dmMeta?.bcc ?? [],
        original_subject: dmMeta?.originalSubject ?? null,
        original_body: dmMeta?.originalBody ?? null,
        original_body_html: dmMeta?.originalBodyHtml ?? null,
        tracking: trackingByDraft[d.id] ?? null,
      };
    });

    const hasPendingEmail = mappedDrafts.some(
      (d) => d.channel === "email" && d.status !== "copied" && d.status !== "rejected",
    );

    return {
      id: p.id,
      business_name: p.business_name,
      website_url: p.website_url,
      normalized_domain: p.normalized_domain,
      industry: p.industry,
      location: p.location,
      country: p.country,
      latest_score: p.latest_score,
      priority: p.priority,
      pipeline_stage: p.pipeline_stage,
      lost_reason: p.lost_reason,
      discovery_metadata: p.discovery_metadata,
      description: res?.business_fit_summary ?? p.description ?? null,
      business_opportunity: sc?.strongest_opportunity ?? sc?.recommended_use_case ?? null,
      contact_name: primary?.full_name ?? null,
      contact_role: primary?.designation ?? null,
      contact_email: primary?.public_business_email ?? p.public_email ?? null,
      contact_email_verified: Boolean(primary?.verification_status === "verified" && primary.public_business_email),
      contact_phone: primary?.public_business_phone ?? p.public_phone ?? null,
      contact_profile_url: primary?.public_profile_url ?? null,
      suppressed: Boolean(p.notes?.includes("[SUPPRESSED:")),
      last_interaction_at: pActs[0]?.occurred_at ?? p.last_contact_at ?? res?.researched_at ?? null,
      followup_due_at: followupByProspect.get(p.id) ?? p.next_followup_at ?? null,
      next_action: p.notes?.includes("[SUPPRESSED:")
        ? "Suppressed"
        : p.pipeline_stage === "contacted"
          ? "Wait for reply / follow up"
          : hasPendingEmail
            ? "Review & send email"
            : res
              ? "Generate draft"
              : "Run research",
      has_research: Boolean(res && verifiedFacts.length > 0),
      verified_facts: verifiedFacts.slice(0, 6),
      decision_makers: pDms.map((d) => ({
        id: d.id,
        full_name: d.full_name,
        designation: d.designation,
        public_business_email: d.public_business_email,
        verification_status: d.verification_status,
      })),
      drafts: mappedDrafts,
      recent_activities: pActs.slice(0, 6).map((a) => ({
        id: a.id,
        summary: a.summary,
        occurred_at: a.occurred_at,
      })),
    };
  });

  const runtime = getSalesAgentRuntimeSummary();

  return (
    <QuickOutreachWorkspace
      businessId={businessId}
      senderBusinessName={context.activeBusiness.name}
      campaignId={campaignId}
      campaignName={targetCampaign.name}
      availableCampaigns={context.businessCampaigns.map((c) => ({
        id: c.id,
        name: c.name,
        prospects_created: c.prospects_created,
      }))}
      prospects={workspaceProspects}
      initialProspectId={UUID_REGEX.test(reqProspect) ? reqProspect : null}
      gmailConnected={gmailStatus.connected}
      gmailAddress={gmailStatus.gmailAddress}
      resendConfigured={runtime.emailProviderConfigured}
      defaultEmailProvider={
        gmailStatus.connected && (gmailStatus.isDefaultSender || !runtime.emailProviderConfigured)
          ? "gmail"
          : "resend"
      }
    />
  );
}

export default function OutreachPage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string; prospect?: string }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton cards={2} rows={6} />}>
      <OutreachContent searchParams={searchParams} />
    </Suspense>
  );
}
