import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeExecutionScoringWeights } from "@/lib/config/rubric";
import {
  DEFAULT_MULTI_INDUSTRY_PORTFOLIO,
  getIndustryPlaybook,
  INDUSTRY_PLAYBOOKS,
} from "@/lib/industries/taxonomy";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { getFirstConfiguredSearchProvider } from "@/lib/discovery/providers/index";
import { createDiscoveryJob, advanceDiscoveryJobStep } from "@/lib/discovery/jobs";
import { SUPPRESSION_NOTE_PREFIX } from "@/lib/outreach/suppression";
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
      usedAi: boolean;
      discoveryError: string | null;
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
  let discoveryError: string | null = null;
  if (provider && input.autoStartDiscovery !== false) {
    const jobRes = await createDiscoveryJob({
      supabase,
      adminUserId: input.adminUserId,
      businessId: business.id,
      campaignId: created.id,
      provider: provider.kind,
      customQuery: planned.spec.searchQueries[0] ?? null,
      searchQueries: planned.spec.searchQueries,
      queryPlans: planned.spec.queryPlans,
      maxResults: Math.min(planned.spec.desiredProspectCount, 80),
      enableAiEnrichment: true,
    });
    if (jobRes.ok) {
      discoveryJobId = jobRes.job.id;
    } else {
      discoveryError = jobRes.message;
    }
  }

  return {
    ok: true,
    campaign: created as SalesCampaignRecord,
    plan: state,
    discoveryJobId,
    searchProviderUsed: provider?.kind ?? null,
    usedAi: planned.usedAi,
    discoveryError,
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
        business_model: dossier.businessModel,
        target_customers: dossier.targetCustomers,
        products_and_services: dossier.productsAndServices,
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

  const defaultMultiIndustries = DEFAULT_MULTI_INDUSTRY_PORTFOLIO.map(
    (id) => INDUSTRY_PLAYBOOKS[id].canonicalLabel,
  );
  const campaignIndustries = (campaign.target_industry ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const fallbackIndustries =
    campaignIndustries.length > 0 ? campaignIndustries : defaultMultiIndustries;

  const plan: EmbeddedCampaignPlanState = extractPlanFromNotes(campaign.notes) ?? {
    prompt: campaign.objective || campaign.name,
    spec: {
      campaignName: campaign.name,
      objective: campaign.objective || campaign.name,
      targetGeography: campaign.target_country ?? "India",
      targetLocation: campaign.target_location,
      targetIndustries: fallbackIndustries,
      companySizeOrMaturity: campaign.target_business_type,
      targetRoles: getIndustryPlaybook(fallbackIndustries[0]).defaultRoles,
      productOrService: business.products_services || "ClientWeb AI-powered customer communication automation",
      problemsToIdentify: getIndustryPlaybook(fallbackIndustries[0]).potentialChallenges,
      desiredProspectCount: 40,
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
      targetLocation: campaign.target_location,
      targetIndustries: fallbackIndustries,
      companySizeOrMaturity: null,
      targetRoles: getIndustryPlaybook(fallbackIndustries[0]).defaultRoles,
      productOrService: business.products_services,
      problemsToIdentify: [],
      desiredProspectCount: 40,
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
    plan.lastCheckpointAt = new Date().toISOString();
    const discoverStep = plan.steps.find((s) => s.key === "discover");

    if (step.ok && step.job.status === "failed") {
      plan.executionStatus = "paused";
      if (discoverStep) {
        discoverStep.status = "blocked";
        discoverStep.detail =
          step.job.error_message ?? "Live web search failed. Check provider API keys in Settings.";
      }
      await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);
      return {
        ok: false,
        message:
          step.job.error_message ?? "Discovery search failed. Verify API keys in Settings.",
        status: "paused",
        stage: "discover",
        workedCount: 0,
        done: true,
      };
    }

    plan.executionStatus = "running";
    if (discoverStep) {
      discoverStep.status = step.ok && step.job.status === "completed" ? "completed" : "running";
      discoverStep.detail = step.ok
        ? step.job.status === "completed"
          ? `Discovered ${step.job.prospects_created} prospect(s) via ${step.job.provider}.`
          : `Running discovery via ${step.job.provider} (${step.job.processed_items}/${step.job.total_items} processed).`
        : step.message;
    }
    await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);
    return {
      ok: step.ok,
      message: step.ok
        ? step.job.candidates_found > 0 && step.processedInStep === 0 && step.job.status === "running"
          ? `Found ${step.job.candidates_found} candidate website(s) via ${step.job.provider}. Extracting metadata next…`
          : `Discovery step processed ${step.processedInStep} candidate(s) (${step.job.prospects_created} saved).`
        : step.message,
      status: "running",
      stage: "discover",
      workedCount: step.ok ? step.processedInStep : 0,
      done: false,
    };
  }

  // Self-healing discovery check: if campaign has 0 prospects and no active job, NEVER falsely mark discover completed!
  const { count: totalProspectCount } = await supabase
    .from("sales_prospects")
    .select("id", { count: "exact", head: true })
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);

  if ((totalProspectCount ?? 0) === 0) {
    const provider = getFirstConfiguredSearchProvider();
    const discoverStep = plan.steps.find((s) => s.key === "discover");
    plan.currentStage = "discover";
    plan.lastCheckpointAt = new Date().toISOString();

    if (!provider) {
      plan.executionStatus = "paused";
      if (discoverStep) {
        discoverStep.status = "blocked";
        discoverStep.detail =
          "No live web search API key configured in this runtime (add SALES_AGENT_TAVILY_API_KEY, SALES_AGENT_SERPER_API_KEY, or SALES_AGENT_BRAVE_API_KEY to Vercel Production and redeploy), or import prospects via CSV / URL batch.";
      }
      await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);
      return {
        ok: false,
        message:
          "No live web search API key is available in this runtime. Check Settings → Live Provider Check, or import prospects via Discover.",
        status: "paused",
        stage: "discover",
        workedCount: 0,
        done: true,
      };
    }

    // Search provider is now available — automatically unblock & queue discovery!
    const jobRes = await createDiscoveryJob({
      supabase,
      adminUserId: input.actorUserId,
      businessId: input.businessId,
      campaignId: input.campaignId,
      provider: provider.kind,
      customQuery: plan.spec.searchQueries[0] ?? null,
      searchQueries: plan.spec.searchQueries,
      queryPlans: plan.spec.queryPlans,
      maxResults: Math.min(plan.spec.desiredProspectCount, 80),
      enableAiEnrichment: true,
    });
    if (!jobRes.ok) {
      plan.executionStatus = "paused";
      if (discoverStep) {
        discoverStep.status = "blocked";
        discoverStep.detail = jobRes.message;
      }
      await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);
      return {
        ok: false,
        message: jobRes.message,
        status: "paused",
        stage: "discover",
        workedCount: 0,
        done: true,
      };
    }

    plan.executionStatus = "running";
    if (discoverStep) {
      discoverStep.status = "running";
      discoverStep.detail = `Unblocked and queued live discovery via ${provider.kind}.`;
    }
    await supabase
      .from("sales_campaigns")
      .update({ provider: provider.kind })
      .eq("id", input.campaignId)
      .eq("business_id", input.businessId);
    await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, plan, input.actorUserId);
    return {
      ok: true,
      message: `Live search (${provider.kind}) detected. Discovery job queued — searching now…`,
      status: "running",
      stage: "discover",
      workedCount: 0,
      done: false,
    };
  }

  // Step B: Research & score unresearched prospects (non-rejected, skip exact duplicates)
  const { data: unscored } = await supabase
    .from("sales_prospects")
    .select("*")
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .neq("review_status", "rejected")
    .is("possible_duplicate_of", null)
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
    .filter(
      (p) =>
        !draftedSet.has(p.id) &&
        !p.possible_duplicate_of &&
        !p.notes?.includes(SUPPRESSION_NOTE_PREFIX),
    )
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

      const rawMeta = isSafeRecord(research?.raw_sources_metadata) ? research.raw_sources_metadata : {};
      const strArr = (v: unknown) =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      const prospectPlaybook = getIndustryPlaybook(p.industry ?? campaign.target_industry);

      const out = await generatePersonalizedOutreach({
        prospectName: p.business_name,
        websiteUrl: p.website_url,
        industry: p.industry ?? campaign.target_industry,
        senderBusiness: business as SalesBusinessRecord,
        verifiedFacts: facts,
        recommendedOpportunity:
          score?.recommended_use_case ??
          `${prospectPlaybook.canonicalLabel}: ${prospectPlaybook.salesAngle}`,
        companyContext: {
          businessSummary: research?.business_fit_summary ?? p.description,
          productsAndServices:
            typeof rawMeta.products_and_services === "string"
              ? rawMeta.products_and_services
              : p.products_services,
          targetCustomers:
            typeof rawMeta.target_customers === "string"
              ? rawMeta.target_customers
              : p.target_customers,
          businessModel:
            typeof rawMeta.business_model === "string" ? rawMeta.business_model : null,
          pricingInfo: typeof rawMeta.pricing_info === "string" ? rawMeta.pricing_info : null,
          supportChannels: strArr(rawMeta.support_channels),
          communicationChallenges: strArr(research?.communication_challenges),
          automationOpportunities: strArr(research?.automation_opportunities),
          sourceUrls: strArr(research?.source_urls),
        },
        primaryContact,
        channels: plan.spec.preferredChannels,
        rewriteInstruction: plan.spec.additionalInstructions,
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
}): Promise<{ ok: boolean; summary: string; actionType: string; queuedDiscoveryJobId?: string | null; needsExecutionStep?: boolean }> {
  const { supabase } = input;
  const [{ data: business }, { data: campaign }] = await Promise.all([
    supabase.from("sales_businesses").select("*").eq("id", input.businessId).maybeSingle(),
    supabase
      .from("sales_campaigns")
      .select("*")
      .eq("id", input.campaignId)
      .eq("business_id", input.businessId)
      .maybeSingle(),
  ]);

  if (!campaign) return { ok: false, summary: "Campaign not found.", actionType: "error" };

  const currentPlan = extractPlanFromNotes(campaign.notes);
  const intent = await interpretFollowUpInstruction({
    instruction: input.instruction,
    currentSpec: currentPlan?.spec ?? null,
  });

  const nowIso = new Date().toISOString();
  const fallbackMulti = DEFAULT_MULTI_INDUSTRY_PORTFOLIO.map(
    (id) => INDUSTRY_PLAYBOOKS[id].canonicalLabel,
  );
  const campInds = (campaign.target_industry ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const resolvedInds = campInds.length > 0 ? campInds : fallbackMulti;

  const basePlan: EmbeddedCampaignPlanState = currentPlan ?? {
    prompt: campaign.objective || campaign.name,
    spec: {
      campaignName: campaign.name,
      objective: campaign.objective || campaign.name,
      targetGeography: campaign.target_country ?? "India",
      targetLocation: campaign.target_location,
      targetIndustries: resolvedInds,
      companySizeOrMaturity: campaign.target_business_type,
      targetRoles: getIndustryPlaybook(resolvedInds[0]).defaultRoles,
      productOrService: business?.products_services || "ClientWeb AI-powered customer communication automation",
      problemsToIdentify: getIndustryPlaybook(resolvedInds[0]).potentialChallenges,
      desiredProspectCount: 40,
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
      targetLocation: campaign.target_location,
      targetIndustries: resolvedInds,
      companySizeOrMaturity: null,
      targetRoles: getIndustryPlaybook(resolvedInds[0]).defaultRoles,
      productOrService: business?.products_services || "ClientWeb AI-powered customer communication automation",
      problemsToIdentify: [],
      desiredProspectCount: 40,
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
    }),
    missingDetails: [],
    executionStatus: "awaiting_approval",
    currentStage: "awaiting_approval",
    summary: campaign.name,
    refinements: [],
    lastCheckpointAt: nowIso,
  };

  let executionSummary = intent.summary;
  let queuedDiscoveryJobId: string | null = null;
  let needsExecutionStep = false;

  if (intent.actionType === "pause") {
    basePlan.executionStatus = "paused";
    await supabase
      .from("sales_discovery_jobs")
      .update({ status: "paused", paused_at: nowIso })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .in("status", ["queued", "running"]);
  } else if (intent.actionType === "resume") {
    await supabase
      .from("sales_discovery_jobs")
      .update({ status: "queued", paused_at: null })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .eq("status", "paused");

    const discoverStep = basePlan.steps.find((s) => s.key === "discover");
    const { count: prospectCount } = await supabase
      .from("sales_prospects")
      .select("id", { count: "exact", head: true })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId);
    const { count: activeJobCount } = await supabase
      .from("sales_discovery_jobs")
      .select("id", { count: "exact", head: true })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .in("status", ["queued", "running"]);

    if ((prospectCount ?? 0) > 0 && discoverStep?.status === "blocked") {
      // Prospects already exist (e.g. CSV/URL batch import) — clear stale discovery block and proceed!
      discoverStep.status = "completed";
      discoverStep.detail = `Proceeding with ${prospectCount} existing prospect(s).`;
      basePlan.executionStatus = "running";
      basePlan.currentStage = "research";
      needsExecutionStep = true;
      executionSummary = `Unblocked campaign and resumed research for ${prospectCount} prospect(s).`;
    } else if (
      (discoverStep?.status === "blocked" || (prospectCount ?? 0) === 0) &&
      (activeJobCount ?? 0) === 0
    ) {
      const provider = getFirstConfiguredSearchProvider();
      if (provider) {
        const jobRes = await createDiscoveryJob({
          supabase,
          adminUserId: input.actorUserId,
          businessId: input.businessId,
          campaignId: input.campaignId,
          provider: provider.kind,
          customQuery: basePlan.spec.searchQueries[0] ?? null,
          searchQueries: basePlan.spec.searchQueries,
          queryPlans: basePlan.spec.queryPlans,
          maxResults: Math.min(basePlan.spec.desiredProspectCount, 80),
          enableAiEnrichment: true,
        });
        if (jobRes.ok) {
          queuedDiscoveryJobId = jobRes.job.id;
          needsExecutionStep = true;
          basePlan.executionStatus = "running";
          basePlan.currentStage = "discover";
          if (discoverStep) {
            discoverStep.status = "running";
            discoverStep.detail = `Unblocked and queued live discovery via ${provider.kind}.`;
          }
          await supabase
            .from("sales_campaigns")
            .update({ provider: provider.kind })
            .eq("id", input.campaignId)
            .eq("business_id", input.businessId);
          executionSummary = `Unblocked Prospect Discovery and queued live search via ${provider.kind}.`;
        } else {
          basePlan.executionStatus = "paused";
          if (discoverStep) discoverStep.detail = jobRes.message;
          executionSummary = jobRes.message;
        }
      } else {
        basePlan.executionStatus = "paused";
        if (discoverStep) {
          discoverStep.status = "blocked";
          discoverStep.detail =
            "No live web search API key configured in this runtime (verify SALES_AGENT_TAVILY_API_KEY in Vercel Production and redeploy), or import prospects via CSV / URL batch.";
        }
        executionSummary =
          "Cannot unblock Prospect Discovery yet: no live web search API key is available in this runtime. Run Settings → Live Provider Check to diagnose.";
      }
    } else {
      basePlan.executionStatus = "running";
      needsExecutionStep = true;
    }
  } else if (intent.actionType === "cancel") {
    basePlan.executionStatus = "cancelled";
    await supabase
      .from("sales_discovery_jobs")
      .update({ status: "cancelled", finished_at: nowIso })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .in("status", ["queued", "running", "paused"]);
  } else if (intent.actionType === "discover_more") {
    const provider = getFirstConfiguredSearchProvider();
    if (!provider) {
      executionSummary =
        "Cannot discover more companies yet: no live web search API key is available in this runtime.";
    } else {
      const targetIndustries =
        intent.newIndustries && intent.newIndustries.length > 0
          ? Array.from(new Set([...basePlan.spec.targetIndustries, ...intent.newIndustries]))
          : basePlan.spec.targetIndustries;
      basePlan.spec.targetIndustries = targetIndustries;
      const focusIndustries =
        intent.newIndustries && intent.newIndustries.length > 0
          ? intent.newIndustries
          : targetIndustries.slice(0, 2);
      const count = Math.max(5, Math.min(intent.requestedCount ?? 15, 60));
      const geoQuery = basePlan.spec.targetLocation
        ? `${basePlan.spec.targetLocation} ${basePlan.spec.targetGeography}`
        : basePlan.spec.targetGeography;
      const newQueryPlans = focusIndustries.flatMap((ind) => {
        const pb = getIndustryPlaybook(ind);
        return pb.defaultSearchQueries(geoQuery).map((query) => ({
          query,
          industry: pb.canonicalLabel,
          maxResults: Math.min(20, Math.max(5, Math.ceil(count / Math.max(1, focusIndustries.length)))),
        }));
      }).slice(0, 6);
      const newQueries = newQueryPlans.map((qp) => qp.query);
      const focusTerm = focusIndustries.join(", ");
      basePlan.spec.searchQueries = Array.from(new Set([...newQueries, ...basePlan.spec.searchQueries])).slice(0, 6);
      basePlan.spec.queryPlans = newQueryPlans;
      const jobRes = await createDiscoveryJob({
        supabase,
        adminUserId: input.actorUserId,
        businessId: input.businessId,
        campaignId: input.campaignId,
        provider: provider.kind,
        customQuery: newQueries[0],
        searchQueries: newQueries,
        queryPlans: newQueryPlans,
        maxResults: count,
        enableAiEnrichment: true,
      });
      if (jobRes.ok) {
        queuedDiscoveryJobId = jobRes.job.id;
        needsExecutionStep = true;
        basePlan.executionStatus = "running";
        basePlan.currentStage = "discover";
        const dStep = basePlan.steps.find((s) => s.key === "discover");
        if (dStep) {
          dStep.status = "running";
          dStep.detail = `Queued discovery for ${count} more ${focusTerm} businesses via ${provider.kind}.`;
        }
        executionSummary = `Queued discovery for up to ${count} more ${focusTerm} businesses via ${provider.kind}.`;
      } else {
        executionSummary = jobRes.message;
      }
    }
  } else if (intent.actionType === "update_min_score" && typeof intent.minScore === "number") {
    basePlan.spec.minQualificationScore = intent.minScore;
    basePlan.executionStatus = "running";
    needsExecutionStep = true;
    const { count: eligibleCount } = await supabase
      .from("sales_prospects")
      .select("id", { count: "exact", head: true })
      .eq("business_id", input.businessId)
      .eq("campaign_id", input.campaignId)
      .neq("review_status", "rejected")
      .gte("latest_score", intent.minScore);
    executionSummary = `Updated outreach threshold to ${intent.minScore}/100 (${eligibleCount ?? 0} active prospect(s) currently qualify). Click Run Next Steps to prepare any missing drafts.`;
  } else if (intent.actionType === "update_roles" && intent.targetRoles?.length) {
    basePlan.spec.targetRoles = intent.targetRoles;
    executionSummary = `Updated target decision-maker roles to: ${intent.targetRoles.join(", ")}. Applied to upcoming lookups.`;
  } else if (intent.actionType === "filter_prospects") {
    if (intent.exclusionRule) {
      basePlan.spec.exclusions = [...basePlan.spec.exclusions, intent.exclusionRule].slice(-10);
    }
    if (intent.excludeAlreadyContacted || /already\s+contacted/i.test(input.instruction)) {
      const contactedStages: SalesProspectRecord["pipeline_stage"][] = [
        "contacted",
        "responded",
        "demo_scheduled",
        "demo_completed",
        "proposal_sent",
        "negotiation",
        "won",
      ];
      const { data: contactedProspects } = await supabase
        .from("sales_prospects")
        .select("id")
        .eq("business_id", input.businessId)
        .eq("campaign_id", input.campaignId)
        .in("pipeline_stage", contactedStages);
      const ids = (contactedProspects ?? []).map((p) => p.id);
      if (ids.length > 0) {
        await supabase
          .from("sales_outreach_drafts")
          .update({ status: "rejected" })
          .eq("business_id", input.businessId)
          .eq("campaign_id", input.campaignId)
          .in("prospect_id", ids)
          .in("status", ["draft", "edited"]);
      }
      executionSummary = `Excluded already-contacted companies (${ids.length} contacted prospect(s) skipped from pending unapproved drafts).`;
    } else if (/employee/i.test(input.instruction)) {
      executionSummary = `Saved exclusion rule ("${intent.exclusionRule ?? input.instruction}"). Note: headcount is not always publicly disclosed, so no prospect was removed without verified employee data.`;
    } else {
      executionSummary = `Saved exclusion rule: "${intent.exclusionRule ?? input.instruction}".`;
    }
  } else if (intent.actionType === "reprioritize") {
    if (intent.priorityRule) {
      basePlan.spec.additionalInstructions = intent.priorityRule;
    }
    if (intent.prioritizeVerifiedEmail || /verified\s+(?:business\s+)?email/i.test(input.instruction)) {
      basePlan.spec.scoringWeights = normalizeExecutionScoringWeights({
        ...basePlan.spec.scoringWeights,
        decision_maker_accessibility: 20,
        product_relevance: Math.max(10, basePlan.spec.scoringWeights.product_relevance - 5),
        engagement_complexity: Math.max(5, basePlan.spec.scoringWeights.engagement_complexity - 5),
      });
      const { count: verifiedEmailCount } = await supabase
        .from("sales_decision_makers")
        .select("id", { count: "exact", head: true })
        .eq("business_id", input.businessId)
        .eq("campaign_id", input.campaignId)
        .eq("verification_status", "verified")
        .not("public_business_email", "is", null);
      executionSummary = `Prioritised companies with verified business emails (boosted decision-maker accessibility weight to ${basePlan.spec.scoringWeights.decision_maker_accessibility}/100). ${verifiedEmailCount ?? 0} verified public email contact(s) currently identified in this campaign.`;
    }
  } else if (intent.actionType === "rewrite_drafts" && intent.rewriteInstruction) {
    basePlan.spec.additionalInstructions = intent.rewriteInstruction;
    if (business) {
      // Rewrite unapproved drafts ONLY (never touch approved, copied/sent, or rejected drafts)
      const { data: pendingDrafts } = await supabase
        .from("sales_outreach_drafts")
        .select("id, prospect_id")
        .eq("business_id", input.businessId)
        .eq("campaign_id", input.campaignId)
        .in("status", ["draft", "edited"]);

      const uniqueProspectIds = Array.from(new Set((pendingDrafts ?? []).map((d) => d.prospect_id)));
      const batchIds = uniqueProspectIds.slice(0, 6);
      let rewrittenProspects = 0;

      for (const pid of batchIds) {
        const [{ data: prospect }, { data: research }, { data: dm }, { data: score }] = await Promise.all([
          supabase.from("sales_prospects").select("*").eq("id", pid).eq("business_id", input.businessId).maybeSingle(),
          supabase.from("sales_research").select("*").eq("business_id", input.businessId).eq("campaign_id", input.campaignId).eq("prospect_id", pid).order("researched_at", { ascending: false }).limit(1).maybeSingle(),
          supabase.from("sales_decision_makers").select("*").eq("business_id", input.businessId).eq("campaign_id", input.campaignId).eq("prospect_id", pid).order("is_primary", { ascending: false }).limit(1).maybeSingle(),
          supabase.from("sales_scores").select("recommended_use_case").eq("business_id", input.businessId).eq("campaign_id", input.campaignId).eq("prospect_id", pid).order("scored_at", { ascending: false }).limit(1).maybeSingle(),
        ]);
        if (!prospect || !research) continue;
        const rawFacts = Array.isArray(research.verified_facts) ? research.verified_facts : [];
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
            retrievedAt: research.researched_at,
          }))
          .filter((f) => Boolean(f.quote || f.claim));
        if (facts.length === 0) continue;

        const primaryContact: DiscoveredDecisionMaker | null = dm
          ? {
              fullName: dm.full_name,
              designation: dm.designation,
              company: dm.company ?? prospect.business_name,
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

        const rawMeta = isSafeRecord(research.raw_sources_metadata) ? research.raw_sources_metadata : {};
        const strArr = (v: unknown) =>
          Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
        const pb = getIndustryPlaybook(prospect.industry ?? campaign.target_industry);

        const out = await generatePersonalizedOutreach({
          prospectName: prospect.business_name,
          websiteUrl: prospect.website_url,
          industry: prospect.industry ?? campaign.target_industry,
          senderBusiness: business as SalesBusinessRecord,
          verifiedFacts: facts,
          recommendedOpportunity:
            score?.recommended_use_case ?? `${pb.canonicalLabel}: ${pb.salesAngle}`,
          companyContext: {
            businessSummary: research.business_fit_summary ?? prospect.description,
            productsAndServices:
              typeof rawMeta.products_and_services === "string"
                ? rawMeta.products_and_services
                : prospect.products_services,
            targetCustomers:
              typeof rawMeta.target_customers === "string"
                ? rawMeta.target_customers
                : prospect.target_customers,
            businessModel:
              typeof rawMeta.business_model === "string" ? rawMeta.business_model : null,
            pricingInfo: typeof rawMeta.pricing_info === "string" ? rawMeta.pricing_info : null,
            supportChannels: strArr(rawMeta.support_channels),
            communicationChallenges: strArr(research.communication_challenges),
            automationOpportunities: strArr(research.automation_opportunities),
            sourceUrls: strArr(research.source_urls),
          },
          primaryContact,
          channels: basePlan.spec.preferredChannels,
          rewriteInstruction: intent.rewriteInstruction,
        });

        if (out.drafts.length > 0) {
          await supabase
            .from("sales_outreach_drafts")
            .delete()
            .eq("business_id", input.businessId)
            .eq("campaign_id", input.campaignId)
            .eq("prospect_id", pid)
            .in("status", ["draft", "edited"]);

          await supabase.from("sales_outreach_drafts").insert(
            out.drafts.map((d) => ({
              business_id: input.businessId,
              campaign_id: input.campaignId,
              prospect_id: pid,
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
          rewrittenProspects++;
        }
      }

      const remaining = Math.max(0, uniqueProspectIds.length - batchIds.length);
      executionSummary =
        rewrittenProspects > 0
          ? `Rewrote unapproved drafts for ${rewrittenProspects} prospect(s) using "${intent.rewriteInstruction}".${remaining > 0 ? ` ${remaining} more prospect(s) remain — run the instruction again to rewrite the next batch.` : ""} Approved and sent messages were untouched.`
          : `Saved style instruction ("${intent.rewriteInstruction}") for upcoming drafts. No unapproved drafts with stored research evidence were found to rewrite.`;
    }
  }

  basePlan.refinements = [
    ...basePlan.refinements.slice(-19),
    { instruction: input.instruction, summary: executionSummary, at: nowIso },
  ];
  basePlan.lastCheckpointAt = nowIso;

  await saveCampaignPlanState(supabase, campaign as SalesCampaignRecord, basePlan, input.actorUserId);

  return {
    ok: true,
    summary: executionSummary,
    actionType: intent.actionType,
    queuedDiscoveryJobId,
    needsExecutionStep,
  };
}
