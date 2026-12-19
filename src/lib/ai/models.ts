import {
  getSalesAgentGroqFastModel,
  getSalesAgentGroqStrongModel,
} from "@/lib/config/env";

export type AITaskType =
  | "planning"
  | "extraction"
  | "qualification"
  | "scoring"
  | "personalization"
  | "reply_classification";

export interface ModelRoutingDecision {
  provider: "groq";
  model: string;
  tier: "fast" | "strong";
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

/**
 * Separates economical models for routine structured tasks from stronger models
 * for complex reasoning, planning, and message personalisation.
 */
export function selectModelForTask(task: AITaskType): ModelRoutingDecision {
  const fastModel = getSalesAgentGroqFastModel();
  const strongModel = getSalesAgentGroqStrongModel();

  switch (task) {
    case "planning":
      return {
        provider: "groq",
        model: strongModel,
        tier: "strong",
        temperature: 0.1,
        maxTokens: 3200,
        timeoutMs: 35_000,
      };
    case "extraction":
      return {
        provider: "groq",
        model: fastModel,
        tier: "fast",
        temperature: 0.05,
        maxTokens: 2800,
        timeoutMs: 30_000,
      };
    case "qualification":
    case "scoring":
      return {
        provider: "groq",
        model: strongModel,
        tier: "strong",
        temperature: 0.1,
        maxTokens: 3500,
        timeoutMs: 35_000,
      };
    case "personalization":
      return {
        provider: "groq",
        model: strongModel,
        tier: "strong",
        temperature: 0.35,
        maxTokens: 3000,
        timeoutMs: 35_000,
      };
    case "reply_classification":
      return {
        provider: "groq",
        model: fastModel,
        tier: "fast",
        temperature: 0.05,
        maxTokens: 1600,
        timeoutMs: 25_000,
      };
  }
}
