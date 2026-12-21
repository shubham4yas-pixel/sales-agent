"use server";

import { revalidatePath } from "next/cache";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { runCompanyResearch } from "@/lib/agents/company-research";
import { extractPlanFromNotes, persistCompanyResearchDossier } from "@/lib/agents/orchestrator";
import { generatePersonalizedOutreach } from "@/lib/agents/outreach";
import { isSafeRecord, type DiscoveredDecisionMaker, type EvidenceItem } from "@/lib/agents/types";
import { DEFAULT_PRIORITY_THRESHOLDS } from "@/lib/config/rubric";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  SalesBusinessRecord,
  SalesCampaignRecord,
  SalesProspectRecord,
} from "@/types/database";

type Scope = { businessId: string; campaignId: string; prospectId: string };
type Result = { ok: boolean; message: string; qualified?: boolean; score?: number };

async function loadProspectScope(input: Scope, requireApproved = false) {
  if (![input.businessId, input.campaignId, input.prospectId].every((id) => UUID_REGEX.test(id))) {
    return { ok: false as const, message: "Invalid prospect selection." };
  }
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) return { ok: false as const, message: access.message };
  const supabase = await createServerSupabaseClient();

  let prospectQuery = supabase
    .from("sales_prospects")
    .select("*")
    .eq("id", input.prospectId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId);
  if (requireApproved) {
    prospectQuery = prospectQuery.eq("review_status", "approved");
  }

  const [prospectResult, campaignResult, businessResult, settingsResult] = await Promise.all([
    prospectQuery.maybeSingle(),
    supabase
      .from("sales_campaigns")
      .select("*")
      .eq("id", input.campaignId)
      .eq("business_id", input.businessId)
      .maybeSingle(),
    supabase.from("sales_businesses").select("*").eq("id", input.businessId).maybeSingle(),
    supabase.from("sales_settings").select("priority_thresholds").eq("scope_key", "global").maybeSingle(),
  ]);

  if (
    prospectResult.error ||
    campaignResult.error ||
    businessResult.error ||
    !prospectResult.data ||
    !campaignResult.data ||
    !businessResult.data
  ) {
    return { ok: false as const, message: "Prospect in this business/campaign was not found." };
  }

  const configured = settingsResult.data?.priority_thresholds;
  const thresholds =
    configured &&
    Number.isFinite(configured.high) &&
    Number.isFinite(configured.medium) &&
    configured.medium >= 0 &&
    configured.high <= 100 &&
    configured.high >= configured.medium
      ? configured
      : DEFAULT_PRIORITY_THRESHOLDS;

  return {
    ok: true as const,
    supabase,
    userId: access.user.id,
    prospect: prospectResult.data as SalesProspectRecord,
    campaign: campaignResult.data as SalesCampaignRecord,
    business: businessResult.data as SalesBusinessRecord,
    thresholds,
  };
}

export async function researchProspectAction(input: Scope): Promise<Result> {
  const loaded = await loadProspectScope(input, false);
  if (!loaded.ok) return loaded;
  const { supabase, userId, prospect, campaign, thresholds } = loaded;
  const plan = extractPlanFromNotes(campaign.notes);

  try {
    const dossier = await runCompanyResearch({
      prospect,
      campaign,
      targetRoles: plan?.spec.targetRoles,
      scoringWeights: plan?.spec.scoringWeights,
      highThreshold: thresholds.high,
      mediumThreshold: thresholds.medium,
      maxPages: 5,
    });

    const saved = await persistCompanyResearchDossier({
      supabase,
      businessId: input.businessId,
      campaignId: input.campaignId,
      prospectId: input.prospectId,
      actorUserId: userId,
      dossier,
    });

    if (!saved.ok) {
      return { ok: false, message: saved.message ?? "Research could not be saved." };
    }

    revalidatePath("/dashboard");
    revalidatePath("/prospects");
    revalidatePath(`/prospects/${input.prospectId}`);
    return {
      ok: true,
      message: `Researched ${dossier.sourceUrls.length} page(s), verified ${dossier.verifiedFacts.length} facts, scored ${dossier.qualification.totalScore}/100 (${dossier.qualification.confidence} confidence).`,
      qualified: dossier.qualification.totalScore >= (plan?.spec.minQualificationScore ?? 60),
      score: dossier.qualification.totalScore,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      ok: false,
      message: /^(The public website|This prospect|Groq |AI )/.test(message)
        ? message
        : "Research could not be completed. Try again later.",
    };
  }
}

