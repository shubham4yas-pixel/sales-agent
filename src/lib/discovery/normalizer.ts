import { getSalesAgentGroqApiKey, getSalesAgentGroqFastModel } from "@/lib/config/env";
import { estimateModelCostUsd } from "@/lib/ai/pricing";
import { normalizeBusinessName, normalizeDomain } from "./dedup";
import type {
  DiscoveryCandidate,
  ExtractedWebsiteInfo,
  NormalizedProspectInput,
} from "./types";

const GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_TIMEOUT_MS = 9000;

interface GroqStructuredProfile {
  business_name?: unknown;
  industry?: unknown;
  business_type?: unknown;
  country?: unknown;
  location?: unknown;
  products_services?: unknown;
  description?: unknown;
  company_size?: unknown;
}

function clampString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed.toLowerCase() === "unknown" || trimmed.toLowerCase() === "n/a") {
    return null;
  }
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 3).trim()}...` : trimmed;
}

async function structureWithGroq(
  candidate: DiscoveryCandidate,
  extracted: ExtractedWebsiteInfo,
  campaignContext: {
    targetCountry: string | null;
    targetIndustry: string | null;
  },
): Promise<{
  profile: GroqStructuredProfile | null;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  warning: string | null;
}> {
  const apiKey = getSalesAgentGroqApiKey();
  if (!apiKey) {
    return {
      profile: null,
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostUsd: 0,
      warning: null,
    };
  }

  const model = getSalesAgentGroqFastModel();
  const promptPayload = {
    known_business_name: candidate.companyName,
    website_url: extracted.finalUrl,
    page_title: extracted.title,
    meta_description: extracted.metaDescription,
    location_hint: extracted.locationHint,
    industry_hint: extracted.industryHint,
    campaign_target_country: campaignContext.targetCountry,
    campaign_target_industry: campaignContext.targetIndustry,
    webpage_excerpt: extracted.textExcerpt.slice(0, 2800),
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(GROQ_TIMEOUT_MS),
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 900,
          ...(model.startsWith("openai/gpt-oss-") ? { reasoning_effort: "low" } : {}),
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "Extract ONLY factual business profile attributes explicitly supported by the supplied webpage text. Never fabricate contacts, size, location, or claims. Return JSON with keys: business_name, industry, business_type, country, location, products_services, description, company_size. Use null for any field not directly observed.",
            },
            {
              role: "user",
              content: JSON.stringify(promptPayload),
            },
          ],
        }),
      });

      if (response.status === 429 || response.status >= 500) {
        if (attempt === 0) continue;
        return {
          profile: null,
          promptTokens: 0,
          completionTokens: 0,
          estimatedCostUsd: 0,
          warning: `Groq structuring returned HTTP ${response.status}; fell back to deterministic metadata.`,
        };
      }

      if (!response.ok) {
        return {
          profile: null,
          promptTokens: 0,
          completionTokens: 0,
          estimatedCostUsd: 0,
          warning: `Groq structuring returned HTTP ${response.status}; fell back to deterministic metadata.`,
        };
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const content = data.choices?.[0]?.message?.content;
      if (!content || typeof content !== "string") {
        return {
          profile: null,
          promptTokens: 0,
          completionTokens: 0,
          estimatedCostUsd: 0,
          warning: "Groq returned empty content; fell back to deterministic metadata.",
        };
      }

      const parsed = JSON.parse(content) as GroqStructuredProfile;
      const promptTokens = Number(data.usage?.prompt_tokens ?? 0) || 0;
      const completionTokens = Number(data.usage?.completion_tokens ?? 0) || 0;
      const estimatedCostUsd = estimateModelCostUsd(model, promptTokens, completionTokens);

      return {
        profile: parsed,
        promptTokens,
        completionTokens,
        estimatedCostUsd: estimatedCostUsd ?? 0,
        warning: estimatedCostUsd === null ? "Cost estimate unavailable for the configured Groq model." : null,
      };
    } catch {
      if (attempt === 0) continue;
      return {
        profile: null,
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        warning: "Groq structuring timed out or returned invalid JSON; fell back to deterministic metadata.",
      };
    }
  }

  return {
    profile: null,
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostUsd: 0,
    warning: null,
  };
}

export async function normalizeProspectCandidate(input: {
  candidate: DiscoveryCandidate;
  extractedWebsite: ExtractedWebsiteInfo | null;
  campaignContext: {
    targetCountry: string | null;
    targetIndustry: string | null;
    targetLocation: string | null;
    targetBusinessType: string | null;
  };
  enableAiEnrichment?: boolean;
}): Promise<{
  prospect: NormalizedProspectInput;
  usedAi: boolean;
  aiCostUsd: number;
  aiWarning: string | null;
}> {
  const { candidate, extractedWebsite, campaignContext } = input;
  const discoveredAt = extractedWebsite?.fetchedAt ?? new Date().toISOString();

  let aiResult: {
    profile: GroqStructuredProfile | null;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
    warning: string | null;
  } = {
    profile: null,
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostUsd: 0,
    warning: null,
  };

  if (
    input.enableAiEnrichment &&
    extractedWebsite &&
    !extractedWebsite.fetchError &&
    extractedWebsite.textExcerpt.length >= 80
  ) {
    aiResult = await structureWithGroq(candidate, extractedWebsite, {
      targetCountry: campaignContext.targetCountry,
      targetIndustry: campaignContext.targetIndustry,
    });
  }

  const websiteUrl =
    extractedWebsite && !extractedWebsite.fetchError
      ? extractedWebsite.finalUrl
      : candidate.website;
  const normalizedDomain = normalizeDomain(websiteUrl ?? candidate.domain);

  const aiName = clampString(aiResult.profile?.business_name, 140);
  const businessName =
    (candidate.sourceType === "manual" || candidate.sourceType === "csv"
      ? clampString(candidate.companyName, 140)
      : null) ??
    aiName ??
    clampString(extractedWebsite?.companyNameHint, 140) ??
    clampString(candidate.companyName, 140) ??
    normalizedDomain ??
    "Unnamed Prospect";

  const normalizedName = normalizeBusinessName(businessName);

  const socialProfiles: Record<string, string> = {};
  for (const link of extractedWebsite?.socialLinks ?? []) {
    socialProfiles[link.platform] = link.url;
  }

  const publicEmail =
    clampString(candidate.contactEmail, 160) ??
    (extractedWebsite?.emails[0] ?? null);

  const publicPhone =
    clampString(candidate.contactPhone, 40) ??
    (extractedWebsite?.phones[0] ?? null);

  const whatsappSignals = extractedWebsite?.whatsappSignals ?? [];
  const widgetVendors = whatsappSignals
    .filter((signal) => signal.startsWith("Detected "))
    .map((signal) => signal.replace(/^Detected\s+/, "").replace(/\s+messaging widget\/script$/, ""));

  const country =
    clampString(candidate.country, 80) ??
    clampString(aiResult.profile?.country, 80) ??
    (normalizedDomain?.endsWith(".in") ? "India" : null) ??
    clampString(campaignContext.targetCountry, 80);

  const location =
    clampString(candidate.city, 120) ??
    clampString(aiResult.profile?.location, 120) ??
    clampString(extractedWebsite?.locationHint, 120) ??
    clampString(campaignContext.targetLocation, 120);

  const industry =
    clampString(candidate.industry, 100) ??
    clampString(aiResult.profile?.industry, 100) ??
    clampString(extractedWebsite?.industryHint, 100) ??
    clampString(campaignContext.targetIndustry, 100);

  const description =
    clampString(candidate.description, 600) ??
    clampString(aiResult.profile?.description, 600) ??
    clampString(extractedWebsite?.metaDescription, 600) ??
    clampString(candidate.rawSnippet, 600);

  const productsServices = clampString(aiResult.profile?.products_services, 400);
  const businessType =
    clampString(aiResult.profile?.business_type, 80) ??
    clampString(campaignContext.targetBusinessType, 80);
  const companySize = clampString(aiResult.profile?.company_size, 60);

  const sourceUrl = candidate.sourceUrl ?? websiteUrl ?? null;

  return {
    prospect: {
      business_name: businessName,
      normalized_name: normalizedName || normalizedDomain || "prospect",
      website_url: websiteUrl,
      normalized_domain: normalizedDomain,
      industry,
      business_type: businessType,
      country,
      location,
      company_size: companySize,
      description,
      products_services: productsServices,
      public_email: publicEmail,
      public_phone: publicPhone,
      social_profiles: socialProfiles,
      channel_signals: {
        whatsapp_detected: extractedWebsite?.whatsappDetected ?? false,
        whatsapp_signals: whatsappSignals,
        widget_vendors: widgetVendors,
      },
      source: candidate.sourceType,
      source_url: sourceUrl,
      discovered_at: discoveredAt,
      discovery_metadata: {
        provider: candidate.sourceType,
        source_url: sourceUrl,
        fetched_at: extractedWebsite?.fetchedAt ?? null,
        http_status: extractedWebsite?.httpStatus ?? null,
        fetch_error: extractedWebsite?.fetchError ?? null,
        page_title: extractedWebsite?.title ?? null,
        raw_snippet: candidate.rawSnippet ?? null,
        source_evidence: clampString(candidate.rawRow?.source_evidence, 600),
        extraction_method: aiResult.profile ? "deterministic+groq" : "deterministic",
        ai_prompt_tokens: aiResult.promptTokens,
        ai_completion_tokens: aiResult.completionTokens,
        ai_warning: aiResult.warning,
      },
    },
    usedAi: aiResult.profile !== null,
    aiCostUsd: aiResult.estimatedCostUsd,
    aiWarning: aiResult.warning,
  };
}
