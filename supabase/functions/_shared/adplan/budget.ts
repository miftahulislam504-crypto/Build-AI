// The numbers of an ad plan. All of them are worked out here, never by the model: the budget in whole taka,
// the split into exact amounts, the benchmark ranges and what the money can be expected to bring.
import type { AdGoal, AdPlanSettings, BenchmarkOut, BenchmarkMetric, BenchmarkRow, Budget, BudgetMode, Expectation, SplitItem, SplitOut } from "./types.ts";

export type BudgetCheck = { ok: true; budget: Budget } | { ok: false; error: string };

function wholeNumber(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isInteger(n) ? n : null;
}

/** Checks the owner's budget and works out the daily and the total amount in whole taka. */
export function normalizeBudget(raw: unknown, settings: AdPlanSettings): BudgetCheck {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Enter your budget." };
  const b = raw as Record<string, unknown>;
  const mode = b["mode"];
  if (mode !== "daily" && mode !== "total") return { ok: false, error: "Choose a daily budget or a total budget." };

  const amount = wholeNumber(b["amount"]);
  if (amount === null || amount < 1) return { ok: false, error: "The budget must be a whole number of taka." };
  const days = wholeNumber(b["days"]);
  if (days === null || days < settings.minDays || days > settings.maxDays) {
    return { ok: false, error: `Choose how long the ads run: ${settings.minDays} to ${settings.maxDays} days.` };
  }

  const daily = mode === "daily" ? amount : Math.round(amount / days);
  const total = mode === "daily" ? amount * days : amount;
  if (daily < settings.minDailyBudgetBdt) {
    return { ok: false, error: `The budget is too small. Plan for at least \u09F3${settings.minDailyBudgetBdt} a day.` };
  }
  if (total > settings.maxTotalBudgetBdt) {
    return { ok: false, error: `The total budget is too big. The most a plan can use is \u09F3${settings.maxTotalBudgetBdt}.` };
  }
  return { ok: true, budget: { mode: mode as BudgetMode, daily, total, days } };
}

/**
 * Turns percentages that add up to 100 into amounts that add up to the total exactly (whole taka). The
 * largest remainder gets the leftover taka first, so no amount is off by more than one taka.
 */
export function allocate(total: number, percents: number[]): number[] {
  const raw = percents.map((p) => (total * p) / 100);
  const floors = raw.map((r) => Math.floor(r));
  let left = total - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, rest: r - Math.floor(r) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] = (floors[i] ?? 0) + 1;
    left--;
  }
  return floors;
}

export function splitAmounts(items: SplitItem[], budget: Budget): SplitOut[] {
  const amounts = allocate(budget.total, items.map((i) => i.percent));
  return items.map((item, index) => {
    const total = amounts[index] ?? 0;
    return { ...item, amount_total: total, amount_per_day: Math.round(total / budget.days) };
  });
}

const METRICS_FOR_GOAL: Record<AdGoal, BenchmarkMetric[]> = {
  messages_whatsapp: ["cost_per_message", "cpm"],
  messages_messenger: ["cost_per_message", "cpm"],
  sales: ["cpc", "ctr", "cpm"],
  traffic: ["cpc", "ctr", "cpm"],
  awareness: ["cpm", "ctr"],
};

/** The benchmark rows that matter for the goal: the category's own row, else the 'all' row. */
export function pickBenchmarks(rows: BenchmarkRow[], goal: AdGoal, category: string | null): BenchmarkOut[] {
  const out: BenchmarkOut[] = [];
  for (const metric of METRICS_FOR_GOAL[goal]) {
    const row = (category ? rows.find((r) => r.metric === metric && r.category === category) : undefined) ?? rows.find((r) => r.metric === metric && r.category === "all");
    if (row) out.push({ metric, low: row.low, high: row.high, unit: row.unit, basis: row.basis, note: row.note });
  }
  return out;
}

function find(rows: BenchmarkOut[], metric: BenchmarkMetric): BenchmarkOut | undefined {
  return rows.find((r) => r.metric === metric);
}

/**
 * What the whole budget can be expected to bring, from the benchmark ranges (a range, never a promise).
 * Messages: chats started. Traffic and sales: link clicks. Awareness: views. A sales plan gets clicks only:
 * how many clicks turn into orders is not in any benchmark.
 */
export function expectationFor(goal: AdGoal, total: number, rows: BenchmarkOut[]): Expectation | null {
  const unitCost = (metric: BenchmarkMetric): BenchmarkOut | null => {
    const row = find(rows, metric);
    return row && row.low > 0 && row.high > 0 ? row : null;
  };
  if (goal === "messages_whatsapp" || goal === "messages_messenger") {
    const c = unitCost("cost_per_message");
    return c ? { unit: "conversations", low: Math.floor(total / c.high), high: Math.floor(total / c.low) } : null;
  }
  if (goal === "traffic" || goal === "sales") {
    const c = unitCost("cpc");
    return c ? { unit: "clicks", low: Math.floor(total / c.high), high: Math.floor(total / c.low) } : null;
  }
  const c = unitCost("cpm");
  return c ? { unit: "impressions", low: Math.floor((total / c.high) * 1000), high: Math.floor((total / c.low) * 1000) } : null;
}
