import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_AI_CONFIG, loadAiConfig } from "./config.ts";

test("a turn budget longer than the conversation lock is brought below it", () => {
  const config = loadAiConfig((name) => ({ AI_TURN_BUDGET_MS: "200000", AI_CLAIM_TTL_SECONDS: "120" })[name]);
  assert.ok(config.turnBudgetMs <= 100_000);
});

test("a turn budget below the lock is kept, and zero means the default", () => {
  assert.equal(loadAiConfig((name) => ({ AI_TURN_BUDGET_MS: "60000" })[name]).turnBudgetMs, 60_000);
  assert.equal(loadAiConfig((name) => ({ AI_TURN_BUDGET_MS: "0" })[name]).turnBudgetMs, DEFAULT_AI_CONFIG.turnBudgetMs);
});
