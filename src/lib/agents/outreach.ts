import { callStructuredAI } from "@/lib/ai/provider";
import {
  compactText,
  isSafeRecord,
  type DiscoveredDecisionMaker,
  type EvidenceItem,
  type GeneratedOutreachDraft,
} from "./types";
import type { SalesBusinessRecord, SalesOutreachChannel } from "@/types/database";

/**
 * Unimplemented product capabilities or unsupported claims that MUST NEVER appear
 * in generated outreach messages for ClientWeb (or fabricated ROI claims in general).
 */
const FORBIDDEN_UNSUBSTANTIATED_PATTERNS: Array<[RegExp, string]> = [
  [/\bshopify\s+(?:integration|sync|plugin|app|checkout\s+sync|connected)/i, "Unimplemented Shopify integration claim"],
  [/\bbitespeed\b/i, "Unimplemented BiteSpeed reference"],
  [/\bguaranteed\s+(?:roi|\d+%|revenue|sales|conversion)/i, "Unsupported ROI guarantee"],
  [/\b(?:increase|boost|double|triple)\s+(?:sales|revenue|conversions?)\s+by\s+\d+%/i, "Unsupported percentage outcome claim"],
  [/\bklaviyo\s+integration\b|\bwoocommerce\s+integration\b|\brazorpay\s+integration\b/i, "Unimplemented third-party integration claim"],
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

function clampLinkedInConnectionNote(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 300) return cleaned;
  return `${cleaned.slice(0, 297).replace(/\s+\S*$/, "")}…`;
}

function buildDeterministicFallbackDrafts(input: {
  prospectName: string;
  senderBusiness: string;
  facts: EvidenceItem[];
  opportunity: string;
  primaryContact: DiscoveredDecisionMaker | null;
  rewriteInstruction?: string | null;
}): GeneratedOutreachDraft[] {
  const primaryFact =
    input.facts.find((f) => f.topic === "whatsapp") ??
    input.facts.find((f) => f.topic === "support") ??
    input.facts.find((f) => f.topic === "products") ??
    input.facts[0];

  if (!primaryFact) return [];

  const shortMode = Boolean(input.rewriteInstruction && /short|brief|concise/i.test(input.rewriteInstruction));
  const detail = compactText(primaryFact.quote ?? primaryFact.claim, shortMode ? 80 : 120);
  const greeting = input.primaryContact?.fullName
    ? `Hi ${input.primaryContact.fullName.split(" ")[0]},`
    : `Hi ${input.prospectName} team,`;
  const targetEmail = input.primaryContact?.verificationStatus === "verified"
    ? input.primaryContact.publicBusinessEmail
    : null;

  const common = {
    verifiedDetailReferenced: primaryFact.quote ?? primaryFact.claim,
    evidenceSourceUrl: primaryFact.sourceUrl,
    businessCapabilityReferenced: "AI-powered WhatsApp responses with business-specific FAQ & customer memory",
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
      subject: `Quick idea on WhatsApp enquiries at ${input.prospectName}`,
      body: shortMode
        ? `${greeting}\n\nNoticed on ${input.prospectName}'s site: "${detail}".\n\nWe build ${input.senderBusiness} — an AI WhatsApp assistant that answers product/order questions using your business details and keeps customer conversation context.\n\nWorth a 10-minute look?\n\nBest,\n${input.senderBusiness}`
        : `${greeting}\n\nWhile reviewing ${input.prospectName}'s site, I noticed: "${detail}".\n\nTeams handling recurring product, order, and return questions often spend significant time repeating answers across channels. At ${input.senderBusiness}, we build an AI-powered WhatsApp assistant over the WhatsApp Business Cloud API with business-specific responses and customer conversation memory.\n\nWould you be open to a quick 10-minute walkthrough to see if it fits your current support setup?\n\nBest,\n${input.senderBusiness}`,
    },
    {
      ...common,
      channel: "linkedin",
      approach: "short_direct",
      messageType: "connection_note",
      subject: null,
      body: clampLinkedInConnectionNote(
        `${greeting} Saw ${input.prospectName}'s site mentions "${compactText(detail, 70)}". I work on ${input.senderBusiness}, an AI WhatsApp assistant with business context and customer memory. Would love to connect.`,
      ),
    },
    {
      ...common,
      channel: "linkedin",
      approach: "follow_up",
      messageType: "follow_up_1",
      subject: null,
      body: `${greeting}\n\nFollowing up after connecting — I noticed "${detail}" on ${input.prospectName}'s website. ${input.senderBusiness} helps teams handle repeat customer enquiries on WhatsApp using business-specific knowledge and per-customer conversation context.\n\nOpen to comparing notes on how you manage enquiries today?`,
    },
    {
      ...common,
      channel: "email",
      approach: "follow_up",
      messageType: "follow_up_1",
      subject: `Re: WhatsApp enquiries at ${input.prospectName}`,
      body: `${greeting}\n\nJust floating this back up. If repetitive customer questions are eating into your team's bandwidth, I'd be happy to show a quick ${input.senderBusiness} WhatsApp AI flow tailored to ${input.prospectName}.\n\nNo pressure — if someone else owns customer experience or retention, happy to reach out to them instead.\n\nBest,\n${input.senderBusiness}`,
    },
  ];
}

