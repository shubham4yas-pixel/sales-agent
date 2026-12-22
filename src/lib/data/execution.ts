import type { SupabaseClient } from "@supabase/supabase-js";
import { extractPlanFromNotes, type EmbeddedCampaignPlanState } from "@/lib/agents/orchestrator";
import type {
  Database,
  SalesActivityRecord,
  SalesDecisionMakerRecord,
  SalesFollowupRecord,
  SalesOutreachDraftRecord,
  SalesProspectRecord,
} from "@/types/database";

export interface CampaignExecutionSnapshot {
  campaignId: string;
  campaignName: string;
  campaignStatus: string;
  objective: string;
  plan: EmbeddedCampaignPlanState | null;
  pipeline: {
    discovered: number;
    researched: number;
    qualified: number;
    contactIdentified: number;
    draftGenerated: number;
    approved: number;
    sent: number;
    replied: number;
    converted: number;
  };
  metrics: {
    activeProspects: number;
    rejectedProspects: number;
    suppressedProspects: number;
    decisionMakersIdentified: number;
    messagesGenerated: number;
    messagesAwaitingApproval: number;
    messagesApproved: number;
    messagesSent: number;
    repliesReceived: number;
    interestedProspects: number;
    meetingsBooked: number;
    pendingFollowups: number;
    estimatedAiCostUsd: number;
    conversionRatePct: number;
  };
  industries: string[];
  topProspects: Array<{
    id: string;
    business_name: string;
    website_url: string | null;
    industry: string | null;
    description: string | null;
    business_opportunity: string | null;
    evidence_count: number;
    verified_fact_sample: string | null;
    email_draft_subject: string | null;
    email_draft_preview: string | null;
    latest_score: number | null;
    priority: string;
    pipeline_stage: string;
    review_status: string;
    primary_contact_name: string | null;
    primary_contact_role: string | null;
    primary_contact_email: string | null;
    primary_contact_email_verified: boolean;
    primary_profile_url: string | null;
    draft_count: number;
    approved_draft_count: number;
  }>;
  recentActivities: SalesActivityRecord[];
}

