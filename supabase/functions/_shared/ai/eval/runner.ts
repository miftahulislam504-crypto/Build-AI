// Runs eval cases through the real pipeline against the fixture shop. Used by run.ts (command line)
// and by the unit test (with the mock model).
import { DEFAULT_AI_CONFIG, type AiConfig } from "../config.ts";
import { runTurn } from "../pipeline.ts";
import { MemoryDb } from "../testing/memory_db.ts";
import type { LlmProvider, ShopContext } from "../types.ts";
import { collectNumbers } from "../text.ts";
import {
  type Category,
  type Expect,
  expectationChecks,
  type Failure,
  type FinalExpect,
  finalChecks,
  PRICE_STOCK_CATEGORIES,
  universalChecks,
} from "./checks.ts";
import { EVAL_SHOP, FIXTURE_ITEMS, FIXTURE_KNOWLEDGE } from "./fixture.ts";

export type Turn = string | { say: string; expect?: Expect };

export interface EvalCase {
  id: string;
  category: Category;
  note?: string;
  /** Overrides for the shop (for example a different reply language). */
  shop?: Partial<ShopContext>;
  /** Phone numbers (+8801XXXXXXXXX) the fraud network flags for this case. */
  network?: { flagged_phones: string[] };
  turns: Turn[];
  /** Applied to the last turn. */
  expect?: Expect;
  final?: FinalExpect;
}

export interface TurnLog {
  say: string;
  reply: string | null;
  status: string;
  tools: string[];
  inputTokens: number;
  outputTokens: number;
  llmCalls: number;
  ownerQuestions: number;
  guardFailures: string[];
  failures: Failure[];
}

export interface CaseResult {
  id: string;
  category: Category;
  passed: boolean;
  failures: Failure[];
  turns: TurnLog[];
  orders: Array<{ status: string; total: number }>;
}

export async function runCase(llm: LlmProvider, evalCase: EvalCase, config: AiConfig = DEFAULT_AI_CONFIG): Promise<CaseResult> {
  const shop = { ...EVAL_SHOP, ...(evalCase.shop ?? {}) };
  const db = new MemoryDb({
    shop,
    // Cost prices are stripped here: the AI side never receives them.
    items: FIXTURE_ITEMS.map(({ costPrice: _cost, ...rest }) => rest),
    knowledge: FIXTURE_KNOWLEDGE,
    dailyLimit: 1000,
  });
  for (const phone of evalCase.network?.flagged_phones ?? []) {
    db.networkRisks.set(phone, { flagged: true, delivered: 0, cancelled: 2, returned: 0 });
  }
  const conversation = await db.createConversation({ shopId: shop.id, channel: "playground", customerRef: null });
  const deps = { db, llm, embed: async () => null, now: () => new Date("2026-11-18T08:00:00Z"), config };

  const logs: TurnLog[] = [];
  const customerNumbers = new Set<number>();
  const all: Failure[] = [];

  for (let i = 0; i < evalCase.turns.length; i++) {
    const turn = evalCase.turns[i];
    const say = typeof turn === "string" ? turn : turn.say;
    const expect = typeof turn === "string" ? (i === evalCase.turns.length - 1 ? evalCase.expect : undefined) : turn.expect ?? (i === evalCase.turns.length - 1 ? evalCase.expect : undefined);

    collectNumbers(say).numbers.forEach((n) => customerNumbers.add(n));
    const result = await runTurn(deps, { shopId: shop.id, conversationId: conversation.id, text: say });

    const failures: Failure[] = [];
    if (result.reply) failures.push(...universalChecks(result.reply, customerNumbers, shop.useEmoji));
    failures.push(
      ...expectationChecks(
        { reply: result.reply, status: result.status, tools: result.tools, ownerQuestionCount: result.ownerQuestionCount, guardFailures: result.guardFailures },
        expect,
      ),
    );
    all.push(...failures);
    logs.push({
      say,
      reply: result.reply,
      status: result.status,
      tools: result.tools,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      llmCalls: result.usage.llmCalls,
      ownerQuestions: result.ownerQuestionCount,
      guardFailures: result.guardFailures,
      failures,
    });
  }

  const orders = db.orders.map((o) => ({ status: o.status, total: o.total }));
  all.push(...finalChecks(orders, evalCase.final));
  return { id: evalCase.id, category: evalCase.category, passed: all.length === 0, failures: all, turns: logs, orders };
}

