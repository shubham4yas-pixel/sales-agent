import { callStructuredAI } from "@/lib/ai/provider";
import {
  DEFAULT_EXECUTION_SCORING_WEIGHTS,
  normalizeExecutionScoringWeights,
} from "@/lib/config/rubric";
import type { SalesBusinessRecord, SalesOutreachChannel } from "@/types/database";
import {
  compactText,
  isSafeRecord,
  type CampaignSpec,
  type ExecutionPlanStep,
  type FollowUpInstructionIntent,
  type PlannedCampaignResult,
} from "./types";

const ALLOWED_CHANNELS = new Set<SalesOutreachChannel>([
  "email",
  "linkedin",
  "whatsapp",
  "instagram",
  "other",
]);

function defaultRoles(): string[] {
  return [
    "Founder",
    "Co-founder",
    "CEO",
    "Head of Marketing",
    "Head of E-commerce",
    "CRM Manager",
    "Retention Marketing Manager",
    "Customer Experience Head",
  ];
}

function buildDeterministicSpec(
  prompt: string,
  business?: Pick<SalesBusinessRecord, "name" | "products_services" | "supported_countries" | "target_industries"> | null,
): CampaignSpec {
  const cleanPrompt = compactText(prompt, 2000);
  const countMatch = cleanPrompt.match(/\b(\d{1,3})\s+(?:[a-z0-9&,\-\s]{0,45}\s+)?(?:brands?|companies|businesses|prospects|leads|startups)\b/i);
  const desiredProspectCount = countMatch
    ? Math.max(5, Math.min(100, Number.parseInt(countMatch[1], 10)))
    : 30;

  const industries: string[] = [];
  const industryPatterns: Array<[RegExp, string]> = [
    [/skincare/i, "Skincare"],
    [/beauty|cosmetics/i, "Beauty"],
    [/fashion|apparel|clothing|sportswear/i, "Fashion & Apparel"],
    [/personal\s*care|grooming|haircare/i, "Personal Care"],
    [/food|beverage|coffee|snack/i, "Food & Beverages"],
    [/nutrition|wellness|supplement/i, "Nutrition & Wellness"],
    [/lifestyle|home\s*decor|jewellery|luggage/i, "Lifestyle"],
    [/d2c|direct[- ]to[- ]consumer/i, "D2C E-commerce"],
    [/shopify/i, "Shopify Online Stores"],
    [/retail|local\s+business(?:es)?|local\s+stores?/i, "Local Retail & Online Businesses"],
    [/education|coaching/i, "Education & Coaching"],
    [/saas|software/i, "SaaS"],
  ];
  for (const [pattern, label] of industryPatterns) {
    if (pattern.test(cleanPrompt) && !industries.includes(label)) {
      industries.push(label);
    }
  }
  if (industries.length === 0 && business?.target_industries?.length) {
    industries.push(...business.target_industries.slice(0, 4));
  }
  if (industries.length === 0) {
    industries.push("D2C E-commerce");
  }

  const geography = /\bindia(?:n)?\b/i.test(cleanPrompt)
    ? "India"
    : /\busa|united states\b/i.test(cleanPrompt)
      ? "USA"
      : /\buk|united kingdom\b/i.test(cleanPrompt)
        ? "UK"
        : /\beurope\b/i.test(cleanPrompt)
          ? "Europe"
          : business?.supported_countries?.[0] ?? "India";

  const channels: SalesOutreachChannel[] = [];
  if (/email/i.test(cleanPrompt)) channels.push("email");
  if (/linkedin/i.test(cleanPrompt)) channels.push("linkedin");
  if (/whatsapp/i.test(cleanPrompt) && /reach|send|message/i.test(cleanPrompt) && !/whatsapp\s+(?:automation|support|assistant)/i.test(cleanPrompt)) {
    channels.push("whatsapp");
  }
  if (channels.length === 0) {
    channels.push("email", "linkedin");
  }

  const roleMatches: string[] = [];
  if (/founder/i.test(cleanPrompt)) roleMatches.push("Founder", "Co-founder");
  if (/ceo/i.test(cleanPrompt)) roleMatches.push("CEO");
  if (/marketing/i.test(cleanPrompt)) roleMatches.push("Head of Marketing", "Retention Marketing Manager");
  if (/e-?commerce/i.test(cleanPrompt)) roleMatches.push("Head of E-commerce");
  if (/crm/i.test(cleanPrompt)) roleMatches.push("CRM Manager");
  if (/customer\s+(?:experience|support)/i.test(cleanPrompt)) roleMatches.push("Customer Experience Head");

  const minScoreMatch = cleanPrompt.match(/scor(?:e|ing)\s+(?:above|over|>=?)\s*(\d{1,3})/i);
  const minQualificationScore = minScoreMatch
    ? Math.max(0, Math.min(100, Number.parseInt(minScoreMatch[1], 10)))
    : 60;

  const exclusions: string[] = [];
  if (/not\s+(?:look\s+for\s+)?(?:very\s+)?(?:highly\s+)?established|avoid\s+(?:large|big|enterprise)/i.test(cleanPrompt)) {
    exclusions.push("Exclude very large or highly established enterprise brands");
  }
  if (/already\s+contacted/i.test(cleanPrompt)) {
    exclusions.push("Exclude companies already contacted");
  }

  const companySizeOrMaturity = /not\s+(?:look\s+for\s+)?(?:very\s+)?(?:highly\s+)?established|early[- ]stage|small|local\s+business/i.test(cleanPrompt)
    ? "Small / growing / emerging local businesses"
    : /enterprise/i.test(cleanPrompt)
      ? "Enterprise"
      : /smb/i.test(cleanPrompt)
        ? "SMB / growing"
        : null;

  const shortIndustry = industries.slice(0, 2).join(" & ");
  const campaignName = compactText(`${geography} ${shortIndustry} Outreach`, 80);

  const hasShopify = /shopify/i.test(cleanPrompt);
  const searchQueries = [
    `${geography} ${industries.slice(0, 2).join(" ")} ${hasShopify ? "myshopify OR shopify store" : "brands"} official website contact`,
    `${geography} ${industries.slice(0, 2).join(" ")} online store WhatsApp customer support`,
    `${geography} emerging ${industries[0] ?? "D2C"} businesses shop about us contact`,
  ];

  const scoringWeights = { ...DEFAULT_EXECUTION_SCORING_WEIGHTS };
  if (/verified\s+(?:business\s+)?email/i.test(cleanPrompt)) {
    scoringWeights.decision_maker_accessibility = 20;
    scoringWeights.product_relevance = 15;
    scoringWeights.engagement_complexity = 10;
  }

  return {
    campaignName,
    objective: compactText(cleanPrompt, 400),
    targetGeography: geography,
    targetIndustries: industries,
    companySizeOrMaturity,
    targetRoles: roleMatches.length > 0 ? Array.from(new Set(roleMatches)) : defaultRoles(),
    productOrService:
      business?.products_services ||
      "AI-powered WhatsApp automation for customer conversations and support",
    problemsToIdentify: [
      "Manual handling of repetitive product, order, and return enquiries",
      "Slow response times across website/WhatsApp/email customer support",
      "Lack of customer-specific conversation context across repeat enquiries",
    ],
    desiredProspectCount,
    preferredChannels: channels,
    searchQueries,
    exclusions,
    minQualificationScore,
    additionalInstructions: /verified\s+(?:business\s+)?email/i.test(cleanPrompt)
      ? "Prioritise companies with verified public business email addresses."
      : null,
    scoringWeights: normalizeExecutionScoringWeights(scoringWeights),
  };
}

