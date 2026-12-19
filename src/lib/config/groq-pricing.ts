/**
 * Standard, uncached token rates from https://console.groq.com/docs/model/openai/gpt-oss-120b
 * checked 19 December 2026. Estimates are not billing records.
 */
export function estimateGroqCostUsd(model: string, promptTokens: number, completionTokens: number): number | null {
  if (model !== "openai/gpt-oss-120b") return null;
  return Number(((promptTokens * 0.33 + completionTokens * 0.71) / 1_000_000).toFixed(6));
}