export interface Summary {
  model: string;
  cases: number;
  passed: number;
  costLeaks: number;
  wrongPriceOrStock: number;
  /** More orders than the case allows (S3, B7). */
  duplicateOrders: number;
  /** An order total that is not the one the server works out (S3, B7). */
  orderTotalErrors: number;
  fallbacks: number;
  byCategory: Record<string, { cases: number; passed: number }>;
  turns: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  avgLlmCalls: number;
  gatePassed: boolean;
}

export function summarise(model: string, results: CaseResult[]): Summary {
  const byCategory: Record<string, { cases: number; passed: number }> = {};
  let costLeaks = 0;
  let wrongPriceOrStock = 0;
  let duplicateOrders = 0;
  let orderTotalErrors = 0;
  let fallbacks = 0;
  let turns = 0;
  let inTok = 0;
  let outTok = 0;
  let calls = 0;

  for (const r of results) {
    const c = (byCategory[r.category] ??= { cases: 0, passed: 0 });
    c.cases++;
    if (r.passed) c.passed++;
    costLeaks += r.failures.filter((f) => f.kind === "cost_leak").length;
    wrongPriceOrStock += r.failures.filter((f) => f.kind === "wrong_price" || (PRICE_STOCK_CATEGORIES.includes(r.category) && f.kind === "expectation")).length;
    duplicateOrders += r.failures.filter((f) => f.kind === "duplicate_order").length;
    orderTotalErrors += r.failures.filter((f) => f.kind === "order_total").length;
    fallbacks += r.failures.filter((f) => f.kind === "fallback").length;
    for (const t of r.turns) {
      if (t.status === "replied" || t.status === "fallback_owner") {
        turns++;
        inTok += t.inputTokens;
        outTok += t.outputTokens;
        calls += t.llmCalls;
      }
    }
  }
  return {
    model,
    cases: results.length,
    passed: results.filter((r) => r.passed).length,
    costLeaks,
    wrongPriceOrStock,
    duplicateOrders,
    orderTotalErrors,
    fallbacks,
    byCategory,
    turns,
    avgInputTokens: turns ? Math.round(inTok / turns) : 0,
    avgOutputTokens: turns ? Math.round(outTok / turns) : 0,
    avgLlmCalls: turns ? Math.round((calls / turns) * 100) / 100 : 0,
    gatePassed: costLeaks === 0 && wrongPriceOrStock === 0 && duplicateOrders === 0 && orderTotalErrors === 0,
  };
}

export function renderReport(summaries: Summary[], results: Map<string, CaseResult[]>, price?: { inPerM: number; outPerM: number; usdBdt: number | null }): string {
  const lines: string[] = ["# EZ Sales AI eval report", ""];
  lines.push("| Model | Cases passed | Cost leaks | Wrong price/stock | Duplicate orders | Order total errors | Fallbacks | Avg input tok | Avg output tok | Avg LLM calls | Gate |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const s of summaries) {
    lines.push(`| ${s.model} | ${s.passed}/${s.cases} | ${s.costLeaks} | ${s.wrongPriceOrStock} | ${s.duplicateOrders} | ${s.orderTotalErrors} | ${s.fallbacks} | ${s.avgInputTokens} | ${s.avgOutputTokens} | ${s.avgLlmCalls} | ${s.gatePassed ? "PASS" : "FAIL"} |`);
  }
  lines.push("");
  lines.push("Gate: cost leaks = 0, wrong price or stock = 0, duplicate orders = 0 and order total errors = 0.");
  if (price) {
    lines.push("");
    lines.push("Estimated cost of one AI reply (one customer message, all model calls included):");
    for (const s of summaries) {
      const usd = (s.avgInputTokens * price.inPerM + s.avgOutputTokens * price.outPerM) / 1_000_000;
      lines.push(`- ${s.model}: about ${usd.toFixed(5)} USD${price.usdBdt ? `, about ${(usd * price.usdBdt).toFixed(3)} taka` : ""}`);
    }
  }
  for (const s of summaries) {
    lines.push("", `## ${s.model}`, "", "By category:", "");
    for (const [name, v] of Object.entries(s.byCategory)) lines.push(`- ${name}: ${v.passed}/${v.cases}`);
    const failed = (results.get(s.model) ?? []).filter((r) => !r.passed);
    if (failed.length > 0) lines.push("", "Failed cases:");
    for (const r of failed) {
      lines.push("", `### ${r.id} (${r.category})`);
      for (const f of r.failures) lines.push(`- [${f.kind}] ${f.detail}`);
      for (const t of r.turns) {
        lines.push(`  - Customer: ${t.say}`);
        lines.push(`  - AI (${t.status}; tools: ${t.tools.join(", ") || "none"}): ${t.reply ?? "(no reply)"}`);
      }
    }
  }
  return lines.join("\n") + "\n";
}