export function buildExecutionPlanSteps(spec: CampaignSpec): ExecutionPlanStep[] {
  return [
    {
      key: "plan",
      label: "Campaign Plan",
      agent: "Campaign Planner Agent",
      status: "completed",
      detail: `Target ${spec.desiredProspectCount} ${spec.targetIndustries.join(", ")} businesses in ${spec.targetGeography}.`,
    },
    {
      key: "discover",
      label: "Prospect Discovery",
      agent: "Prospect Discovery Agent",
      status: "pending",
      detail: `Run deduplicated search strategies across permitted public sources.`,
    },
    {
      key: "research",
      label: "Website & Evidence Research",
      agent: "Browser & Company Research Agents",
      status: "pending",
      detail: "Inspect official websites (home, contact, FAQ, policies, about) and record verbatim source URLs.",
    },
    {
      key: "decision_makers",
      label: "Decision-Maker Lookup",
      agent: "Decision-Maker Research Agent",
      status: "pending",
      detail: `Locate public professional details for ${spec.targetRoles.slice(0, 4).join(", ")}.`,
    },
    {
      key: "qualify",
      label: "Qualification & Scoring",
      agent: "Lead Qualification Agent",
      status: "pending",
      detail: `Score prospects out of 100 with transparent evidence citations (min threshold ${spec.minQualificationScore}).`,
    },
    {
      key: "draft",
      label: "Personalised Pitches",
      agent: "Personalised Outreach Agent",
      status: "pending",
      detail: `Generate individualized ${spec.preferredChannels.join(" & ")} drafts grounded in verified evidence.`,
    },
    {
      key: "awaiting_approval",
      label: "Human Approval Gate",
      agent: "Operator Review",
      status: "pending",
      detail: "Review, edit, or approve generated messages. Nothing is sent silently.",
    },
    {
      key: "execute",
      label: "Authorised Outreach Execution",
      agent: "Outreach Execution Engine",
      status: "pending",
      detail: "Dispatch approved emails via configured provider; prepare compliant manual workflow for LinkedIn.",
    },
  ];
}