export async function prepareDraftsAction(
  input: Scope & { rewriteInstruction?: string | null; replaceUnapproved?: boolean },
): Promise<Result> {
  const loaded = await loadProspectScope(input, false);
  if (!loaded.ok) return loaded;
  const { supabase, userId, prospect, business, campaign } = loaded;
  const scope = {
    business_id: input.businessId,
    campaign_id: input.campaignId,
    prospect_id: input.prospectId,
  };

  const [scoreResult, existingResult, researchResult, dmResult] = await Promise.all([
    supabase
      .from("sales_scores")
      .select("*")
      .match(scope)
      .order("scored_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("sales_outreach_drafts").select("id, status").match(scope),
    supabase
      .from("sales_research")
      .select("*")
      .match(scope)
      .order("researched_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("sales_decision_makers")
      .select("*")
      .match(scope)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (scoreResult.error || existingResult.error || researchResult.error) {
    return { ok: false, message: "Unable to load research or existing drafts." };
  }

  if (!input.replaceUnapproved && existingResult.data?.length) {
    return { ok: false, message: "Drafts already exist for this prospect." };
  }

  const rawFacts = Array.isArray(researchResult.data?.verified_facts)
    ? researchResult.data.verified_facts
    : [];
  const facts: EvidenceItem[] = (rawFacts as unknown[])
    .filter(isSafeRecord)
    .map((v) => ({
      topic: (typeof v.topic === "string" ? v.topic : "products") as EvidenceItem["topic"],
      kind: "verified_fact" as const,
      claim: typeof v.claim === "string" ? v.claim : typeof v.quote === "string" ? v.quote : "",
      quote: typeof v.quote === "string" ? v.quote : null,
      sourceUrl: typeof v.url === "string" ? v.url : null,
      pageType: typeof v.page_type === "string" ? v.page_type : null,
      httpStatus: 200,
      confidence: "high" as const,
      retrievedAt: researchResult.data?.researched_at ?? new Date().toISOString(),
    }))
    .filter((f) => Boolean(f.quote || f.claim));

  if (facts.length === 0) {
    return { ok: false, message: "Run website research first so drafts are grounded in verified evidence." };
  }

  const dm = dmResult.data;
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

  const plan = extractPlanFromNotes(campaign.notes);
  const rawMeta = isSafeRecord(researchResult.data?.raw_sources_metadata)
    ? researchResult.data.raw_sources_metadata
    : {};
  const strArr = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

  const generated = await generatePersonalizedOutreach({
    prospectName: prospect.business_name,
    websiteUrl: prospect.website_url,
    industry: prospect.industry ?? campaign.target_industry,
    senderBusiness: business,
    verifiedFacts: facts,
    recommendedOpportunity:
      scoreResult.data?.recommended_use_case ??
      "AI-powered customer communication with business-specific knowledge and customer memory",
    companyContext: {
      businessSummary: researchResult.data?.business_fit_summary ?? prospect.description,
      productsAndServices:
        typeof rawMeta.products_and_services === "string"
          ? rawMeta.products_and_services
          : prospect.products_services,
      targetCustomers:
        typeof rawMeta.target_customers === "string"
          ? rawMeta.target_customers
          : prospect.target_customers,
      businessModel: typeof rawMeta.business_model === "string" ? rawMeta.business_model : null,
      pricingInfo: typeof rawMeta.pricing_info === "string" ? rawMeta.pricing_info : null,
      supportChannels: strArr(rawMeta.support_channels),
      communicationChallenges: strArr(researchResult.data?.communication_challenges),
      automationOpportunities: strArr(researchResult.data?.automation_opportunities),
      sourceUrls: strArr(researchResult.data?.source_urls),
    },
    primaryContact,
    channels: plan?.spec.preferredChannels,
    rewriteInstruction: input.rewriteInstruction ?? plan?.spec.additionalInstructions ?? null,
  });

  if (generated.drafts.length === 0) {
    return { ok: false, message: "Could not generate outreach drafts from available evidence." };
  }

  if (input.replaceUnapproved) {
    await supabase
      .from("sales_outreach_drafts")
      .delete()
      .match(scope)
      .in("status", ["draft", "edited"]);
  }

  const { error: insertError } = await supabase.from("sales_outreach_drafts").insert(
    generated.drafts.map((d) => ({
      ...scope,
      decision_maker_id: dm?.id ?? null,
      channel: d.channel,
      approach: d.approach,
      subject: d.subject,
      body: d.body,
      verified_detail_referenced: d.verifiedDetailReferenced,
      business_capability_referenced: d.businessCapabilityReferenced,
      status: "draft" as const,
      ai_model: generated.model,
      prompt_tokens: generated.promptTokens,
      completion_tokens: generated.completionTokens,
      estimated_cost_usd: generated.estimatedCostUsd,
      created_by: userId,
    })),
  );

  if (insertError) {
    return { ok: false, message: "Drafts could not be saved." };
  }

  revalidatePath("/dashboard");
  revalidatePath("/outreach");
  revalidatePath(`/prospects/${input.prospectId}`);
  return {
    ok: true,
    message: `${generated.drafts.length} personalised draft(s) saved for operator approval.`,
  };
}

export async function approveDraftAction(
  input: Scope & { draftId: string; body: string; subject: string },
): Promise<Result> {
  const loaded = await loadProspectScope(input, false);
  if (!loaded.ok) return loaded;
  if (
    !UUID_REGEX.test(input.draftId) ||
    !input.body.trim() ||
    input.body.length > 6000 ||
    input.subject.length > 200
  ) {
    return { ok: false, message: "Provide a valid draft and a message under 6,000 characters." };
  }
  const { error } = await loaded.supabase
    .from("sales_outreach_drafts")
    .update({
      body: input.body.trim(),
      subject: input.subject.trim() || null,
      status: "approved",
      approved_at: new Date().toISOString(),
    })
    .eq("id", input.draftId)
    .eq("business_id", input.businessId)
    .eq("campaign_id", input.campaignId)
    .eq("prospect_id", input.prospectId);

  if (error) return { ok: false, message: "The draft could not be approved." };

  revalidatePath("/dashboard");
  revalidatePath("/outreach");
  revalidatePath(`/prospects/${input.prospectId}`);
  return { ok: true, message: "Draft approved. Ready to execute or copy." };
}
