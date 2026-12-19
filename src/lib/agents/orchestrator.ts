import type { SupabaseClient } from "@supabase/supabase-js";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { getFirstConfiguredSearchProvider } from "@/lib/discovery/providers/index";
import { createDiscoveryJob, advanceDiscoveryJobStep } from "@/lib/discovery/jobs";
import { runCompanyResearch } from "./company-research";
import { generatePersonalizedOutreach } from "./outreach";
import { buildExecutionPlanSteps, interpretFollowUpInstruction, planCampaignFromPrompt } from "./planner";
import {
  isSafeRecord,
  type CampaignSpec,
  type DiscoveredDecisionMaker,
  type EvidenceItem,
  type ExecutionPlanStep,
} from "./types";
import type {
  Database,
  JsonValue,
  SalesBusinessRecord,
  SalesCampaignRecord,
  SalesProspectRecord,
} from "@/types/database";

export const PLAN_NOTES_MARKER = "<!--SA_PLAN:";
export const PLAN_NOTES_END = "-->";

export interface EmbeddedCampaignPlanState {
  prompt: string;
  spec: CampaignSpec;
  steps: ExecutionPlanStep[];
  missingDetails: string[];
  executionStatus: "draft" | "planning" | "running" | "paused" | "awaiting_approval" | "executing" | "completed" | "failed" | "cancelled";
  currentStage: ExecutionPlanStep["key"] | "completed";
  summary: string;
  refinements: Array<{ instruction: string; summary: string; at: string }>;
  lastCheckpointAt: string;
}

export function extractPlanFromNotes(notes: string | null | undefined): EmbeddedCampaignPlanState | null {
  if (!notes) return null;
  const start = notes.indexOf(PLAN_NOTES_MARKER);
  if (start === -1) return null;
  const end = notes.indexOf(PLAN_NOTES_END, start);
  if (end === -1) return null;
  const rawJson = notes.slice(start + PLAN_NOTES_MARKER.length, end).trim();
  try {
    return JSON.parse(rawJson) as EmbeddedCampaignPlanState;
  } catch {
    return null;
  }
}

export function embedPlanInNotes(existingNotes: string | null | undefined, state: EmbeddedCampaignPlanState): string {
  const cleanBase = existingNotes
    ? existingNotes.replace(/<!--SA_PLAN:[\s\S]*?-->/g, "").trim()
    : "";
  const block = `${PLAN_NOTES_MARKER}${JSON.stringify(state)}${PLAN_NOTES_END}`;
  return cleanBase ? `${cleanBase}\n\n${block}` : block;
}

async function saveCampaignPlanState(
  supabase: SupabaseClient<Database>,
  campaign: SalesCampaignRecord,
  state: EmbeddedCampaignPlanState,
  actorUserId: string,
): Promise<void> {
  const updatedNotes = embedPlanInNotes(campaign.notes, state);
  await supabase
    .from("sales_campaigns")
    .update({
      notes: updatedNotes,
      objective: state.spec.objective,
      target_country: state.spec.targetGeography,
      target_industry: state.spec.targetIndustries.join(", "),
      search_keywords: state.spec.searchQueries,
      qualification_criteria: `Min score ${state.spec.minQualificationScore}/100. Target roles: ${state.spec.targetRoles.join(", ")}.`,
      status:
        state.executionStatus === "paused"
          ? "paused"
          : state.executionStatus === "completed"
            ? "completed"
            : state.executionStatus === "cancelled"
              ? "archived"
              : "active",
    })
    .eq("id", campaign.id)
    .eq("business_id", campaign.business_id);

  const caps = await detectExecutionSchemaCapabilities(supabase);
  if (caps.migration003Applied) {
    await supabase.from("sales_campaign_plans").upsert(
      {
        business_id: campaign.business_id,
        campaign_id: campaign.id,
        prompt: state.prompt,
        structured_spec: state.spec as unknown as JsonValue,
        execution_plan: { steps: state.steps } as unknown as JsonValue,
        refinements: state.refinements as unknown as JsonValue,
        scoring_weights: state.spec.scoringWeights as unknown as JsonValue,
        target_prospect_count: Math.min(200, Math.max(1, state.spec.desiredProspectCount)),
        approval_policy: "approval_required",
        execution_status: state.executionStatus,
        current_stage: state.currentStage,
        missing_details: state.missingDetails as unknown as JsonValue,
        execution_summary: state.summary,
        min_qualification_score: state.spec.minQualificationScore,
        paused_at: state.executionStatus === "paused" ? new Date().toISOString() : null,
        last_checkpoint_at: state.lastCheckpointAt,
        created_by: actorUserId,
      },
      { onConflict: "campaign_id" },
    );

    await supabase.from("sales_agent_logs").insert({
      business_id: campaign.business_id,
      campaign_id: campaign.id,
      agent_type: "planner",
      level: "info",
      message: `Checkpoint updated: stage=${state.currentStage}, status=${state.executionStatus}`,
      metadata: { summary: state.summary } as unknown as JsonValue,
    });
  }
}

