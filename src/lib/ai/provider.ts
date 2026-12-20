import { getSalesAgentGroqApiKey, getSalesAgentGroqStrongModel } from "@/lib/config/env";
import { selectModelForTask, type AITaskType } from "./models";
import { estimateModelCostUsd } from "./pricing";

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

export interface StructuredAIUsage {
  provider: "groq";
  task: AITaskType;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number | null;
  latencyMs: number;
  attempts: number;
}

export type StructuredAIResult<T> =
  | {
      ok: true;
      data: T;
      usage: StructuredAIUsage;
      rawContent: string;
    }
  | {
      ok: false;
      errorCode:
        | "unconfigured"
        | "rate_limited"
        | "provider_error"
        | "timeout"
        | "invalid_json"
        | "validation_failed";
      message: string;
      usage: StructuredAIUsage;
    };

export type SchemaValidator<T> = (
  parsed: unknown,
) => { ok: true; value: T } | { ok: false; error: string };

export interface CallStructuredAIOptions<T> {
  task: AITaskType;
  systemPrompt: string;
  userPayload: unknown;
  validate: SchemaValidator<T>;
  modelOverride?: string;
  temperatureOverride?: number;
  maxTokensOverride?: number;
  timeoutMsOverride?: number;
  maxRetries?: number;
  apiKeyOverride?: string | null;
  fetchImpl?: typeof fetch;
  onUsage?: (usage: StructuredAIUsage, ok: boolean, errorCode?: string) => Promise<void> | void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripMarkdownJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * Unified server-only structured JSON AI provider call with strict validation,
 * exponential backoff retries, fallback to strong model when fast model fails,
 * token usage tracking, and cost estimation.
 */
export async function callStructuredAI<T>(
  options: CallStructuredAIOptions<T>,
): Promise<StructuredAIResult<T>> {
  const route = selectModelForTask(options.task);
  const model = options.modelOverride ?? route.model;
  const temperature = options.temperatureOverride ?? route.temperature;
  const maxTokens = options.maxTokensOverride ?? route.maxTokens;
  const timeoutMs = options.timeoutMsOverride ?? route.timeoutMs;
  const maxRetries = Math.max(0, Math.min(options.maxRetries ?? 2, 3));
  const fetchImpl = options.fetchImpl ?? fetch;

  const apiKey =
    options.apiKeyOverride !== undefined
      ? options.apiKeyOverride
      : getSalesAgentGroqApiKey();

  const emptyUsage: StructuredAIUsage = {
    provider: "groq",
    task: options.task,
    model,
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostUsd: 0,
    latencyMs: 0,
    attempts: 0,
  };

  if (!apiKey) {
    return {
      ok: false,
      errorCode: "unconfigured",
      message: "SALES_AGENT_GROQ_API_KEY is not configured.",
      usage: emptyUsage,
    };
  }

  const startedAt = Date.now();
  let lastErrorCode:
    | "rate_limited"
    | "provider_error"
    | "timeout"
    | "invalid_json"
    | "validation_failed" = "provider_error";
  let lastMessage = "AI provider call failed.";
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let attempts = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    attempts++;
    try {
      const response = await fetchImpl(GROQ_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          ...(model.startsWith("openai/gpt-oss-") ? { reasoning_effort: "low" } : {}),
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: options.systemPrompt },
            {
              role: "user",
              content:
                typeof options.userPayload === "string"
                  ? options.userPayload
                  : JSON.stringify(options.userPayload),
            },
          ],
        }),
      });

      if (response.status === 429) {
        lastErrorCode = "rate_limited";
        lastMessage = "AI provider rate limit reached (HTTP 429).";
        if (attempt < maxRetries) {
          const retryAfter = Number(response.headers.get("retry-after") ?? "0");
          const backoffMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter * 1000, 6000)
              : 600 * 2 ** attempt;
          await sleep(backoffMs);
          continue;
        }
        break;
      }

      if (response.status >= 500) {
        lastErrorCode = "provider_error";
        lastMessage = `AI provider error (HTTP ${response.status}).`;
        if (attempt < maxRetries) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        break;
      }

      if (!response.ok) {
        lastErrorCode = "provider_error";
        lastMessage = `AI provider rejected request (HTTP ${response.status}).`;
        break;
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const promptTokens = Math.max(0, Number(payload.usage?.prompt_tokens ?? 0) || 0);
      const completionTokens = Math.max(0, Number(payload.usage?.completion_tokens ?? 0) || 0);
      totalPromptTokens += promptTokens;
      totalCompletionTokens += completionTokens;

      const rawContent = payload.choices?.[0]?.message?.content;
      if (typeof rawContent !== "string" || !rawContent.trim()) {
        lastErrorCode = "invalid_json";
        lastMessage = "AI provider returned empty content.";
        if (attempt < maxRetries) continue;
        break;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(stripMarkdownJsonFence(rawContent));
      } catch {
        lastErrorCode = "invalid_json";
        lastMessage = "AI provider returned malformed JSON.";
        if (attempt < maxRetries) continue;
        break;
      }

      const validation = options.validate(parsed);
      if (!validation.ok) {
        lastErrorCode = "validation_failed";
        lastMessage = `AI output failed schema validation: ${validation.error}`;
        if (attempt < maxRetries) continue;
        break;
      }

      const usage: StructuredAIUsage = {
        provider: "groq",
        task: options.task,
        model,
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        estimatedCostUsd: estimateModelCostUsd(model, totalPromptTokens, totalCompletionTokens),
        latencyMs: Date.now() - startedAt,
        attempts,
      };
      if (options.onUsage) {
        await options.onUsage(usage, true);
      }
      return { ok: true, data: validation.value, usage, rawContent };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === "TimeoutError";
      lastErrorCode = isTimeout ? "timeout" : "provider_error";
      lastMessage = isTimeout
        ? "AI provider request timed out."
        : "AI provider network request failed.";
      if (attempt < maxRetries) {
        await sleep(400 * 2 ** attempt);
        continue;
      }
    }
  }

  const finalUsage: StructuredAIUsage = {
    provider: "groq",
    task: options.task,
    model,
    promptTokens: totalPromptTokens,
    completionTokens: totalCompletionTokens,
    estimatedCostUsd: estimateModelCostUsd(model, totalPromptTokens, totalCompletionTokens),
    latencyMs: Date.now() - startedAt,
    attempts,
  };
  if (options.onUsage) {
    await options.onUsage(finalUsage, false, lastErrorCode);
  }

  // Automatic single fallback from fast tier to strong tier on malformed/schema-invalid output
  const strongModel = getSalesAgentGroqStrongModel();
  if (
    route.tier === "fast" &&
    !options.modelOverride &&
    strongModel !== model &&
    (lastErrorCode === "invalid_json" || lastErrorCode === "validation_failed")
  ) {
    return callStructuredAI({
      ...options,
      modelOverride: strongModel,
      maxRetries: 1,
    });
  }

  return { ok: false, errorCode: lastErrorCode, message: lastMessage, usage: finalUsage };
}
