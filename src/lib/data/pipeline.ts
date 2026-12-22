import type { SupabaseClient } from "@supabase/supabase-js";
import { buildEmailTrackingSummaries, type EmailTrackingSummary } from "@/lib/outreach/tracking-summary";
import {
  PIPELINE_STAGES_13,
  resolvePipelineStage13,
  type PipelineStage13Key,
} from "@/lib/pipeline/stages";
import { UUID_REGEX } from "@/lib/discovery/types";
import type {
  Database,
  JsonValue,
  SalesActivityRecord,
  SalesDecisionMakerRecord,
  SalesFollowupRecord,
  SalesGmailThreadRecord,
  SalesOutreachDraftRecord,
  SalesProspectRecord,
  SalesResearchRecord,
  SalesScoreRecord,
} from "@/types/database";

export interface PipelineProspectItem {
  id: string;
  business_id: string;
  campaign_id: string;
  business_name: string;
  website_url: string | null;
  normalized_domain: string | null;
  industry: string | null;
  location: string | null;
  country: string | null;
  description: string | null;
  products_services: string | null;
  review_status: string;
  suppressed: boolean;
  latest_score: number | null;
  priority: string;
  qualification_status: string | null;
  qualification_reasoning: string | null;
  business_opportunity: string | null;
  recommended_use_case: string | null;
  stage13: PipelineStage13Key;
  pipeline_stage_raw: string;
  lost_reason: string | null;
  whatsapp_status: string | null;
  support_channels: string[];
  primary_contact_name: string | null;
  primary_contact_role: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  primary_contact_profile_url: string | null;
  email_verification_status: "verified" | "unverified" | "missing";
  has_named_decision_maker: boolean;
  decision_makers: Array<{
    id: string;
    full_name: string | null;
    designation: string;
    public_business_email: string | null;
    public_business_phone: string | null;
    public_profile_url: string | null;
    verification_status: string;
    confidence: string;
    source_url: string | null;
    is_primary: boolean;
  }>;
  evidence_count: number;
  source_urls: string[];
  verified_facts: Array<{
    topic: string;
    claim: string;
    quote: string;
    url: string | null;
  }>;
  research_summary: string | null;
  drafts: Array<{
    id: string;
    channel: string;
    approach: string;
    subject: string | null;
    body: string;
    status: string;
    verified_detail_referenced: string | null;
    created_at: string;
    tracking: EmailTrackingSummary | null;
  }>;
  draft_count: number;
  approved_draft_count: number;
  sent_draft_count: number;
  primary_channel: string | null;
  email_delivery_state: string;
  email_delivery_label: string;
  date_contacted: string | null;
  last_interaction_at: string | null;
  reply_status: "replied" | "none";
  reply_history: Array<{
    id: string;
    summary: string;
    occurred_at: string;
    classification: string | null;
  }>;
  followup_due_at: string | null;
  next_action: string | null;
  notes: string | null;
  recent_activities: Array<{
    id: string;
    activity_type: string;
    summary: string;
    occurred_at: string;
  }>;
  tracking_rollup: {
    humanOpens: number;
    proxyOpens: number;
    automatedOpens: number;
    clicks: number;
    bounces: number;
  };
}

export interface PipelineDashboardMetrics {
  totalProspects: number;
  qualifiedProspects: number;
  readyToContact: number;
  contacted: number;
  repliesReceived: number;
  meetingsBooked: number;
  demosCompleted: number;
  proposalsSent: number;
  negotiations: number;
  wonDeals: number;
  lostDeals: number;
  notInterested: number;
  withVerifiedEmail: number;
  withAnyEmail: number;
  withNamedDecisionMaker: number;
  totalDrafts: number;
  draftsAwaitingApproval: number;
  draftsApproved: number;
  draftsSent: number;
  qualificationRatePct: number;
  replyRatePct: number;
  meetingRatePct: number;
  winRatePct: number;
  stageCounts: Record<PipelineStage13Key, number>;
}