export async function createCampaignFromNaturalLanguagePrompt(input: {
  supabase: SupabaseClient<Database>;
  business: SalesBusinessRecord;
  prompt: string;
  adminUserId: string;
  autoStartDiscovery?: boolean;
}): Promise<
  | {
      ok: true;
      campaign: SalesCampaignRecord;
      plan: EmbeddedCampaignPlanState;
      discoveryJobId: string | null;
      searchProviderUsed: string | null;
    }
  | { ok: false; message: string }
> {
  const { supabase, business } = input;
  const planned = await planCampaignFromPrompt({ prompt: input.prompt, business });
  const provider = getFirstConfiguredSearchProvider();
  const nowIso = new Date().toISOString();

  const state: EmbeddedCampaignPlanState = {
    prompt: input.prompt.trim(),
    spec: planned.spec,
    steps: planned.steps,
    missingDetails: planned.missingCriticalDetails,
    executionStatus: provider && input.autoStartDiscovery !== false ? "running" : "awaiting_approval",
    currentStage: provider && input.autoStartDiscovery !== false ? "discover" : "discover",
    summary: planned.summary,
    refinements: [],
    lastCheckpointAt: nowIso,
  };

  if (!provider) {
    const discoverStep = state.steps.find((s) => s.key === "discover");
    if (discoverStep) {
      discoverStep.status = "blocked";
      discoverStep.detail =
        "No live web search API key configured (add SALES_AGENT_TAVILY_API_KEY, SALES_AGENT_SERPER_API_KEY, or SALES_AGENT_BRAVE_API_KEY), or import prospects via CSV / URL batch.";
    }
    state.executionStatus = "paused";
  }

  const { data: created, error } = await supabase
    .from("sales_campaigns")
    .insert({
      business_id: business.id,
      name: planned.spec.campaignName,
      objective: planned.spec.objective,
      target_country: planned.spec.targetGeography,
      target_industry: planned.spec.targetIndustries.join(", "),
      target_business_type: planned.spec.companySizeOrMaturity,
      search_keywords: planned.spec.searchQueries,
      ideal_customer_profile: business.ideal_customer_profile || planned.spec.objective,
      qualification_criteria: `Min score ${planned.spec.minQualificationScore}/100. Target roles: ${planned.spec.targetRoles.join(", ")}.`,
      outreach_strategy: `Channels: ${planned.spec.preferredChannels.join(", ")}. Human approval required before sending.`,
      provider: provider?.kind ?? "manual",
      status: provider ? "active" : "draft",
      notes: embedPlanInNotes(null, state),
      created_by: input.adminUserId,
    })
    .select("*")
    .single();

  if (error || !created) {
    return { ok: false, message: "Unable to create campaign in the database." };
  }

  await saveCampaignPlanState(supabase, created as SalesCampaignRecord, state, input.adminUserId);

  let discoveryJobId: string | null = null;
  if (provider && input.autoStartDiscovery !== false) {
    const jobRes = await createDiscoveryJob({
      supabase,
      adminUserId: input.adminUserId,
      businessId: business.id,
      campaignId: created.id,
      provider: provider.kind,
      customQuery: planned.spec.searchQueries[0] ?? null,
      maxResults: Math.min(planned.spec.desiredProspectCount, 40),
      enableAiEnrichment: true,
    });
    if (jobRes.ok) {
      discoveryJobId = jobRes.job.id;
    }
  }

  return {
    ok: true,
    campaign: created as SalesCampaignRecord,
    plan: state,
    discoveryJobId,
    searchProviderUsed: provider?.kind ?? null,
  };
}

