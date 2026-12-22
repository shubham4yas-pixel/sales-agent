import { callStructuredAI } from "@/lib/ai/provider";
import { getIndustryPlaybook } from "@/lib/industries/taxonomy";
import {
  NO_SIGNATURE_PROMPT_RULE,
  stripTrailingEmailSignOff,
} from "@/lib/outreach/email-format";
import {
  compactText,
  isSafeRecord,
  type DiscoveredDecisionMaker,
  type EvidenceItem,
  type GeneratedOutreachDraft,
} from "./types";
import type { SalesBusinessRecord, SalesOutreachChannel } from "@/types/database";

/**
 * Unimplemented product capabilities, unsupported ROI claims, regulatory violations,
 * and cliché sales phrases that MUST be flagged or blocked in generated outreach.
 */
const FORBIDDEN_UNSUBSTANTIATED_PATTERNS: Array<[RegExp, string]> = [
  [/\bshopify\s+(?:integration|sync|plugin|app|checkout\s+sync|connected)/i, "Unimplemented Shopify integration claim"],
  [/\bbitespeed\b/i, "Unimplemented BiteSpeed reference"],
  [/\bguaranteed\s+(?:roi|\d+%|revenue|sales|conversion|returns?)/i, "Unsupported ROI guarantee"],
  [/\b(?:increase|boost|double|triple)\s+(?:sales|revenue|conversions?|bookings?|admissions?)\s+by\s+\d+%/i, "Unsupported percentage outcome claim"],
  [/\bklaviyo\s+integration\b|\bwoocommerce\s+integration\b|\brazorpay\s+integration\b/i, "Unimplemented third-party integration claim"],
  [/\bhipaa[- ]certified\b|\bmedical\s+diagnosis\b|\bdiagnos(?:e|es)\s+patients\b|\breplaces?\s+doctors\b/i, "Unsupported clinical/healthcare compliance claim"],
  [/\bprovides?\s+(?:legal|tax|investment)\s+advice\b/i, "Unsupported regulated advisory claim"],
];

const GENERIC_CLICHE_PATTERNS: Array<[RegExp, string]> = [
  [/\bi\s+hope\s+this\s+email\s+finds\s+you\s+well\b/i, "Generic opener cliché"],
  [/\bgame[- ]changer\b|\brevolutioniz(?:e|ing)\b|\bsynergy\b|\bcutting[- ]edge\b/i, "Generic buzzword"],
  [/\bdelighted\s+to\s+reach\s+out\b|\bjust\s+circling\s+back\b|\breaching\s+out\s+because\b/i, "Generic cold-email phrasing"],
];

export function validateOutreachClaims(text: string): { safe: boolean; warnings: string[] } {
  const warnings: string[] = [];
  for (const [pattern, label] of FORBIDDEN_UNSUBSTANTIATED_PATTERNS) {
    if (pattern.test(text)) {
      warnings.push(label);
    }
  }
  return { safe: warnings.length === 0, warnings };
}

export function detectGenericCliches(text: string): string[] {
  const found: string[] = [];
  for (const [pattern, label] of GENERIC_CLICHE_PATTERNS) {
    if (pattern.test(text)) found.push(label);
  }
  return found;
}

function clampLinkedInConnectionNote(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 300) return cleaned;
  return `${cleaned.slice(0, 297).replace(/\s+\S*$/, "")}…`;
}

export interface RichCompanyContext {
  businessSummary?: string | null;
  productsAndServices?: string | null;
  targetCustomers?: string | null;
  businessModel?: string | null;
  pricingInfo?: string | null;
  supportChannels?: string[];
  communicationChallenges?: string[];
  automationOpportunities?: string[];
  sourceUrls?: string[];
}

function pickBestEvidenceFact(facts: EvidenceItem[]): EvidenceItem | null {
  return (
    facts.find((f) => f.topic === "support" || f.topic === "sales_channels") ??
    facts.find((f) => f.topic === "products" || f.topic === "business_model") ??
    facts.find((f) => f.topic === "growth" || f.topic === "whatsapp") ??
    facts[0] ??
    null
  );
}