function validateCampaignSpec(
  raw: unknown,
  fallback: CampaignSpec,
): { ok: true; value: { spec: CampaignSpec; missing: string[]; summary: string } } | { ok: false; error: string } {
  if (!isSafeRecord(raw)) return { ok: false, error: "Expected JSON object." };
  const rawSpec = isSafeRecord(raw.spec) ? raw.spec : raw;

  const strArray = (value: unknown, fb: string[], max = 10): string[] => {
    if (!Array.isArray(value)) return fb;
    const cleaned = value
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => compactText(item, 140))
      .slice(0, max);
    return cleaned.length > 0 ? cleaned : fb;
  };

  const count = Number(rawSpec.desired_prospect_count);
  const desiredProspectCount =
    Number.isFinite(count) && count >= 1 && count <= 200
      ? Math.round(count)
      : fallback.desiredProspectCount;

  const minScoreRaw = Number(rawSpec.min_qualification_score);
  const minQualificationScore =
    Number.isFinite(minScoreRaw) && minScoreRaw >= 0 && minScoreRaw <= 100
      ? Math.round(minScoreRaw)
      : fallback.minQualificationScore;

  const rawChannels = Array.isArray(rawSpec.preferred_channels)
    ? rawSpec.preferred_channels.filter(
        (c): c is SalesOutreachChannel => typeof c === "string" && ALLOWED_CHANNELS.has(c as SalesOutreachChannel),
      )
    : [];

  const spec: CampaignSpec = {
    campaignName:
      typeof rawSpec.campaign_name === "string" && rawSpec.campaign_name.trim()
        ? compactText(rawSpec.campaign_name, 90)
        : fallback.campaignName,
    objective:
      typeof rawSpec.objective === "string" && rawSpec.objective.trim()
        ? compactText(rawSpec.objective, 500)
        : fallback.objective,
    targetGeography:
      typeof rawSpec.target_geography === "string" && rawSpec.target_geography.trim()
        ? compactText(rawSpec.target_geography, 100)
        : fallback.targetGeography,
    targetIndustries: strArray(rawSpec.target_industries, fallback.targetIndustries, 8),
    companySizeOrMaturity:
      typeof rawSpec.company_size_or_maturity === "string" && rawSpec.company_size_or_maturity.trim()
        ? compactText(rawSpec.company_size_or_maturity, 100)
        : fallback.companySizeOrMaturity,
    targetRoles: strArray(rawSpec.target_roles, fallback.targetRoles, 10),
    productOrService:
      typeof rawSpec.product_or_service === "string" && rawSpec.product_or_service.trim()
        ? compactText(rawSpec.product_or_service, 400)
        : fallback.productOrService,
    problemsToIdentify: strArray(rawSpec.problems_to_identify, fallback.problemsToIdentify, 6),
    desiredProspectCount,
    preferredChannels: rawChannels.length > 0 ? Array.from(new Set(rawChannels)) : fallback.preferredChannels,
    searchQueries: strArray(rawSpec.search_queries, fallback.searchQueries, 5),
    exclusions: Array.isArray(rawSpec.exclusions)
      ? rawSpec.exclusions
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => compactText(item, 120))
          .slice(0, 8)
      : fallback.exclusions,
    minQualificationScore,
    additionalInstructions:
      typeof rawSpec.additional_instructions === "string" && rawSpec.additional_instructions.trim()
        ? compactText(rawSpec.additional_instructions, 400)
        : fallback.additionalInstructions,
    scoringWeights: normalizeExecutionScoringWeights(
      isSafeRecord(rawSpec.scoring_weights)
        ? (rawSpec.scoring_weights as Partial<CampaignSpec["scoringWeights"]>)
        : fallback.scoringWeights,
    ),
  };

  const missing = Array.isArray(raw.missing_critical_details)
    ? raw.missing_critical_details
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => compactText(item, 180))
        .slice(0, 5)
    : [];

  const summary =
    typeof raw.summary === "string" && raw.summary.trim()
      ? compactText(raw.summary, 400)
      : `Plan prepared to discover and research ${spec.desiredProspectCount} ${spec.targetIndustries.join(", ")} prospects in ${spec.targetGeography}.`;

  return { ok: true, value: { spec, missing, summary } };
}