export async function persistCompanyResearchDossier(input: {
  supabase: SupabaseClient<Database>;
  businessId: string;
  campaignId: string;
  prospectId: string;
  actorUserId: string;
  dossier: Awaited<ReturnType<typeof runCompanyResearch>>;
}): Promise<{ ok: boolean; researchId?: string; message?: string }> {
  const { supabase, dossier } = input;
  const scope = {
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: input.prospectId,
  };

  const { data: research, error: rErr } = await supabase
    .from("sales_research")
    .insert({
      ...scope,
      verified_facts: dossier.verifiedFacts.map((f) => ({
        topic: f.topic,
        claim: f.claim,
        quote: f.quote,
        url: f.sourceUrl,
        page_type: f.pageType,
        confidence: f.confidence,
        retrieved_at: f.retrievedAt,
      })) as unknown as JsonValue,
      reasonable_hypotheses: dossier.inferences as unknown as JsonValue,
      unknown_information: dossier.unknowns as unknown as JsonValue,
      communication_challenges: dossier.communicationChallenges as unknown as JsonValue,
      automation_opportunities: dossier.automationOpportunities as unknown as JsonValue,
      pain_points: dossier.communicationChallenges as unknown as JsonValue,
      growth_signals: dossier.growthSignals as unknown as JsonValue,
      business_fit_summary: dossier.summary,
      source_urls: dossier.sourceUrls as unknown as JsonValue,
      raw_sources_metadata: {
        method: "multi_page_browser_research",
        search_status: dossier.searchStatus,
        ecommerce_stack: dossier.ecommerceInfrastructure,
        support_channels: dossier.supportChannels,
        whatsapp_status: dossier.whatsappStatus,
        whatsapp_signals: dossier.whatsappSignals,
        pricing_info: dossier.pricingInfo,
        company_linkedin_url: dossier.companyLinkedInUrl,
        failed_attempts: dossier.failedAttempts,
        researched_at: dossier.researchedAt,
      } as unknown as JsonValue,
      ai_model: dossier.aiModel,
      prompt_tokens: dossier.promptTokens,
      completion_tokens: dossier.completionTokens,
      estimated_cost_usd: dossier.estimatedCostUsd,
      created_by: input.actorUserId,
    })
    .select("id")
    .single();

  if (rErr || !research) {
    return { ok: false, message: "Research could not be persisted." };
  }

  const q = dossier.qualification;
  const dims = q.dimensions;
  await supabase.from("sales_scores").insert({
    ...scope,
    research_id: research.id,
    total_score: q.totalScore,
    priority_tier: q.priorityTier,
    industry_relevance_score: dims.product_relevance.score,
    automation_need_score: dims.whatsapp_opportunity.score,
    business_size_score: dims.ecommerce_maturity.score,
    identifiable_opportunity_score: dims.engagement_complexity.score + dims.growth_signals.score,
    decision_maker_score: dims.decision_maker_accessibility.score,
    geographic_fit_score: dims.evidence_quality.score,
    weights_snapshot: {
      weights: q.weightsSnapshot,
      components: {
        product_relevance: dims.product_relevance.score,
        whatsapp_opportunity: dims.whatsapp_opportunity.score,
        engagement_complexity: dims.engagement_complexity.score,
        ecommerce_maturity: dims.ecommerce_maturity.score,
        growth_signals: dims.growth_signals.score,
        decision_maker_accessibility: dims.decision_maker_accessibility.score,
        evidence_quality: dims.evidence_quality.score,
      },
      reasons: Object.fromEntries(
        Object.entries(dims).map(([k, v]) => [k, v.reason]),
      ),
      confidence: q.confidence,
      qualification_status: q.qualificationStatus,
      next_action: q.nextAction,
      rubric_version: "v2_7dim_100pt",
    } as unknown as JsonValue,
    reasoning: q.reasoning,
    strongest_opportunity: q.strongestOpportunity,
    potential_objections: q.potentialObjections as unknown as JsonValue,
    recommended_use_case: q.recommendedUseCase,
    ai_model: dossier.aiModel,
    prompt_tokens: dossier.promptTokens,
    completion_tokens: dossier.completionTokens,
    estimated_cost_usd: dossier.estimatedCostUsd,
    created_by: input.actorUserId,
  });

  // Upsert discovered decision-makers (avoid duplicating exact same name+designation)
  const { data: existingDms } = await supabase
    .from("sales_decision_makers")
    .select("full_name, designation")
    .match(scope);
  const existingKeys = new Set(
    (existingDms ?? []).map((d) => `${(d.full_name ?? "").toLowerCase()}|${d.designation.toLowerCase()}`),
  );
  const toInsertDms = dossier.decisionMakers.filter((dm) => {
    const k = `${(dm.fullName ?? "").toLowerCase()}|${dm.designation.toLowerCase()}`;
    return !existingKeys.has(k);
  });
  if (toInsertDms.length > 0) {
    await supabase.from("sales_decision_makers").insert(
      toInsertDms.map((dm) => ({
        ...scope,
        full_name: dm.fullName,
        designation: dm.designation,
        company: dm.company,
        public_profile_url: dm.publicProfileUrl,
        public_business_email: dm.publicBusinessEmail,
        public_business_phone: dm.publicBusinessPhone,
        source_url: dm.sourceUrl,
        verification_status: dm.verificationStatus,
        confidence: dm.confidence,
        is_primary: dm.isPrimary,
        notes: dm.notes,
        created_by: input.actorUserId,
      })),
    );
  }

  // Update prospect summary & pipeline stage
  const nextStage =
    q.qualificationStatus === "qualified" && q.totalScore >= 60 ? "qualified" : "researched";
  await supabase
    .from("sales_prospects")
    .update({
      latest_score: q.totalScore,
      priority: q.priorityTier,
      pipeline_stage: nextStage,
      products_services: dossier.productsAndServices ?? undefined,
      target_customers: dossier.targetCustomers ?? undefined,
      social_profiles: dossier.companyLinkedInUrl
        ? ({ linkedin: dossier.companyLinkedInUrl } as unknown as JsonValue)
        : undefined,
    })
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);

  await supabase.from("sales_activities").insert({
    ...scope,
    activity_type: "research_run",
    summary: `Researched ${dossier.sourceUrls.length} official page(s), verified ${dossier.verifiedFacts.length} facts, scored ${q.totalScore}/100 (${q.confidence} confidence).`,
    metadata: {
      score: q.totalScore,
      confidence: q.confidence,
      qualification_status: q.qualificationStatus,
      decision_makers_found: dossier.decisionMakers.length,
    } as unknown as JsonValue,
    created_by: input.actorUserId,
  });

  // Also mirror structured evidence & usage rows into migration 003 tables when present
  const caps = await detectExecutionSchemaCapabilities(supabase);
  if (caps.migration003Applied) {
    if (dossier.verifiedFacts.length > 0) {
      await supabase.from("sales_research_evidence").insert(
        dossier.verifiedFacts.map((f) => ({
          ...scope,
          research_id: research.id,
          evidence_kind: f.kind,
          topic: f.topic,
          claim: f.claim,
          quote: f.quote,
          source_url: f.sourceUrl,
          page_type: f.pageType,
          http_status: f.httpStatus,
          confidence: f.confidence,
          retrieved_at: f.retrievedAt,
        })),
      );
    }
    if (dossier.aiModel) {
      await supabase.from("sales_provider_usage").insert({
        business_id: input.businessId,
        campaign_id: input.campaignId,
        prospect_id: input.prospectId,
        provider: "groq",
        task_type: "company_research",
        model: dossier.aiModel,
        prompt_tokens: dossier.promptTokens,
        completion_tokens: dossier.completionTokens,
        estimated_cost_usd: dossier.estimatedCostUsd,
        ok: true,
      });
    }
  }

  return { ok: true, researchId: research.id };
}