function buildIndustrySpecificFallbackDrafts(input: {
  prospectName: string;
  senderBusiness: string;
  industry: string | null;
  facts: EvidenceItem[];
  opportunity: string;
  context?: RichCompanyContext;
  primaryContact: DiscoveredDecisionMaker | null;
  rewriteInstruction?: string | null;
}): GeneratedOutreachDraft[] {
  const primaryFact = pickBestEvidenceFact(input.facts);
  if (!primaryFact) return [];

  const playbook = getIndustryPlaybook(input.industry);
  const shortMode = Boolean(
    input.rewriteInstruction && /short|brief|concise|tighter/i.test(input.rewriteInstruction),
  );
  const detail = compactText(primaryFact.quote ?? primaryFact.claim, shortMode ? 90 : 140);
  const secondFact = input.facts.find(
    (f) => f !== primaryFact && (f.quote ?? f.claim) !== (primaryFact.quote ?? primaryFact.claim),
  );
  const greeting = input.primaryContact?.fullName
    ? `Hi ${input.primaryContact.fullName.split(" ")[0]},`
    : `Hi ${input.prospectName} team,`;

  const targetEmail =
    input.primaryContact?.verificationStatus === "verified"
      ? input.primaryContact.publicBusinessEmail
      : null;

  const subjectByIndustry: Record<string, string> = {
    healthcare: `Reducing routine front-desk enquiry load at ${input.prospectName}`,
    real_estate: `Faster qualification for property enquiries at ${input.prospectName}`,
    education: `Keeping up with admissions enquiries at ${input.prospectName}`,
    hospitality: `Handling direct booking enquiries faster at ${input.prospectName}`,
    financial_services: `Streamlining client intake enquiries at ${input.prospectName}`,
    automotive: `Turning service and test-drive enquiries into bookings at ${input.prospectName}`,
    professional_services: `Protecting partner time on inbound enquiries at ${input.prospectName}`,
    fitness_wellness: `Converting more trial enquiries at ${input.prospectName}`,
    ecommerce_d2c: `Clearing repeat product and policy enquiries at ${input.prospectName}`,
    general_services: `Handling inbound enquiries faster at ${input.prospectName}`,
  };

  const subject = subjectByIndustry[playbook.id] ?? `Handling inbound enquiries at ${input.prospectName}`;
  const outcomeOne = playbook.valueOutcomes[0] ?? "Faster answers to recurring customer questions";
  const outcomeTwo = playbook.valueOutcomes[1] ?? "Structured context captured before your team follows up";
  const challengeLine =
    input.context?.communicationChallenges?.[0] ?? playbook.potentialChallenges[0];
  const privacyLine =
    playbook.id === "healthcare"
      ? " It stays strictly non-clinical — focused on service, timing, and appointment-enquiry routing with appropriate privacy safeguards."
      : playbook.id === "professional_services" || playbook.id === "financial_services"
        ? " It handles only general scope and intake routing — never automated regulated advice."
        : "";

  const coldBody = shortMode
    ? `${greeting}\n\nWhile reviewing ${input.prospectName}, I saw "${detail}".\n\n${playbook.salesAngle}\n\n${input.senderBusiness} helps teams achieve two practical shifts: ${outcomeOne.toLowerCase()}, and ${outcomeTwo.toLowerCase()}.${privacyLine}\n\n${playbook.ctaExample}`
    : `${greeting}\n\nLooking through ${input.prospectName}'s website, I noticed: "${detail}"${secondFact ? ` — alongside "${compactText(secondFact.quote ?? secondFact.claim, 90)}"` : ""}.\n\nFor ${playbook.canonicalLabel.toLowerCase()} teams operating at that pace, one common friction point is ${challengeLine.charAt(0).toLowerCase() + challengeLine.slice(1)}. If those enquiries wait for manual replies during peak hours or after-hours, serious prospects often move on before a coordinator can respond.\n\n${input.senderBusiness} helps address that directly: ${outcomeOne.toLowerCase()}, while ${outcomeTwo.toLowerCase()}. Answers come strictly from your verified business details, and returning prospects keep their conversation context intact across follow-ups.${privacyLine}\n\n${playbook.ctaExample}`;

  const common = {
    verifiedDetailReferenced: primaryFact.quote ?? primaryFact.claim,
    evidenceSourceUrl: primaryFact.sourceUrl,
    businessCapabilityReferenced: `${playbook.canonicalLabel}: ${playbook.salesAngle}`,
    targetRole: input.primaryContact?.designation ?? null,
    targetName: input.primaryContact?.fullName ?? null,
    targetProfileUrl: input.primaryContact?.publicProfileUrl ?? null,
    targetEmail,
    targetEmailVerified: Boolean(targetEmail),
    claimsValidated: true,
    warnings: [] as string[],
  };

  return [
    {
      ...common,
      channel: "email",
      approach: "business_specific",
      messageType: "initial",
      subject,
      body: coldBody,
    },
    {
      ...common,
      channel: "linkedin",
      approach: "short_direct",
      messageType: "connection_note",
      subject: null,
      body: clampLinkedInConnectionNote(
        `${greeting} Saw ${input.prospectName} offers "${compactText(detail, 60)}". I help ${playbook.canonicalLabel.toLowerCase()} teams streamline incoming enquiries and keep follow-up context intact. Would glad to connect.`,
      ),
    },
    {
      ...common,
      channel: "linkedin",
      approach: "follow_up",
      messageType: "follow_up_1",
      subject: null,
      body: `${greeting}\n\nThanks for connecting. Based on what I saw on ${input.prospectName}'s site ("${compactText(detail, 80)}"), ${playbook.salesAngle}\n\nOpen to a quick note on how your team handles incoming enquiries today?`,
    },
    {
      ...common,
      channel: "email",
      approach: "follow_up",
      messageType: "follow_up_1",
      subject: `Re: ${subject}`,
      body: `${greeting}\n\nFollowing up briefly on my note regarding ${input.prospectName}. ${playbook.salesAngle}\n\nIf you are already satisfied with how your team handles repeat enquiries and follow-ups, no worries at all. Otherwise, I'd be happy to send over a short, ${playbook.canonicalLabel.toLowerCase()}-specific walkthrough — or reach out to whoever owns operations or customer enquiries.`,
    },
  ];
}

