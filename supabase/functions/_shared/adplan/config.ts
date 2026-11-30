// The strong model for ad plans (M11: deep reasoning, a stronger model than the chat uses). It starts
// from the chat model's settings and changes only what the ad plan needs, so one GEMINI_API_KEY serves both.
//
//   ADPLAN_MODEL               the model for ad plans (default: the same as GEMINI_MODEL)
//   ADPLAN_THINKING_LEVEL      Gemini 3 models: minimal, low, medium or high (default: high)
//   ADPLAN_THINKING_BUDGET     Gemini 2.5 models: thinking tokens (default: the chat setting)
//   ADPLAN_MAX_OUTPUT_TOKENS   the answer plus the thinking (default 16000)
//   ADPLAN_TIMEOUT_MS          the longest one model call may take (default 110000)
//   ADPLAN_RUN_BUDGET_MS       after this much time the job does not start a second try (default 130000)
import type { GeminiConfig } from "../ai/gemini.ts";
import { DEFAULT_BUDGET_MS, DEFAULT_MAX_OUTPUT_TOKENS } from "./service.ts";

export const DEFAULT_CALL_TIMEOUT_MS = 110_000;

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function adPlanGeminiConfig(base: GeminiConfig | null, get: (name: string) => string | undefined): GeminiConfig | null {
  if (!base) return null;
  const budgetRaw = get("ADPLAN_THINKING_BUDGET");
  const budget = Number(budgetRaw);
  const ownBudget = budgetRaw !== undefined && budgetRaw !== "" && Number.isFinite(budget) ? budget : null;
  const thinkingBudget = ownBudget ?? base.thinkingBudget;
  return {
    ...base,
    model: get("ADPLAN_MODEL")?.trim() || base.model,
    // A model takes a thinking level or a thinking budget, not both: a budget (Gemini 2.5) wins.
    thinkingBudget,
    thinkingLevel: thinkingBudget !== null ? null : get("ADPLAN_THINKING_LEVEL")?.trim() || "high",
  };
}

export function adPlanLimits(get: (name: string) => string | undefined): { callTimeoutMs: number; budgetMs: number; maxOutputTokens: number } {
  return {
    callTimeoutMs: positive(get("ADPLAN_TIMEOUT_MS"), DEFAULT_CALL_TIMEOUT_MS),
    budgetMs: positive(get("ADPLAN_RUN_BUDGET_MS"), DEFAULT_BUDGET_MS),
    maxOutputTokens: positive(get("ADPLAN_MAX_OUTPUT_TOKENS"), DEFAULT_MAX_OUTPUT_TOKENS),
  };
}
