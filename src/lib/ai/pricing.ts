/**
 * Published standard uncached token rates for Groq models (USD per 1M tokens).
 * Estimates are operational tracking figures, NOT billing records.
 * Unknown models explicitly return null.
 */
const MODEL_RATES_PER_MILLION: Readonly<Record<string, { input: number; output: number }>> =
  Object.freeze({
    "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
    "openai/gpt-oss-20b": { input: 0.1, output: 0.5 },
  });

export function estimateModelCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number | null {
  const rates = MODEL_RATES_PER_MILLION[model];
  if (!rates) return null;
  const inTok = Math.max(0, Number.isFinite(promptTokens) ? promptTokens : 0);
  const outTok = Math.max(0, Number.isFinite(completionTokens) ? completionTokens : 0);
  return Number(((inTok * rates.input + outTok * rates.output) / 1_000_000).toFixed(6));
}