/**
 * Advances ONE bounded, checkpointed execution step for a campaign (safe for Vercel HTTP
 * timeouts, browser refreshes, pause/resume/cancel).
 */
export async function advanceCampaignExecutionStep(input: {
  supabase: SupabaseClient<Database>;
  businessId: string;
  campaignId: string;
  actorUserId: string;
  maxProspectsInStep?: number;
}): Promise<{
  ok: boolean;
  message: string;
  status: EmbeddedCampaignPlanState["executionStatus"];
  stage: EmbeddedCampaignPlanState["currentStage"];
  workedCount: number;
  done: boolean;
}> {
  const { supabase } = input;
  const maxBatch = Math.max(1, Math.min(input.maxProspectsInStep ?? 2, 3));

  const [{ data: business }, { data: campaign }] = await Promise.all([
    supabase.from("sales_businesses").select("*").eq("id", input.businessId).maybeSingle(),
    supabase
      .from("sales_campaigns")
      .select("*")
      .eq("id", input.campaignId)
      .eq("business_id", input.businessId)
      .maybeSingle(),
  ]);

  if (!business || !campaign) {
    return {
      ok: false,
      message: "Business or campaign not found.",
      status: "failed",
      stage: "plan",
      workedCount: 0,
      done: true,
    };
  }

  const plan: EmbeddedCampaignPlanState = extractPlanFromNotes(campaign.notes) ?? {
    prompt: campaign.objective || campaign.name,
    spec: {
      campaignName: campaign.name,
      objective: campaign.objective || campaign.name,
      targetGeography: campaign.target_country ?? "India",
      targetIndustries: (campaign.target_industry ?? "D2C E-commerce").split(",").map((s) => s.trim()).filter(Boolean),
      companySizeOrMaturity: campaign.target_business_type,
      targetRoles: ["Founder", "Co-founder", "CEO", "Head of Marketing", "Head of E-commerce"],
      productOrService: business.products_services || "AI-powered WhatsApp automation",
      problemsToIdentify: ["Repetitive product/order enquiries on WhatsApp & email"],
      desiredProspectCount: 50,
      preferredChannels: ["email", "linkedin"],
      searchQueries: campaign.search_keywords ?? [],
      exclusions: [],
      minQualificationScore: 60,
      additionalInstructions: null,
      scoringWeights: {
        product_relevance: 20,
        whatsapp_opportunity: 20,
        engagement_complexity: 15,
        ecommerce_maturity: 15,
        growth_signals: 10,
        decision_maker_accessibility: 10,
        evidence_quality: 10,
      },
    },
    steps: buildExecutionPlanSteps({
      campaignName: campaign.name,
      objective: campaign.objective || campaign.name,
      targetGeography: campaign.target_country ?? "India",
      targetIndustries: ["D2C E-commerce"],
      companySizeOrMaturity: null,
      targetRoles: ["Founder", "Co-founder"],
      productOrService: business.products_services,
      problemsToIdentify: [],
      desiredProspectCount: 50,
      preferredChannels: ["email", "linkedin"],
      searchQueries: [],
      exclusions: [],
      minQualificationScore: 60,
      additionalInstructions: null,
      scoringWeights: {
        product_relevance: 20,
        whatsapp_opportunity: 20,
        engagement_complexity: 15,
        ecommerce_maturity: 15,
        growth_signals: 10,
        decision_maker_accessibility: 10,
        evidence_quality: 10,
      },
    }),
    missingDetails: [],
    executionStatus: "running",
    currentStage: "research",
    summary: `Executing ${campaign.name}.`,
    refinements: [],
    lastCheckpointAt: new Date().toISOString(),
  };

  if (plan.executionStatus === "paused" || plan.executionStatus === "cancelled") {
    return {
      ok: true,
      message: `Campaign is ${plan.executionStatus}.`,
      status: plan.executionStatus,
      stage: plan.currentStage,
      workedCount: 0,
      done: true,
    };
  }

  // Step A: Advance any queued/running discovery job first
  const { data: activeJob } = await supabase
    .from("sales_discovery_jobs")
    .select("*")
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .in("status", ["queued", "running"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (activeJob) {
    const step = await advanceDiscoveryJobStep({
      supabase,
      adminUserId: input.actorUserId,
      jobId: activeJob.id,
      businessId: input.businessId,
    });
    plan.currentStage = "discover";
    plan.executionStatus = "running";
    plan.lastCheckpointAt = new Date().toISOString();
    const discoverStep = plan.steps.find((s) => s.key === "discover");
    if (discoverStep) discoverStep.status = "running";
    await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);
    return {
      ok: step.ok,
      message: step.ok
        ? `Discovery step processed ${step.processedInStep} candidate(s).`
        : step.message,
      status: "running",
      stage: "discover",
      workedCount: step.ok ? step.processedInStep : 0,
      done: false,
    };
  }

  // Step B: Research & score unresearched prospects (non-rejected)
  const { data: unscored } = await supabase
    .from("sales_prospects")
    .select("*")
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .neq("review_status", "rejected")
    .is("latest_score", null)
    .not("website_url", "is", null)
    .order("created_at", { ascending: true })
    .limit(maxBatch);

  if (unscored && unscored.length > 0) {
    let researched = 0;
    for (const p of unscored as SalesProspectRecord[]) {
      try {
        const dossier = await runCompanyResearch({
          prospect: p,
          campaign: campaign as SalesCampaignRecord,
          targetRoles: plan.spec.targetRoles,
          scoringWeights: plan.spec.scoringWeights,
          highThreshold: Math.max(60, plan.spec.minQualificationScore),
          maxPages: 4,
        });
        await persistCompanyResearchDossier({
          supabase,
          businessId: input.businessId,
          campaignId: input.campaignId,
          prospectId: p.id,
          actorUserId: input.actorUserId,
          dossier,
        });
        researched++;
      } catch (err) {
        // Mark failed attempt cleanly so we don't infinite-loop on unreachable hosts
        const msg = err instanceof Error ? err.message.slice(0, 180) : "Website research failed.";
        await supabase
          .from("sales_prospects")
          .update({ latest_score: 0, priority: "low", pipeline_stage: "researched" })
          .eq("id", p.id)
          .eq("business_id", input.businessId);
        await supabase.from("sales_activities").insert({
          business_id: input.businessId,
          campaign_id: input.campaignId,
          prospect_id: p.id,
          activity_type: "research_run",
          summary: `Research attempt incomplete: ${msg}`,
          created_by: input.actorUserId,
        });
      }
    }

    plan.currentStage = "research";
    plan.executionStatus = "running";
    plan.lastCheckpointAt = new Date().toISOString();
    for (const k of ["plan", "discover"] as const) {
      const s = plan.steps.find((x) => x.key === k);
      if (s) s.status = "completed";
    }
    const rStep = plan.steps.find((x) => x.key === "research");
    if (rStep) rStep.status = "running";
    await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);

    return {
      ok: true,
      message: `Researched, extracted evidence, and scored ${researched} prospect(s).`,
      status: "running",
      stage: "research",
      workedCount: researched,
      done: false,
    };
  }

  // Step C: Generate personalised outreach drafts for qualified prospects without drafts
  const [{ data: qualified }, { data: existingDrafts }] = await Promise.all([
    supabase
      .from("sales_prospects")
      .select("*")
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .neq("review_status", "rejected")
      .gte("latest_score", plan.spec.minQualificationScore)
      .order("latest_score", { ascending: false })
      .limit(100),
    supabase
      .from("sales_outreach_drafts")
      .select("prospect_id")
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId),
  ]);

  const draftedSet = new Set((existingDrafts ?? []).map((d) => d.prospect_id));
  const needsDrafts = ((qualified ?? []) as SalesProspectRecord[])
    .filter((p) => !draftedSet.has(p.id))
    .slice(0, maxBatch);

  if (needsDrafts.length > 0) {
    let drafted = 0;
    for (const p of needsDrafts) {
      const [{ data: research }, { data: dm }, { data: score }] = await Promise.all([
        supabase
          .from("sales_research")
          .select("*")
          .eq("business_id", input.businessId)
          .eq("campaign_id", input.campaignId)
          .eq("prospect_id", p.id)
          .order("researched_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("sales_decision_makers")
          .select("*")
          .eq("business_id", input.businessId)
          .eq("campaign_id", input.campaignId)
          .eq("prospect_id", p.id)
          .order("is_primary", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("sales_scores")
          .select("recommended_use_case")
          .eq("business_id", input.businessId)
          .eq("campaign_id", input.campaignId)
          .eq("prospect_id", p.id)
          .order("scored_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const rawFacts = Array.isArray(research?.verified_facts) ? research.verified_facts : [];
      const facts: EvidenceItem[] = (rawFacts as unknown[])
        .filter(isSafeRecord)
        .map((f) => ({
          topic: (typeof f.topic === "string" ? f.topic : "products") as EvidenceItem["topic"],
          kind: "verified_fact" as const,
          claim: typeof f.claim === "string" ? f.claim : typeof f.quote === "string" ? f.quote : "",
          quote: typeof f.quote === "string" ? f.quote : null,
          sourceUrl: typeof f.url === "string" ? f.url : null,
          pageType: typeof f.page_type === "string" ? f.page_type : null,
          httpStatus: 200,
          confidence: "high" as const,
          retrievedAt: research?.researched_at ?? new Date().toISOString(),
        }))
        .filter((f) => Boolean(f.quote || f.claim));

      if (facts.length === 0) continue;

      const primaryContact: DiscoveredDecisionMaker | null = dm
        ? {
            fullName: dm.full_name,
            designation: dm.designation,
            company: dm.company ?? p.business_name,
            publicProfileUrl: dm.public_profile_url,
            publicBusinessEmail: dm.public_business_email,
            publicBusinessPhone: dm.public_business_phone,
            sourceUrl: dm.source_url,
            verificationStatus: dm.verification_status,
            confidence: dm.confidence,
            evidenceQuote: null,
            isPrimary: dm.is_primary,
            notes: dm.notes,
          }
        : null;

      const out = await generatePersonalizedOutreach({
        prospectName: p.business_name,
        websiteUrl: p.website_url,
        industry: p.industry,
        senderBusiness: business as SalesBusinessRecord,
        verifiedFacts: facts,
        recommendedOpportunity:
          score?.recommended_use_case ?? "AI WhatsApp support with customer memory",
        primaryContact,
        channels: plan.spec.preferredChannels,
      });

      if (out.drafts.length > 0) {
        await supabase.from("sales_outreach_drafts").insert(
          out.drafts.map((d) => ({
            business_id: input.businessId,
            campaign_id: input.campaignId,
            prospect_id: p.id,
            decision_maker_id: dm?.id ?? null,
            channel: d.channel,
            approach: d.approach,
            subject: d.subject,
            body: d.body,
            verified_detail_referenced: d.verifiedDetailReferenced,
            business_capability_referenced: d.businessCapabilityReferenced,
            status: "draft" as const,
            ai_model: out.model,
            prompt_tokens: out.promptTokens,
            completion_tokens: out.completionTokens,
            estimated_cost_usd: out.estimatedCostUsd,
            created_by: input.actorUserId,
          })),
        );
        await supabase.from("sales_activities").insert({
          business_id: input.businessId,
          campaign_id: input.campaignId,
          prospect_id: p.id,
          activity_type: "draft_generated",
          summary: `Generated ${out.drafts.length} personalised outreach draft(s) awaiting operator approval.`,
          created_by: input.actorUserId,
        });
        drafted++;
      }
    }

    plan.currentStage = "draft";
    plan.executionStatus = "running";
    plan.lastCheckpointAt = new Date().toISOString();
    for (const k of ["plan", "discover", "research", "decision_makers", "qualify"] as const) {
      const s = plan.steps.find((x) => x.key === k);
      if (s) s.status = "completed";
    }
    const dStep = plan.steps.find((x) => x.key === "draft");
    if (dStep) dStep.status = "running";
    await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);

    return {
      ok: true,
      message: `Generated personalised outreach drafts for ${drafted} qualified prospect(s).`,
      status: "running",
      stage: "draft",
      workedCount: drafted,
      done: false,
    };
  }

  // Step D: Ready for human approval gate — never silently send!
  plan.currentStage = "awaiting_approval";
  plan.executionStatus = "awaiting_approval";
  plan.lastCheckpointAt = new Date().toISOString();
  for (const k of ["plan", "discover", "research", "decision_makers", "qualify", "draft"] as const) {
    const s = plan.steps.find((x) => x.key === k);
    if (s) s.status = "completed";
  }
  const approvalStep = plan.steps.find((x) => x.key === "awaiting_approval");
  if (approvalStep) approvalStep.status = "running";
  await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);

  return {
    ok: true,
    message: "All eligible prospects are researched, scored, and drafted. Review and approve messages in Outreach before sending.",
    status: "awaiting_approval",
    stage: "awaiting_approval",
    workedCount: 0,
    done: true,
  };
}

export async function applyFollowUpInstructionToCampaign(input: {
  supabase: SupabaseClient<Database>;
  businessId: string;
  campaignId: string;
  instruction: string;
  actorUserId: string;
}): Promise<{ ok: boolean; summary: string; actionType: string }> {
  const { supabase } = input;
  const { data: campaign } = await supabase
    .from("sales_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (!campaign) return { ok: false, summary: "Campaign not found.", actionType: "error" };

  const currentPlan = extractPlanFromNotes(campaign.notes);
  const intent = await interpretFollowUpInstruction({
    instruction: input.instruction,
    currentSpec: currentPlan?.spec ?? null,
  });

  const nowIso = new Date().toISOString();
  const basePlan: EmbeddedCampaignPlanState = currentPlan ?? {
    prompt: campaign.objective || campaign.name,
    spec: {
      campaignName: campaign.name,
      objective: campaign.objective || campaign.name,
      targetGeography: campaign.target_country ?? "India",
      targetIndustries: ["D2C E-commerce"],
      companySizeOrMaturity: null,
      targetRoles: ["Founder", "Co-founder", "Head of Marketing"],
      productOrService: "AI-powered WhatsApp automation",
      problemsToIdentify: [],
      desiredProspectCount: 50,
      preferredChannels: ["email", "linkedin"],
      searchQueries: [],
      exclusions: [],
      minQualificationScore: 60,
      additionalInstructions: null,
      scoringWeights: {
        product_relevance: 20,
        whatsapp_opportunity: 20,
        engagement_complexity: 15,
        ecommerce_maturity: 15,
        growth_signals: 10,
        decision_maker_accessibility: 10,
        evidence_quality: 10,
      },
    },
    steps: [],
    missingDetails: [],
    executionStatus: "awaiting_approval",
    currentStage: "awaiting_approval",
    summary: campaign.name,
    refinements: [],
    lastCheckpointAt: nowIso,
  };

  basePlan.refinements = [
    ...basePlan.refinements.slice(-19),
    { instruction: input.instruction, summary: intent.summary, at: nowIso },
  ];
  basePlan.lastCheckpointAt = nowIso;

  if (intent.actionType === "pause") {
    basePlan.executionStatus = "paused";
    await supabase
      .from("sales_discovery_jobs")
      .update({ status: "paused", paused_at: nowIso })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .in("status", ["queued", "running"]);
  } else if (intent.actionType === "resume") {
    basePlan.executionStatus = "running";
    await supabase
      .from("sales_discovery_jobs")
      .update({ status: "queued", paused_at: null })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .eq("status", "paused");
  } else if (intent.actionType === "cancel") {
    basePlan.executionStatus = "cancelled";
    await supabase
      .from("sales_discovery_jobs")
      .update({ status: "cancelled", finished_at: nowIso })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .in("status", ["queued", "running", "paused"]);
  } else if (intent.actionType === "update_min_score" && typeof intent.minScore === "number") {
    basePlan.spec.minQualificationScore = intent.minScore;
  } else if (intent.actionType === "update_roles" && intent.targetRoles?.length) {
    basePlan.spec.targetRoles = intent.targetRoles;
  } else if (intent.actionType === "filter_prospects" && intent.exclusionRule) {
    basePlan.spec.exclusions = [...basePlan.spec.exclusions, intent.exclusionRule].slice(-10);
  } else if (intent.actionType === "rewrite_drafts" && intent.rewriteInstruction) {
    basePlan.spec.additionalInstructions = intent.rewriteInstruction;
  }

  await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, basePlan, input.actorUserId);

  return { ok: true, summary: intent.summary, actionType: intent.actionType };
}