/**
 * Multi-Industry Personalised Outreach Agent:
 * Writes commercially intelligent, outcome-driven B2B sales emails tailored to each
 * company's actual industry, business model, verified website evidence, and decision-maker.
 * Targets 120–180 words when sufficient research evidence exists.
 */
export async function generatePersonalizedOutreach(input: {
  prospectName: string;
  websiteUrl: string | null;
  industry: string | null;
  senderBusiness: Pick<
    SalesBusinessRecord,
    "name" | "products_services" | "value_propositions" | "verified_capabilities"
  >;
  verifiedFacts: EvidenceItem[];
  recommendedOpportunity: string;
  companyContext?: RichCompanyContext;
  primaryContact: DiscoveredDecisionMaker | null;
  channels?: SalesOutreachChannel[];
  rewriteInstruction?: string | null;
  apiKeyOverride?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{
  drafts: GeneratedOutreachDraft[];
  usedAi: boolean;
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number | null;
}> {
  const usableFacts = input.verifiedFacts.filter(
    (f) => f.kind === "verified_fact" || f.kind === "signal",
  );
  if (usableFacts.length === 0) {
    return {
      drafts: [],
      usedAi: false,
      model: null,
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostUsd: 0,
    };
  }

  const playbook = getIndustryPlaybook(input.industry);
  const richResearchAvailable =
    usableFacts.length >= 2 || Boolean(input.companyContext?.businessSummary);
  const isShortRewrite = Boolean(
    input.rewriteInstruction && /short|brief|concise|tighter/i.test(input.rewriteInstruction),
  );
  const emailLengthTarget = isShortRewrite
    ? "70-105 words (respecting the operator's shorter-style instruction)"
    : richResearchAvailable
      ? "100-150 words (concise, persuasive, commercially sharp B2B email — do not pad if shorter is stronger)"
      : "75-115 words (concise because limited research context was verified)";

  const verifiedCapabilities = Array.isArray(input.senderBusiness.verified_capabilities)
    ? input.senderBusiness.verified_capabilities.filter((c): c is string => typeof c === "string")
    : [
        "WhatsApp Business Cloud API Integration",
        "AI-Powered Customer Responses",
        "Business-Specific Knowledge Base and FAQ Responses",
        "Customer Conversation History",
        "Customer-Specific Memory and Preferences",
        "Multi-Business Data Isolation",
      ];

  const fallback = buildIndustrySpecificFallbackDrafts({
    prospectName: input.prospectName,
    senderBusiness: input.senderBusiness.name,
    industry: input.industry,
    facts: usableFacts,
    opportunity: input.recommendedOpportunity,
    context: input.companyContext,
    primaryContact: input.primaryContact,
    rewriteInstruction: input.rewriteInstruction,
  });

  const allowedChannels =
    input.channels && input.channels.length > 0 ? new Set(input.channels) : null;

  const aiResult = await callStructuredAI<{
    cold_email_subject: string;
    cold_email_body: string;
    linkedin_connection_note: string;
    linkedin_followup: string;
    followup_email_subject: string;
    followup_email_body: string;
    evidence_index: number;
    capability_used: string;
  }>({
    task: "personalization",
    apiKeyOverride: input.apiKeyOverride,
    fetchImpl: input.fetchImpl,
    systemPrompt:
      "You are a senior B2B commercial copywriter writing persuasive, thoroughly researched sales emails on behalf of " +
      `${input.senderBusiness.name} for a prospect in the ${playbook.canonicalLabel} industry.\n` +
      "CORE PRINCIPLE: Sell the COMMERCIAL & OPERATIONAL OUTCOME for this exact business — do NOT just describe WhatsApp or AI technology.\n" +
      `INDUSTRY SALES ANGLE: ${playbook.salesAngle}\n` +
      (playbook.complianceNote ? `${playbook.complianceNote}\n` : "") +
      "EMAIL STRUCTURE & QUALITY RULES:\n" +
      `1. Cold email target length: ${emailLengthTarget}. Write short, readable paragraphs with real commercial substance.\n` +
      "2. Subject line: Compelling, concrete, specific to the company's operation or enquiry bottleneck (avoid generic subjects like 'Quick idea' or 'WhatsApp automation').\n" +
      "3. Opener: Reference at least one genuine verified detail from the supplied facts/research (e.g., actual services, locations, courses, projects, booking path, or enquiry desk). ZERO empty compliments ('Impressive site!', 'Love what you're doing!').\n" +
      "4. Problem/Opportunity framing: Frame workflow friction carefully as a plausible/potential opportunity (never pretend an unverified internal problem is a confirmed fact).\n" +
      "5. Value & Outcome: Translate ClientWeb's verified capabilities (business-specific responses, conversation memory, structured enquiry handling over WhatsApp Cloud API) into concrete operational outcomes (faster first response, reduced repetitive desk load, captured context for sales/counsellors/coordinators).\n" +
      "6. CTA: End with one natural, low-friction, industry-specific question (never generic 'let me know your thoughts').\n" +
      `7. SIGN-OFF RULE (CRITICAL): ${NO_SIGNATURE_PROMPT_RULE}\n` +
      "8. STRICT BANS: NO 'I hope this email finds you well', NO 'game-changer'/'revolutionize'/'synergy', NO LinkedIn-style connection pitches disguised as emails, NO unsupported ROI guarantees or fake % revenue claims, NO Shopify/BiteSpeed/Klaviyo/WooCommerce integration claims. Never include raw reference labels like '(source 0)'.\n" +
      "9. Match tone cleanly to the prospect's market (crisp international business English for non-India prospects). Vary sentence openings and structure so emails never sound identical.\n" +
      "10. LinkedIn connection note MUST be <= 290 characters. Follow-up email: 60-100 words adding a fresh angle rather than repeating the first email verbatim.\n" +
      "11. Return strict JSON with keys: cold_email_subject, cold_email_body, linkedin_connection_note, linkedin_followup, followup_email_subject, followup_email_body, evidence_index (0-based into facts), capability_used (string).",
    userPayload: {
      seller: {
        name: input.senderBusiness.name,
        verified_capabilities: verifiedCapabilities,
        value_proposition:
          input.senderBusiness.value_propositions || input.senderBusiness.products_services,
      },
      industry_playbook: {
        industry: playbook.canonicalLabel,
        sales_angle: playbook.salesAngle,
        value_outcomes: playbook.valueOutcomes,
        suggested_cta_direction: playbook.ctaExample,
      },
      prospect: {
        name: input.prospectName,
        website: input.websiteUrl,
        industry: playbook.canonicalLabel,
        summary: input.companyContext?.businessSummary ?? null,
        products_or_services: input.companyContext?.productsAndServices ?? null,
        target_customers: input.companyContext?.targetCustomers ?? null,
        business_model: input.companyContext?.businessModel ?? null,
        pricing_info: input.companyContext?.pricingInfo ?? null,
        observed_enquiry_channels: input.companyContext?.supportChannels ?? [],
        plausible_challenges: input.companyContext?.communicationChallenges ?? playbook.potentialChallenges,
        automation_opportunities: input.companyContext?.automationOpportunities ?? playbook.potentialUseCases,
        recommended_opportunity: input.recommendedOpportunity,
      },
      contact: input.primaryContact
        ? {
            name: input.primaryContact.fullName,
            role: input.primaryContact.designation,
          }
        : null,
      facts: usableFacts.slice(0, 10).map((f, i) => ({
        index: i,
        topic: f.topic,
        quote: f.quote ?? f.claim,
        source_url: f.sourceUrl,
      })),
      rewrite_instruction: input.rewriteInstruction ?? null,
    },
    validate: (raw) => {
      if (!isSafeRecord(raw)) return { ok: false, error: "Expected JSON object." };
      const req = [
        "cold_email_subject",
        "cold_email_body",
        "linkedin_connection_note",
        "linkedin_followup",
        "followup_email_subject",
        "followup_email_body",
      ] as const;
      for (const k of req) {
        if (typeof raw[k] !== "string" || !raw[k].trim()) {
          return { ok: false, error: `Missing string field ${k}.` };
        }
      }
      const evIdx =
        typeof raw.evidence_index === "number" &&
        Number.isInteger(raw.evidence_index) &&
        raw.evidence_index >= 0 &&
        raw.evidence_index < Math.min(10, usableFacts.length)
          ? raw.evidence_index
          : 0;
      return {
        ok: true,
        value: {
          cold_email_subject: compactText(String(raw.cold_email_subject), 160),
          cold_email_body: stripTrailingEmailSignOff(
            String(raw.cold_email_body).trim().slice(0, 3500),
            input.senderBusiness.name,
          ),
          linkedin_connection_note: clampLinkedInConnectionNote(
            String(raw.linkedin_connection_note),
          ),
          linkedin_followup: String(raw.linkedin_followup).trim().slice(0, 1800),
          followup_email_subject: compactText(String(raw.followup_email_subject), 160),
          followup_email_body: stripTrailingEmailSignOff(
            String(raw.followup_email_body).trim().slice(0, 2200),
            input.senderBusiness.name,
          ),
          evidence_index: evIdx,
          capability_used:
            typeof raw.capability_used === "string" && raw.capability_used.trim()
              ? compactText(raw.capability_used, 220)
              : `${playbook.canonicalLabel}: ${playbook.salesAngle}`,
        },
      };
    },
  });

  if (!aiResult.ok) {
    const filteredFallback = allowedChannels
      ? fallback.filter((d) => allowedChannels.has(d.channel))
      : fallback;
    return {
      drafts: filteredFallback.length > 0 ? filteredFallback : fallback,
      usedAi: false,
      model: null,
      promptTokens: aiResult.usage.promptTokens,
      completionTokens: aiResult.usage.completionTokens,
      estimatedCostUsd: aiResult.usage.estimatedCostUsd,
    };
  }

  const chosenFact = usableFacts[aiResult.data.evidence_index] ?? usableFacts[0];
  const targetEmail =
    input.primaryContact?.verificationStatus === "verified"
      ? input.primaryContact.publicBusinessEmail
      : null;

  const base = {
    verifiedDetailReferenced: chosenFact.quote ?? chosenFact.claim,
    evidenceSourceUrl: chosenFact.sourceUrl,
    businessCapabilityReferenced: aiResult.data.capability_used,
    targetRole: input.primaryContact?.designation ?? null,
    targetName: input.primaryContact?.fullName ?? null,
    targetProfileUrl: input.primaryContact?.publicProfileUrl ?? null,
    targetEmail,
    targetEmailVerified: Boolean(targetEmail),
  };

  const candidates: GeneratedOutreachDraft[] = [
    {
      ...base,
      channel: "email",
      approach: "business_specific",
      messageType: "initial",
      subject: aiResult.data.cold_email_subject,
      body: aiResult.data.cold_email_body,
      claimsValidated: true,
      warnings: [],
    },
    {
      ...base,
      channel: "linkedin",
      approach: "short_direct",
      messageType: "connection_note",
      subject: null,
      body: aiResult.data.linkedin_connection_note,
      claimsValidated: true,
      warnings: [],
    },
    {
      ...base,
      channel: "linkedin",
      approach: "follow_up",
      messageType: "follow_up_1",
      subject: null,
      body: aiResult.data.linkedin_followup,
      claimsValidated: true,
      warnings: [],
    },
    {
      ...base,
      channel: "email",
      approach: "follow_up",
      messageType: "follow_up_1",
      subject: aiResult.data.followup_email_subject,
      body: aiResult.data.followup_email_body,
      claimsValidated: true,
      warnings: [],
    },
  ];

  // Validate against unsubstantiated claims, regulatory violations, and generic cliché slop
  const validatedDrafts = candidates.map((draft, idx) => {
    const check = validateOutreachClaims(`${draft.subject ?? ""}\n${draft.body}`);
    const cliches = detectGenericCliches(draft.body);
    if (!check.safe) {
      const fb = fallback[idx];
      if (fb) {
        return {
          ...fb,
          claimsValidated: false,
          warnings: [`Replaced AI draft due to guard: ${check.warnings.join(", ")}.`],
        };
      }
      return { ...draft, claimsValidated: false, warnings: check.warnings };
    }
    if (cliches.length > 0) {
      return { ...draft, warnings: cliches };
    }
    return draft;
  });

  const filtered = allowedChannels
    ? validatedDrafts.filter((d) => allowedChannels.has(d.channel))
    : validatedDrafts;

  return {
    drafts: filtered.length > 0 ? filtered : validatedDrafts,
    usedAi: true,
    model: aiResult.usage.model,
    promptTokens: aiResult.usage.promptTokens,
    completionTokens: aiResult.usage.completionTokens,
    estimatedCostUsd: aiResult.usage.estimatedCostUsd,
  };
}