/**
 * Personalised Outreach Agent: generates concise, natural, human-sounding,
 * evidence-grounded outreach drafts across requested channels.
 * Strictly blocks unverified capabilities (e.g., Shopify/BiteSpeed) and unsupported ROI claims.
 */
export async function generatePersonalizedOutreach(input: {
  prospectName: string;
  websiteUrl: string | null;
  industry: string | null;
  senderBusiness: Pick<SalesBusinessRecord, "name" | "products_services" | "value_propositions" | "verified_capabilities">;
  verifiedFacts: EvidenceItem[];
  recommendedOpportunity: string;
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
  const usableFacts = input.verifiedFacts.filter((f) => f.kind === "verified_fact" || f.kind === "signal");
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

  const fallback = buildDeterministicFallbackDrafts({
    prospectName: input.prospectName,
    senderBusiness: input.senderBusiness.name,
    facts: usableFacts,
    opportunity: input.recommendedOpportunity,
    primaryContact: input.primaryContact,
    rewriteInstruction: input.rewriteInstruction,
  });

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
      "You are the Personalised Outreach Agent writing concise, natural B2B founder-to-founder sales outreach. " +
      "Rules:\n" +
      "1. Reference at least one genuine verified detail from the supplied facts — NEVER fabricate details.\n" +
      "2. Only reference VERIFIED seller capabilities supplied below. NEVER mention Shopify integration, BiteSpeed, Klaviyo, WooCommerce integration, or unverified integrations.\n" +
      "3. NEVER make unsupported ROI guarantees or fake % revenue claims.\n" +
      "4. Sound natural, concise, and peer-to-peer. Avoid buzzwords ('game-changer', 'revolutionize', 'synergy', 'I hope this email finds you well', 'delighted to reach out').\n" +
      "5. LinkedIn connection note MUST be <= 290 characters.\n" +
      "6. Cold email under 110 words. Follow-up email under 80 words. End with a low-friction question CTA.\n" +
      "7. Return strict JSON with keys: cold_email_subject, cold_email_body, linkedin_connection_note, linkedin_followup, followup_email_subject, followup_email_body, evidence_index (0-based into facts), capability_used (string).",
    userPayload: {
      seller: {
        name: input.senderBusiness.name,
        verified_capabilities: verifiedCapabilities,
        value_proposition: input.senderBusiness.value_propositions || input.senderBusiness.products_services,
      },
      prospect: {
        name: input.prospectName,
        website: input.websiteUrl,
        industry: input.industry,
        recommended_opportunity: input.recommendedOpportunity,
      },
      contact: input.primaryContact
        ? {
            name: input.primaryContact.fullName,
            role: input.primaryContact.designation,
          }
        : null,
      facts: usableFacts.slice(0, 8).map((f, i) => ({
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
        raw.evidence_index < Math.min(8, usableFacts.length)
          ? raw.evidence_index
          : 0;
      return {
        ok: true,
        value: {
          cold_email_subject: compactText(String(raw.cold_email_subject), 160),
          cold_email_body: String(raw.cold_email_body).trim().slice(0, 3000),
          linkedin_connection_note: clampLinkedInConnectionNote(String(raw.linkedin_connection_note)),
          linkedin_followup: String(raw.linkedin_followup).trim().slice(0, 1500),
          followup_email_subject: compactText(String(raw.followup_email_subject), 160),
          followup_email_body: String(raw.followup_email_body).trim().slice(0, 2000),
          evidence_index: evIdx,
          capability_used:
            typeof raw.capability_used === "string" && raw.capability_used.trim()
              ? compactText(raw.capability_used, 200)
              : verifiedCapabilities[0] ?? "AI-powered WhatsApp responses",
        },
      };
    },
  });

  // Respect requested channel subset if explicitly narrowed
  const allowedChannels =
    input.channels && input.channels.length > 0 ? new Set(input.channels) : null;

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

  // Validate every draft against unsubstantiated claims guard; swap offending draft to safe deterministic version
  const validatedDrafts = candidates.map((draft, idx) => {
    const check = validateOutreachClaims(`${draft.subject ?? ""}\n${draft.body}`);
    if (!check.safe) {
      const fb = fallback[idx];
      if (fb) {
        return {
          ...fb,
          claimsValidated: false,
          warnings: [`Replaced AI draft because it triggered guard: ${check.warnings.join(", ")}.`],
        };
      }
      return { ...draft, claimsValidated: false, warnings: check.warnings };
    }
    return draft;
  });

  // Respect requested channel subset if explicitly narrowed (allowedChannels resolved above)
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