export interface CampaignPipelineWorkspaceData {
  campaign: {
    id: string;
    name: string;
    status: string;
    objective: string;
    target_industry: string | null;
    target_country: string | null;
    target_location: string | null;
    created_at: string;
  };
  metrics: PipelineDashboardMetrics;
  industries: string[];
  locations: string[];
  prospects: PipelineProspectItem[];
}

function asObj(raw: JsonValue | null | undefined): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function pct(num: number, denom: number): number {
  if (denom <= 0) return 0;
  return Math.round((num / denom) * 1000) / 10;
}

/**
 * Loads the complete campaign sales pipeline, outreach tracking, research evidence,
 * decision-makers, drafts, replies, and activities directly from existing Supabase tables.
 * Strictly read-only and isolated by `businessId` + `campaignId`.
 */
export async function getCampaignPipelineWorkspace(
  supabase: SupabaseClient<Database>,
  businessId: string,
  campaignId: string,
): Promise<CampaignPipelineWorkspaceData | null> {
  if (!UUID_REGEX.test(businessId) || !UUID_REGEX.test(campaignId)) {
    return null;
  }

  const { data: campaign, error: campErr } = await supabase
    .from("sales_campaigns")
    .select("id, name, status, objective, target_industry, target_country, target_location, created_at")
    .eq("id", campaignId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (campErr || !campaign) return null;

  const scope = { business_id: businessId, campaign_id: campaignId };

  const [prospectsRes, dmsRes, researchRes, scoresRes, draftsRes, activitiesRes, followupsRes, gmailThreadsRes] =
    await Promise.all([
      supabase
        .from("sales_prospects")
        .select("*")
        .match(scope)
        .order("latest_score", { ascending: false, nullsFirst: false })
        .limit(500),
      supabase
        .from("sales_decision_makers")
        .select("*")
        .match(scope)
        .order("is_primary", { ascending: false })
        .limit(1000),
      supabase
        .from("sales_research")
        .select("*")
        .match(scope)
        .order("researched_at", { ascending: false })
        .limit(500),
      supabase
        .from("sales_scores")
        .select("*")
        .match(scope)
        .order("scored_at", { ascending: false })
        .limit(500),
      supabase
        .from("sales_outreach_drafts")
        .select("*")
        .match(scope)
        .order("created_at", { ascending: false })
        .limit(1000),
      supabase
        .from("sales_activities")
        .select("*")
        .match(scope)
        .order("occurred_at", { ascending: false })
        .limit(1500),
      supabase
        .from("sales_followups")
        .select("*")
        .match(scope)
        .order("due_at", { ascending: true })
        .limit(500),
      supabase
        .from("sales_gmail_threads")
        .select("draft_id, prospect_id, direction, gmail_message_id, gmail_thread_id, sender_email, recipient_email, status, sent_at, replied_at")
        .match(scope)
        .limit(1000),
    ]);

  const prospects = (prospectsRes.data ?? []) as SalesProspectRecord[];
  const dms = (dmsRes.data ?? []) as SalesDecisionMakerRecord[];
  const researchRows = (researchRes.data ?? []) as SalesResearchRecord[];
  const scoreRows = (scoresRes.data ?? []) as SalesScoreRecord[];
  const drafts = (draftsRes.data ?? []) as SalesOutreachDraftRecord[];
  const activities = (activitiesRes.data ?? []) as SalesActivityRecord[];
  const followups = (followupsRes.data ?? []) as SalesFollowupRecord[];
  const gmailThreads = (gmailThreadsRes.error ? [] : (gmailThreadsRes.data ?? [])) as Array<
    Pick<
      SalesGmailThreadRecord,
      "draft_id" | "prospect_id" | "direction" | "gmail_message_id" | "gmail_thread_id" | "sender_email" | "recipient_email" | "status" | "sent_at" | "replied_at"
    >
  >;

  const { byDraftId: trackingByDraft } = buildEmailTrackingSummaries({
    activities,
    gmailThreads,
  });

  // Group related records by prospect_id
  const dmsByProspect = new Map<string, SalesDecisionMakerRecord[]>();
  for (const dm of dms) {
    const arr = dmsByProspect.get(dm.prospect_id) ?? [];
    arr.push(dm);
    dmsByProspect.set(dm.prospect_id, arr);
  }

  const researchByProspect = new Map<string, SalesResearchRecord>();
  for (const r of researchRows) {
    if (!researchByProspect.has(r.prospect_id)) researchByProspect.set(r.prospect_id, r);
  }

  const scoreByProspect = new Map<string, SalesScoreRecord>();
  for (const s of scoreRows) {
    if (!scoreByProspect.has(s.prospect_id)) scoreByProspect.set(s.prospect_id, s);
  }

  const draftsByProspect = new Map<string, SalesOutreachDraftRecord[]>();
  for (const d of drafts) {
    const arr = draftsByProspect.get(d.prospect_id) ?? [];
    arr.push(d);
    draftsByProspect.set(d.prospect_id, arr);
  }

  const activitiesByProspect = new Map<string, SalesActivityRecord[]>();
  for (const a of activities) {
    const arr = activitiesByProspect.get(a.prospect_id) ?? [];
    arr.push(a);
    activitiesByProspect.set(a.prospect_id, arr);
  }

  const nextFollowupByProspect = new Map<string, string>();
  for (const f of followups) {
    if (f.status === "pending" && !nextFollowupByProspect.has(f.prospect_id)) {
      nextFollowupByProspect.set(f.prospect_id, f.due_at);
    }
  }

  const stageCounts = Object.fromEntries(
    PIPELINE_STAGES_13.map((s) => [s.key, 0]),
  ) as Record<PipelineStage13Key, number>;

  const industriesSet = new Set<string>();
  const locationsSet = new Set<string>();

  const items: PipelineProspectItem[] = prospects.map((p) => {
    const pDms = dmsByProspect.get(p.id) ?? [];
    const primaryDm = pDms.find((d) => d.is_primary) ?? pDms[0] ?? null;
    const research = researchByProspect.get(p.id) ?? null;
    const score = scoreByProspect.get(p.id) ?? null;
    const pDrafts = draftsByProspect.get(p.id) ?? [];
    const pActs = activitiesByProspect.get(p.id) ?? [];

    const stage13 = resolvePipelineStage13({
      pipeline_stage: p.pipeline_stage,
      lost_reason: p.lost_reason,
      discovery_metadata: p.discovery_metadata,
    });
    stageCounts[stage13] = (stageCounts[stage13] ?? 0) + 1;

    if (p.industry?.trim()) industriesSet.add(p.industry.trim());
    if (p.country?.trim()) locationsSet.add(p.country.trim());
    if (p.location?.trim()) locationsSet.add(p.location.trim());

    const rawSignals = asObj(p.channel_signals);
    const supportChannels = Array.isArray(rawSignals.support_channels)
      ? rawSignals.support_channels.filter((x): x is string => typeof x === "string")
      : [];
    const whatsappStatus = typeof rawSignals.whatsapp_status === "string" ? rawSignals.whatsapp_status : null;

    const rawFacts = Array.isArray(research?.verified_facts) ? research.verified_facts : [];
    const parsedFacts = rawFacts
      .map((f) => asObj(f as JsonValue))
      .map((f) => ({
        topic: typeof f.topic === "string" ? f.topic : "evidence",
        claim: typeof f.claim === "string" ? f.claim : typeof f.quote === "string" ? f.quote : "",
        quote: typeof f.quote === "string" ? f.quote : "",
        url: typeof f.url === "string" ? f.url : null,
      }))
      .filter((f) => f.claim.length > 0 || f.quote.length > 0);

    const sourceUrls = Array.isArray(research?.source_urls)
      ? research.source_urls.filter((u): u is string => typeof u === "string")
      : p.source_url
        ? [p.source_url]
        : [];

    const primaryEmail = primaryDm?.public_business_email ?? p.public_email ?? null;
    const emailVerified = Boolean(
      primaryDm?.verification_status === "verified" && primaryDm.public_business_email,
    );
    const emailVerificationStatus: "verified" | "unverified" | "missing" = !primaryEmail
      ? "missing"
      : emailVerified
        ? "verified"
        : "unverified";

    const hasNamedDm = pDms.some((d) => Boolean(d.full_name?.trim()));

    const scoreSnap = asObj(score?.weights_snapshot);
    const qualStatus = typeof scoreSnap.qualification_status === "string" ? scoreSnap.qualification_status : null;
    const nextAction = typeof scoreSnap.next_action === "string" ? scoreSnap.next_action : null;

    const mappedDrafts = pDrafts.map((d) => ({
      id: d.id,
      channel: d.channel,
      approach: d.approach,
      subject: d.subject,
      body: d.body,
      status: d.status,
      verified_detail_referenced: d.verified_detail_referenced,
      created_at: d.created_at,
      tracking: trackingByDraft[d.id] ?? null,
    }));

    const sentTrackings = mappedDrafts
      .map((d) => d.tracking)
      .filter((t): t is EmailTrackingSummary => Boolean(t && t.deliveryState !== "not_sent"));
    const latestTracking = sentTrackings.sort(
      (a, b) => Date.parse(b.sentAt ?? "0") - Date.parse(a.sentAt ?? "0"),
    )[0] ?? null;

    const replyActs = pActs.filter((a) => a.activity_type === "response_received");

    const trackingRollup = sentTrackings.reduce(
      (acc, t) => ({
        humanOpens: acc.humanOpens + t.humanOpenCount,
        proxyOpens: acc.proxyOpens + t.proxyOpenCount,
        automatedOpens: acc.automatedOpens + t.automatedOpenCount,
        clicks: acc.clicks + t.clickCount,
        bounces: acc.bounces + (t.deliveryState === "bounced" ? 1 : 0),
      }),
      { humanOpens: 0, proxyOpens: 0, automatedOpens: 0, clicks: 0, bounces: 0 },
    );

    const lastInteractionAt = pActs[0]?.occurred_at ?? p.last_contact_at ?? research?.researched_at ?? p.discovered_at;

    return {
      id: p.id,
      business_id: p.business_id,
      campaign_id: p.campaign_id,
      business_name: p.business_name,
      website_url: p.website_url,
      normalized_domain: p.normalized_domain,
      industry: p.industry,
      location: p.location,
      country: p.country,
      description: research?.business_fit_summary ?? p.description ?? null,
      products_services: p.products_services,
      review_status: p.review_status,
      suppressed: Boolean(p.notes?.includes("[SUPPRESSED:")),
      latest_score: p.latest_score,
      priority: p.priority,
      qualification_status: qualStatus,
      qualification_reasoning: score?.reasoning ?? null,
      business_opportunity: score?.strongest_opportunity ?? null,
      recommended_use_case: score?.recommended_use_case ?? null,
      stage13,
      pipeline_stage_raw: p.pipeline_stage,
      lost_reason: p.lost_reason,
      whatsapp_status: whatsappStatus,
      support_channels: supportChannels,
      primary_contact_name: primaryDm?.full_name ?? null,
      primary_contact_role: primaryDm?.designation ?? null,
      primary_contact_email: primaryEmail,
      primary_contact_phone: primaryDm?.public_business_phone ?? p.public_phone ?? null,
      primary_contact_profile_url: primaryDm?.public_profile_url ?? null,
      email_verification_status: emailVerificationStatus,
      has_named_decision_maker: hasNamedDm,
      decision_makers: pDms.map((d) => ({
        id: d.id,
        full_name: d.full_name,
        designation: d.designation,
        public_business_email: d.public_business_email,
        public_business_phone: d.public_business_phone,
        public_profile_url: d.public_profile_url,
        verification_status: d.verification_status,
        confidence: d.confidence,
        source_url: d.source_url,
        is_primary: d.is_primary,
      })),
      evidence_count: parsedFacts.length,
      source_urls: sourceUrls,
      verified_facts: parsedFacts.slice(0, 10),
      research_summary: research?.business_fit_summary ?? null,
      drafts: mappedDrafts,
      draft_count: mappedDrafts.length,
      approved_draft_count: mappedDrafts.filter((d) => d.status === "approved").length,
      sent_draft_count: mappedDrafts.filter((d) => d.status === "copied").length,
      primary_channel: mappedDrafts[0]?.channel ?? (primaryEmail ? "email" : null),
      email_delivery_state: latestTracking?.deliveryState ?? "not_sent",
      email_delivery_label: latestTracking?.deliveryLabel ?? "Not sent",
      date_contacted: p.last_contact_at ?? latestTracking?.sentAt ?? null,
      last_interaction_at: lastInteractionAt,
      reply_status:
        replyActs.length > 0 ||
        ["replied", "meeting_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(stage13)
          ? "replied"
          : "none",
      reply_history: replyActs.map((a) => {
        const m = asObj(a.metadata);
        return {
          id: a.id,
          summary: a.summary,
          occurred_at: a.occurred_at,
          classification: typeof m.classification === "string" ? m.classification : null,
        };
      }),
      followup_due_at: nextFollowupByProspect.get(p.id) ?? p.next_followup_at ?? null,
      next_action:
        stage13 === "not_interested"
          ? "Do not contact (marked Not Interested)"
          : stage13 === "won"
            ? "Onboard customer"
            : nextAction ?? (mappedDrafts.some((d) => d.status === "draft") ? "Review & approve outreach draft" : "Review prospect"),
      notes: p.notes,
      recent_activities: pActs.slice(0, 8).map((a) => ({
        id: a.id,
        activity_type: a.activity_type,
        summary: a.summary,
        occurred_at: a.occurred_at,
      })),
      tracking_rollup: trackingRollup,
    };
  });

  const qualifiedCount = items.filter((p) =>
    ["qualified", "ready_to_contact", "contacted", "replied", "meeting_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(p.stage13),
  ).length;
  const contactedCount = items.filter((p) =>
    ["contacted", "replied", "meeting_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(p.stage13),
  ).length;
  const repliedCount = items.filter((p) =>
    p.reply_status === "replied",
  ).length;
  const meetingsCount = items.filter((p) =>
    ["meeting_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(p.stage13),
  ).length;
  const demosCompletedCount = items.filter((p) =>
    ["demo_completed", "proposal_sent", "negotiation", "won"].includes(p.stage13),
  ).length;
  const proposalsCount = items.filter((p) =>
    ["proposal_sent", "negotiation", "won"].includes(p.stage13),
  ).length;
  const wonCount = stageCounts.won ?? 0;

  return {
    campaign,
    metrics: {
      totalProspects: items.length,
      qualifiedProspects: qualifiedCount,
      readyToContact: stageCounts.ready_to_contact ?? 0,
      contacted: contactedCount,
      repliesReceived: repliedCount,
      meetingsBooked: meetingsCount,
      demosCompleted: demosCompletedCount,
      proposalsSent: proposalsCount,
      negotiations: stageCounts.negotiation ?? 0,
      wonDeals: wonCount,
      lostDeals: stageCounts.lost ?? 0,
      notInterested: stageCounts.not_interested ?? 0,
      withVerifiedEmail: items.filter((p) => p.email_verification_status === "verified").length,
      withAnyEmail: items.filter((p) => p.email_verification_status !== "missing").length,
      withNamedDecisionMaker: items.filter((p) => p.has_named_decision_maker).length,
      totalDrafts: drafts.length,
      draftsAwaitingApproval: drafts.filter((d) => d.status === "draft" || d.status === "edited").length,
      draftsApproved: drafts.filter((d) => d.status === "approved").length,
      draftsSent: drafts.filter((d) => d.status === "copied").length,
      qualificationRatePct: pct(qualifiedCount, items.length),
      replyRatePct: pct(repliedCount, contactedCount),
      meetingRatePct: pct(meetingsCount, Math.max(repliedCount, contactedCount)),
      winRatePct: pct(wonCount, Math.max(contactedCount, items.length)),
      stageCounts,
    },
    industries: Array.from(industriesSet).sort((a, b) => a.localeCompare(b)),
    locations: Array.from(locationsSet).sort((a, b) => a.localeCompare(b)),
    prospects: items,
  };
}
