import assert from "node:assert/strict";
import { test } from "node:test";
import { rollingSummary, type SummaryStore } from "./ai/summary.ts";
import type { LlmProvider } from "./ai/types.ts";
import { checkBudget } from "./billing/budget_alert.ts";

test("old messages are summarised only once a batch has built up", async () => {
  let count = 3;
  let saved = "";
  const store: SummaryStore = {
    load: async () => ({ summary: null, upto: null }),
    older: async () => Array.from({ length: count }, () => ({ role: "customer", text: "hi", created_at: "2026-12-01" })),
    save: async (_id, s) => void (saved = s),
  };
  const llm = { model: "m", generate: async () => ({ text: "wants a saree", blocked: null }) } as unknown as LlmProvider;
  assert.equal(await rollingSummary(store, llm, "c", 24), null);
  count = 12;
  assert.equal(await rollingSummary(store, llm, "c", 24), "wants a saree");
  assert.equal(saved, "wants a saree");
});

test("a budget alert is sent once per level", async () => {
  const seen = new Set<string>();
  const deps = {
    budget: 100,
    now: () => new Date("2026-12-17T00:00:00Z"),
    tokensSince: async () => 85,
    claim: async (k: string) => !seen.has(k) && !!seen.add(k),
    release: async (k: string) => void seen.delete(k),
    send: async () => true,
  };
  assert.equal(await checkBudget(deps), "sent");
  assert.equal(await checkBudget(deps), "ok");
});
