import assert from "node:assert/strict";
import { test } from "node:test";
import { allocate, expectationFor, normalizeBudget, pickBenchmarks, splitAmounts } from "./budget.ts";
import { BENCHMARKS, BUDGET, SETTINGS } from "./testing/fixtures.ts";

const ok = (raw: unknown) => {
  const r = normalizeBudget(raw, SETTINGS);
  assert.equal(r.ok, true, r.ok ? "" : r.error);
  return r.ok ? r.budget : BUDGET;
};
const error = (raw: unknown) => {
  const r = normalizeBudget(raw, SETTINGS);
  assert.equal(r.ok, false);
  return r.ok ? "" : r.error;
};

test("a daily budget gives the total", () => {
  assert.deepEqual(ok({ mode: "daily", amount: 500, days: 14 }), { mode: "daily", daily: 500, total: 7000, days: 14 });
});

test("a total budget gives the daily amount (rounded) and keeps the total", () => {
  assert.deepEqual(ok({ mode: "total", amount: 7000, days: 14 }), { mode: "total", daily: 500, total: 7000, days: 14 });
  assert.deepEqual(ok({ mode: "total", amount: 1000, days: 7 }), { mode: "total", daily: 143, total: 1000, days: 7 });
});

test("numbers typed as text are accepted, decimals are not", () => {
  assert.equal(ok({ mode: "daily", amount: "300", days: "10" }).total, 3000);
  assert.match(error({ mode: "daily", amount: 300.5, days: 10 }), /whole number/);
  assert.match(error({ mode: "daily", amount: 0, days: 10 }), /whole number/);
});

test("the days must be inside the limits", () => {
  assert.match(error({ mode: "daily", amount: 500, days: 6 }), /7 to 30 days/);
  assert.match(error({ mode: "daily", amount: 500, days: 31 }), /7 to 30 days/);
  assert.match(error({ mode: "daily", amount: 500 }), /7 to 30 days/);
});

test("a budget below the floor or above the maximum is refused", () => {
  assert.match(error({ mode: "daily", amount: 99, days: 10 }), /at least .*100 a day/);
  assert.match(error({ mode: "total", amount: 600, days: 10 }), /at least/);
  assert.match(error({ mode: "daily", amount: 50_000, days: 30 }), /too big/);
});

test("the mode and the object are checked", () => {
  assert.match(error({ mode: "weekly", amount: 500, days: 10 }), /daily budget or a total/);
  assert.match(error(null), /Enter your budget/);
});

test("allocate: the amounts always add up to the total, whatever the percents", () => {
  assert.deepEqual(allocate(7000, [40, 40, 20]), [2800, 2800, 1400]);
  for (const total of [1, 7, 100, 999, 1001, 7001, 123457]) {
    for (const percents of [[34, 33, 33], [50, 25, 25], [10, 10, 80], [33, 33, 34], [1, 99], [20, 20, 20, 20, 20], [17, 17, 17, 17, 16, 16]]) {
      const amounts = allocate(total, percents);
      assert.equal(amounts.reduce((a, b) => a + b, 0), total);
      amounts.forEach((a, i) => assert.ok(Math.abs(a - (total * (percents[i] ?? 0)) / 100) < 1, `${total} ${percents} -> ${amounts}`));
    }
  }
});

test("splitAmounts gives the total and the per-day amount of every part", () => {
  const out = splitAmounts(
    [
      { label: "A", percent: 40, note: "" },
      { label: "B", percent: 40, note: "" },
      { label: "C", percent: 20, note: "" },
    ],
    BUDGET,
  );
  assert.deepEqual(out.map((o) => o.amount_total), [2800, 2800, 1400]);
  assert.deepEqual(out.map((o) => o.amount_per_day), [200, 200, 100]);
});

test("pickBenchmarks takes the metrics of the goal; a category row wins over the all row", () => {
  assert.deepEqual(pickBenchmarks(BENCHMARKS, "messages_whatsapp", null).map((b) => b.metric), ["cost_per_message", "cpm"]);
  assert.deepEqual(pickBenchmarks(BENCHMARKS, "traffic", null).map((b) => b.metric), ["cpc", "ctr", "cpm"]);
  assert.deepEqual(pickBenchmarks(BENCHMARKS, "awareness", null).map((b) => b.metric), ["cpm", "ctr"]);
  const withFashion = [...BENCHMARKS, { metric: "cpm" as const, category: "fashion", low: 80, high: 300, unit: "bdt" as const, basis: "measured" as const, note: "" }];
  const cpm = pickBenchmarks(withFashion, "awareness", "fashion").find((b) => b.metric === "cpm");
  assert.equal(cpm?.low, 80);
  assert.equal(cpm?.basis, "measured");
  assert.equal(pickBenchmarks(withFashion, "awareness", "food").find((b) => b.metric === "cpm")?.low, 60);
  assert.deepEqual(pickBenchmarks([], "sales", null), []);
});

test("expectationFor: conversations, clicks, views; none without a benchmark", () => {
  const rows = pickBenchmarks(BENCHMARKS, "messages_whatsapp", null);
  assert.deepEqual(expectationFor("messages_whatsapp", 7000, rows), { unit: "conversations", low: 140, high: 700 });
  assert.deepEqual(expectationFor("traffic", 7000, pickBenchmarks(BENCHMARKS, "traffic", null)), { unit: "clicks", low: 583, high: 2333 });
  assert.deepEqual(expectationFor("awareness", 7000, pickBenchmarks(BENCHMARKS, "awareness", null)), { unit: "impressions", low: 28000, high: 116666 });
  assert.equal(expectationFor("messages_messenger", 7000, []), null);
  assert.equal(expectationFor("traffic", 7000, [{ metric: "cpc", low: 0, high: 5, unit: "bdt", basis: "placeholder", note: "" }]), null);
});
