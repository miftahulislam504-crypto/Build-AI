import assert from "node:assert/strict";
import { test } from "node:test";
import type { GeminiConfig } from "../ai/gemini.ts";
import { adPlanGeminiConfig, adPlanLimits } from "./config.ts";

const BASE: GeminiConfig = { apiKey: "k", model: "chat-model", baseUrl: "https://example.test", thinkingLevel: "low", thinkingBudget: null };
const env = (values: Record<string, string>) => (name: string) => values[name];

test("without a Gemini key there is no model", () => {
  assert.equal(adPlanGeminiConfig(null, env({})), null);
});

test("by default the ad plan uses the chat model with high thinking", () => {
  const c = adPlanGeminiConfig(BASE, env({}));
  assert.equal(c?.model, "chat-model");
  assert.equal(c?.thinkingLevel, "high");
  assert.equal(c?.thinkingBudget, null);
  assert.equal(c?.apiKey, "k");
});

test("ADPLAN_MODEL and ADPLAN_THINKING_LEVEL override the chat settings", () => {
  const c = adPlanGeminiConfig(BASE, env({ ADPLAN_MODEL: " strong-model ", ADPLAN_THINKING_LEVEL: "medium" }));
  assert.equal(c?.model, "strong-model");
  assert.equal(c?.thinkingLevel, "medium");
});

test("a thinking budget (Gemini 2.5) means no thinking level is sent", () => {
  assert.deepEqual(
    [adPlanGeminiConfig({ ...BASE, thinkingBudget: 2048 }, env({}))?.thinkingBudget, adPlanGeminiConfig({ ...BASE, thinkingBudget: 2048 }, env({}))?.thinkingLevel],
    [2048, null],
  );
  const own = adPlanGeminiConfig(BASE, env({ ADPLAN_THINKING_BUDGET: "8000" }));
  assert.equal(own?.thinkingBudget, 8000);
  assert.equal(own?.thinkingLevel, null);
});

test("limits have defaults and ignore nonsense", () => {
  assert.deepEqual(adPlanLimits(env({})), { callTimeoutMs: 110_000, budgetMs: 130_000, maxOutputTokens: 16000 });
  assert.deepEqual(adPlanLimits(env({ ADPLAN_TIMEOUT_MS: "90000", ADPLAN_RUN_BUDGET_MS: "abc", ADPLAN_MAX_OUTPUT_TOKENS: "-5" })), { callTimeoutMs: 90_000, budgetMs: 130_000, maxOutputTokens: 16000 });
});