export async function getCampaignExecutionSnapshot(
  supabase: SupabaseClient<Database>,
  businessId: string,
  campaignId: string,
): Promise<CampaignExecutionSnapshot | null> {
  const { data: campaign } = await supabase
    .from("sales_campaigns")
    .select("*")
    .eq("id", campaignId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!campaign) return null;

  const [prospectsRes, dmsRes, researchRes, draftsRes, activitiesRes, followupsRes, replyCountRes, jobCostsRes, scoresRes] =
    await Promise.all([
      supabase
        .from("sales_prospects")
        .select("*")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId)
        .order("latest_score", { ascending: false, nullsFirst: false }),
      supabase
        .from("sales_decision_makers")
        .select("*")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId),
      supabase
        .from("sales_research")
        .select("prospect_id, estimated_cost_usd, verified_facts, business_fit_summary, researched_at")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId)
        .order("researched_at", { ascending: false }),
      supabase
        .from("sales_outreach_drafts")
        .select("*")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId),
      supabase
        .from("sales_activities")
        .select("*")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId)
        .order("occurred_at", { ascending: false })
        .limit(20),
      supabase
        .from("sales_followups")
        .select("*")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId),
      supabase
        .from("sales_activities")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId)
        .eq("activity_type", "response_received"),
      supabase
        .from("sales_discovery_jobs")
        .select("estimated_cost_usd")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId),
      supabase
        .from("sales_scores")
        .select("prospect_id, recommended_use_case, scored_at")
        .eq("business_id", businessId)
        .eq("campaign_id", campaignId)
        .order("scored_at", { ascending: false }),
    ]);

  const plan = extractPlanFromNotes(campaign.notes);
  const minScore = plan?.spec.minQualificationScore ?? 60;

  const prospects = (prospectsRes.data ?? []) as SalesProspectRecord[];
  const dms = (dmsRes.data ?? []) as SalesDecisionMakerRecord[];
  const researchRows = researchRes.data ?? [];
  const latestResearchByProspect = new Map<
    string,
    { evidenceCount: number; sampleFact: string | null; summary: string | null }
  >();
  for (const r of researchRows) {
    if (latestResearchByProspect.has(r.prospect_id)) continue;
    const rawFacts = Array.isArray(r.verified_facts) ? r.verified_facts : [];
    const firstObj =
      rawFacts[0] && typeof rawFacts[0] === "object" && !Array.isArray(rawFacts[0])
        ? (rawFacts[0] as Record<string, unknown>)
        : null;
    const sample =
      firstObj && typeof firstObj.claim === "string"
        ? firstObj.claim
        : firstObj && typeof firstObj.quote === "string"
          ? firstObj.quote
          : null;
    latestResearchByProspect.set(r.prospect_id, {
      evidenceCount: rawFacts.length,
      sampleFact: sample,
      summary: typeof r.business_fit_summary === "string" ? r.business_fit_summary : null,
    });
  }

  const latestOpportunityByProspect = new Map<string, string>();
  for (const s of scoresRes.data ?? []) {
    if (!latestOpportunityByProspect.has(s.prospect_id) && s.recommended_use_case) {
      latestOpportunityByProspect.set(s.prospect_id, s.recommended_use_case);
    }
  }

  const drafts = (draftsRes.data ?? []) as SalesOutreachDraftRecord[];
  const activities = (activitiesRes.data ?? []) as SalesActivityRecord[];
  const followups = (followupsRes.data ?? []) as SalesFollowupRecord[];

  const researchedIds = new Set(researchRows.map((r) => r.prospect_id));
  const dmsByProspect = new Map<string, SalesDecisionMakerRecord[]>();
  for (const dm of dms) {
    const arr = dmsByProspect.get(dm.prospect_id) ?? [];
    arr.push(dm);
    dmsByProspect.set(dm.prospect_id, arr);
  }
  const draftsByProspect = new Map<string, SalesOutreachDraftRecord[]>();
  for (const d of drafts) {
    const arr = draftsByProspect.get(d.prospect_id) ?? [];
    arr.push(d);
    draftsByProspect.set(d.prospect_id, arr);
  }

  const activeProspects = prospects.filter((p) => p.review_status !== "rejected");
  const rejectedProspects = prospects.length - activeProspects.length;
  const suppressedProspects = prospects.filter((p) =>
    Boolean(p.notes?.includes("[SUPPRESSED:")),
  ).length;

  const qualifiedProspects = activeProspects.filter(
    (p) => (p.latest_score ?? 0) >= minScore || p.pipeline_stage === "qualified",
  );
  const contactIdentifiedProspects = activeProspects.filter(
    (p) => (dmsByProspect.get(p.id)?.length ?? 0) > 0,
  );
  const draftGeneratedProspects = activeProspects.filter(
    (p) => (draftsByProspect.get(p.id)?.length ?? 0) > 0,
  );
  const approvedProspects = activeProspects.filter((p) =>
    (draftsByProspect.get(p.id) ?? []).some(
      (d) => d.status === "approved" || d.status === "copied",
    ),
  );
  const sentProspects = activeProspects.filter((p) =>
    ["contacted", "responded", "demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
      p.pipeline_stage,
    ),
  );
  const repliedProspects = activeProspects.filter((p) =>
    ["responded", "demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
      p.pipeline_stage,
    ),
  );
  const convertedProspects = activeProspects.filter((p) =>
    ["demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
      p.pipeline_stage,
    ),
  );

  const researchCost = researchRows.reduce(
    (sum, r) => sum + Number(r.estimated_cost_usd ?? 0),
    0,
  );
  const draftCost = drafts.reduce(
    (sum, d) => sum + Number(d.estimated_cost_usd ?? 0),
    0,
  );
  const discoveryCost = (jobCostsRes.data ?? []).reduce(
    (sum, j) => sum + Number(j.estimated_cost_usd ?? 0),
    0,
  );

  const messagesAwaitingApproval = drafts.filter(
    (d) => d.status === "draft" || d.status === "edited",
  ).length;
  const messagesApproved = drafts.filter((d) => d.status === "approved").length;
  const messagesSent = drafts.filter((d) => d.status === "copied").length;
  const repliesReceived = replyCountRes.count ?? activities.filter(
    (a) => a.activity_type === "response_received",
  ).length;
  const meetingsBooked = activeProspects.filter((p) =>
    ["demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
      p.pipeline_stage,
    ),
  ).length;
  const interestedProspects = activeProspects.filter((p) =>
    ["responded", "demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
      p.pipeline_stage,
    ),
  ).length;

  const conversionRatePct =
    sentProspects.length > 0
      ? Math.round((convertedProspects.length / sentProspects.length) * 1000) / 10
      : 0;

  const industries = Array.from(
    new Set(
      activeProspects
        .map((p) => p.industry?.trim())
        .filter((i): i is string => Boolean(i)),
    ),
  ).sort((a, b) => a.localeCompare(b));

  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    campaignStatus: campaign.status,
    objective: campaign.objective,
    plan,
    industries,
    pipeline: {
      discovered: activeProspects.length,
      researched: activeProspects.filter((p) => researchedIds.has(p.id) || p.latest_score !== null).length,
      qualified: qualifiedProspects.length,
      contactIdentified: contactIdentifiedProspects.length,
      draftGenerated: draftGeneratedProspects.length,
      approved: approvedProspects.length,
      sent: sentProspects.length,
      replied: repliedProspects.length,
      converted: convertedProspects.length,
    },
    metrics: {
      activeProspects: activeProspects.length,
      rejectedProspects,
      suppressedProspects,
      decisionMakersIdentified: dms.length,
      messagesGenerated: drafts.length,
      messagesAwaitingApproval,
      messagesApproved,
      messagesSent,
      repliesReceived,
      interestedProspects,
      meetingsBooked,
      pendingFollowups: followups.filter((f) => f.status === "pending").length,
      estimatedAiCostUsd: Number((researchCost + draftCost + discoveryCost).toFixed(4)),
      conversionRatePct,
    },
    topProspects: activeProspects.slice(0, 200).map((p) => {
      const pDms = (dmsByProspect.get(p.id) ?? []).sort(
        (a, b) => Number(b.is_primary) - Number(a.is_primary),
      );
      const primary = pDms[0] ?? null;
      const pDrafts = draftsByProspect.get(p.id) ?? [];
      const initialEmailDraft =
        pDrafts.find((d) => d.channel === "email" && d.approach !== "follow_up") ??
        pDrafts.find((d) => d.channel === "email") ??
        null;
      const rInfo = latestResearchByProspect.get(p.id);
      return {
        id: p.id,
        business_name: p.business_name,
        website_url: p.website_url,
        industry: p.industry,
        description: rInfo?.summary ?? p.description ?? null,
        business_opportunity: latestOpportunityByProspect.get(p.id) ?? null,
        evidence_count: rInfo?.evidenceCount ?? 0,
        verified_fact_sample: rInfo?.sampleFact ?? null,
        email_draft_subject: initialEmailDraft?.subject ?? null,
        email_draft_preview: initialEmailDraft?.body ?? null,
        latest_score: p.latest_score,
        priority: p.priority,
        pipeline_stage: p.pipeline_stage,
        review_status: p.review_status,
        primary_contact_name: primary?.full_name ?? null,
        primary_contact_role: primary?.designation ?? null,
        primary_contact_email: primary?.public_business_email ?? p.public_email ?? null,
        primary_contact_email_verified: Boolean(
          primary?.verification_status === "verified" && primary?.public_business_email,
        ),
        primary_profile_url: primary?.public_profile_url ?? null,
        draft_count: pDrafts.length,
        approved_draft_count: pDrafts.filter((d) => d.status === "approved" || d.status === "copied").length,
      };
    }),
    recentActivities: activities,
  };
}