/**
 * Campaign Planner Agent: turns natural language instructions into a structured,
 * executable multi-agent campaign plan. Falls back cleanly to deterministic parsing
 * when AI credentials are absent or unavailable.
 */
export async function planCampaignFromPrompt(input: {
  prompt: string;
  business?: Pick<
    SalesBusinessRecord,
    "name" | "description" | "products_services" | "supported_countries" | "target_industries" | "verified_capabilities"
  > | null;
  apiKeyOverride?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<PlannedCampaignResult> {
  const fallback = buildDeterministicSpec(input.prompt, input.business);

  const aiResult = await callStructuredAI({
    task: "planning",
    apiKeyOverride: input.apiKeyOverride,
    fetchImpl: input.fetchImpl,
    systemPrompt:
      "You are the Campaign Planner Agent for SalesAgent, a B2B sales execution platform. " +
      "Convert the operator's natural-language sales instruction into a structured JSON execution plan. " +
      "ALWAYS infer sensible defaults from the business profile when details are omitted (do NOT leave spec fields null when a reasonable default exists; keep missing_critical_details empty unless truly impossible to proceed). " +
      "Use the business profile ONLY for verified capabilities — NEVER invent unimplemented integrations. " +
      "Return strict JSON with keys: summary (string), missing_critical_details (string array of at most 3 items, empty if prompt is sufficient), and spec object with keys: " +
      "campaign_name, objective, target_geography, target_industries (string[]), company_size_or_maturity (string|null), " +
      "target_roles (string[]), product_or_service, problems_to_identify (string[]), desired_prospect_count (number 1..200), " +
      "preferred_channels (array from email, linkedin, whatsapp, instagram, other), search_queries (3-4 targeted web search queries returning official business websites, avoiding marketplaces/news/directories), " +
      "exclusions (string[]), min_qualification_score (0..100), additional_instructions (string|null), " +
      "scoring_weights (object summing to 100 with keys: product_relevance, whatsapp_opportunity, engagement_complexity, ecommerce_maturity, growth_signals, decision_maker_accessibility, evidence_quality).",
    userPayload: {
      operator_prompt: input.prompt,
      business_profile: input.business ?? null,
    },
    validate: (parsed) => validateCampaignSpec(parsed, fallback),
  });

  if (aiResult.ok) {
    return {
      spec: aiResult.data.spec,
      missingCriticalDetails: aiResult.data.missing,
      steps: buildExecutionPlanSteps(aiResult.data.spec),
      summary: aiResult.data.summary,
      usedAi: true,
      model: aiResult.usage.model,
      promptTokens: aiResult.usage.promptTokens,
      completionTokens: aiResult.usage.completionTokens,
      estimatedCostUsd: aiResult.usage.estimatedCostUsd,
    };
  }

  return {
    spec: fallback,
    missingCriticalDetails: [],
    steps: buildExecutionPlanSteps(fallback),
    summary: `Plan prepared to discover and research ${fallback.desiredProspectCount} ${fallback.targetIndustries.join(", ")} businesses in ${fallback.targetGeography} (deterministic planner).`,
    usedAi: false,
    model: null,
    promptTokens: aiResult.usage.promptTokens,
    completionTokens: aiResult.usage.completionTokens,
    estimatedCostUsd: aiResult.usage.estimatedCostUsd,
  };
}

/**
 * Contextual Follow-Up Instruction Interpreter: parses commands such as
 * "Pause this campaign", "Rewrite the pitches to be shorter", "Find founders instead",
 * "Prepare outreach only for prospects scoring above 75", or "Exclude companies under 10 employees".
 */
export async function interpretFollowUpInstruction(input: {
  instruction: string;
  currentSpec?: Partial<CampaignSpec> | null;
  apiKeyOverride?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<FollowUpInstructionIntent> {
  const text = input.instruction.trim();

  // Fast deterministic checks for unambiguous control commands
  if (/^\s*pause\b|pause\s+(?:this|the)\s+campaign/i.test(text)) {
    return {
      actionType: "pause",
      summary: "Pause active campaign execution and hold pending jobs at the current checkpoint.",
      usedAi: false,
    };
  }
  if (/^\s*resume\b|resume\s+(?:this|the)\s+campaign|continue\s+(?:this|the)\s+campaign/i.test(text)) {
    return {
      actionType: "resume",
      summary: "Resume campaign execution from its last durable checkpoint.",
      usedAi: false,
    };
  }
  if (/^\s*cancel\b|cancel\s+(?:this|the)\s+campaign|stop\s+permanently/i.test(text)) {
    return {
      actionType: "cancel",
      summary: "Cancel campaign execution and halt pending jobs.",
      usedAi: false,
    };
  }

  // "Find more companies in skincare", "Find 20 more fashion brands", etc.
  if (/\bfind\s+(?:\d+\s+)?more\b|\bdiscover\s+more\b|\badd\s+more\s+(?:companies|brands|prospects|businesses)\b/i.test(text)) {
    const countMatch = text.match(/\b(\d{1,3})\s*(?:more\s+)?(?:brands?|companies|businesses|prospects|leads)?\b/i);
    const requestedCount = countMatch
      ? Math.max(5, Math.min(50, Number.parseInt(countMatch[1], 10)))
      : 15;
    const newIndustries: string[] = [];
    const patterns: Array<[RegExp, string]> = [
      [/skincare/i, "Skincare"],
      [/beauty|cosmetics/i, "Beauty"],
      [/fashion|apparel|clothing/i, "Fashion & Apparel"],
      [/personal\s*care|haircare|grooming/i, "Personal Care"],
      [/food|beverage|coffee|snack/i, "Food & Beverages"],
      [/nutrition|wellness|supplement/i, "Nutrition & Wellness"],
      [/lifestyle|home\s*decor|jewellery/i, "Lifestyle"],
      [/shopify/i, "Shopify Online Stores"],
      [/retail|local/i, "Local Retail"],
      [/education|coaching/i, "Education & Coaching"],
    ];
    for (const [pat, label] of patterns) {
      if (pat.test(text) && !newIndustries.includes(label)) newIndustries.push(label);
    }
    return {
      actionType: "discover_more",
      summary: `Queue discovery for ${requestedCount} more ${newIndustries.length ? newIndustries.join(", ") : "matching"} businesses.`,
      newIndustries,
      requestedCount,
      usedAi: false,
    };
  }

  const scoreMatch = text.match(/scor(?:e|ing)\s+(?:above|over|at least|>=?)\s*(\d{1,3})/i);
  if (scoreMatch && /outreach|draft|pitch|prepare|only/i.test(text)) {
    const minScore = Math.max(0, Math.min(100, Number.parseInt(scoreMatch[1], 10)));
    return {
      actionType: "update_min_score",
      summary: `Restrict outreach preparation to prospects scoring at least ${minScore}/100.`,
      minScore,
      usedAi: false,
    };
  }

  if (/rewrite|shorter|concise|conversational|more\s+direct|tone|change\s+the\s+(?:pitch|message|email)/i.test(text)) {
    return {
      actionType: "rewrite_drafts",
      summary: `Rewrite unapproved outreach drafts using instruction: "${compactText(text, 160)}".`,
      rewriteInstruction: compactText(text, 300),
      usedAi: false,
    };
  }

  if (/founder|ceo|marketing\s+manager|head\s+of|instead\s+of/i.test(text) && !/exclude|remove|skip|prioriti[sz]e/i.test(text)) {
    const roles: string[] = [];
    if (/founder/i.test(text)) roles.push("Founder", "Co-founder");
    if (/ceo/i.test(text)) roles.push("CEO");
    if (/head\s+of\s+marketing|cmo/i.test(text)) roles.push("Head of Marketing", "CMO");
    if (/e-?commerce/i.test(text)) roles.push("Head of E-commerce");
    if (/crm|retention/i.test(text)) roles.push("CRM Manager", "Retention Marketing Manager");
    if (roles.length > 0) {
      return {
        actionType: "update_roles",
        summary: `Prioritise decision-makers matching: ${roles.join(", ")}.`,
        targetRoles: Array.from(new Set(roles)),
        usedAi: false,
      };
    }
  }

  if (/exclude|remove|skip|filter\s+out|ignore/i.test(text)) {
    const excludeAlreadyContacted = /already\s+contacted|contacted\s+already|previously\s+contacted/i.test(text);
    return {
      actionType: "filter_prospects",
      summary: `Apply exclusion rule: "${compactText(text, 180)}".`,
      exclusionRule: compactText(text, 240),
      excludeAlreadyContacted,
      usedAi: false,
    };
  }

  if (/prioriti[sz]e|focus\s+on|boost|weight/i.test(text)) {
    const prioritizeVerifiedEmail = /verified\s+(?:business\s+)?email|email\s+address/i.test(text);
    return {
      actionType: "reprioritize",
      summary: `Update targeting priority: "${compactText(text, 180)}".`,
      priorityRule: compactText(text, 240),
      prioritizeVerifiedEmail,
      usedAi: false,
    };
  }

  const aiResult = await callStructuredAI<FollowUpInstructionIntent>({
    task: "planning",
    apiKeyOverride: input.apiKeyOverride,
    fetchImpl: input.fetchImpl,
    systemPrompt:
      "Classify an operator's follow-up instruction for an active B2B sales campaign. " +
      "Return strict JSON with keys: action_type (one of pause, resume, cancel, filter_prospects, reprioritize, update_roles, rewrite_drafts, update_min_score, discover_more, add_context), " +
      "summary (string), min_score (number|null), target_roles (string[]), rewrite_instruction (string|null), exclusion_rule (string|null), priority_rule (string|null), new_industries (string[]), requested_count (number|null), prioritize_verified_email (boolean), exclude_already_contacted (boolean).",
    userPayload: {
      instruction: text,
      current_campaign_spec: input.currentSpec ?? null,
    },
    validate: (raw) => {
      if (!isSafeRecord(raw)) return { ok: false, error: "Expected JSON object." };
      const allowed = new Set([
        "pause",
        "resume",
        "cancel",
        "filter_prospects",
        "reprioritize",
        "update_roles",
        "rewrite_drafts",
        "update_min_score",
        "discover_more",
        "add_context",
      ]);
      const actionType =
        typeof raw.action_type === "string" && allowed.has(raw.action_type)
          ? (raw.action_type as FollowUpInstructionIntent["actionType"])
          : "add_context";
      return {
        ok: true,
        value: {
          actionType,
          summary:
            typeof raw.summary === "string" && raw.summary.trim()
              ? compactText(raw.summary, 240)
              : compactText(text, 240),
          minScore:
            typeof raw.min_score === "number" && Number.isFinite(raw.min_score)
              ? Math.max(0, Math.min(100, Math.round(raw.min_score)))
              : null,
          targetRoles: Array.isArray(raw.target_roles)
            ? raw.target_roles.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 8)
            : [],
          rewriteInstruction: typeof raw.rewrite_instruction === "string" ? compactText(raw.rewrite_instruction, 300) : null,
          exclusionRule: typeof raw.exclusion_rule === "string" ? compactText(raw.exclusion_rule, 240) : null,
          priorityRule: typeof raw.priority_rule === "string" ? compactText(raw.priority_rule, 240) : null,
          newIndustries: Array.isArray(raw.new_industries)
            ? raw.new_industries.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 6)
            : [],
          requestedCount:
            typeof raw.requested_count === "number" && Number.isFinite(raw.requested_count)
              ? Math.max(5, Math.min(50, Math.round(raw.requested_count)))
              : null,
          prioritizeVerifiedEmail: Boolean(raw.prioritize_verified_email),
          excludeAlreadyContacted: Boolean(raw.exclude_already_contacted),
          usedAi: true,
        },
      };
    },
  });

  if (aiResult.ok) return aiResult.data;

  return {
    actionType: "add_context",
    summary: `Recorded operator instruction: "${compactText(text, 200)}".`,
    usedAi: false,
  };
}
