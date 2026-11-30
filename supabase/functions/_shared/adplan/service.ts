// The Ad Plan Generator (M11): one plan per credit, written by a background job.
//
//   start():  1. check the request (nothing is spent if it is wrong). 2. find the product facts and the
//             knowledge pack. 3. take one credit, in one step that two requests cannot both win, and open
//             a "running" plan. 4. answer at once with the plan's id; the job runs after the answer.
//   the job:  gathers the benchmarks, the occasions and (for chat goals) the state of the agent, asks the
//             strongest model for a plan, checks it with the guard, gives it one second try with the
//             problems listed, adds the numbers that come from code (exact amounts, benchmark ranges, what
//             to expect, the agent check) and saves it. A plan that cannot be made gives its credit back.
//   status(): credits and limits for the form; also cleans up lost jobs.
//
// Nothing here reads a cost price: the only item fields used are name, category, description, price and the
// variant names (the Content Generator's reader).
import type { LlmProvider } from "../ai/types.ts";
import { CATEGORY_KEYS } from "../content/chips.ts";
import { activeSeasons, dhakaFixed, gregorianFromFixed } from "../content/seasons.ts";
import { buildRetry } from "../content/prompt.ts";
import { agentCheck } from "./agent.ts";
import { expectationFor, normalizeBudget, pickBenchmarks, splitAmounts } from "./budget.ts";
import { checkPlan } from "./guard.ts";
import type { AdPlanEvent } from "./notify.ts";
import { buildSystem, buildUser } from "./prompt.ts";
import {
  AD_GOALS,
  DIVISIONS,
  PLAN_LANGUAGES,
  isMessagesGoal,
  type AdGoal,
  type AdPlanDb,
  type AdPlanInput,
  type AdPlanSettings,
  type Budget,
  type CreditStatus,
  type Division,
  type KnowledgePack,
  type PlanLanguage,
  type PlanResult,
  type ProductFacts,
  type ProductInput,
  type ShopStyle,
} from "./types.ts";

export const DEFAULT_MAX_OUTPUT_TOKENS = 16000;
/** A job that has used more than this must not start a second try. */
export const DEFAULT_BUDGET_MS = 130_000;

export interface AdPlanDeps {
  db: AdPlanDb;
  /** The strongest model, with deep reasoning. null when the AI service is not set up. */
  llm: LlmProvider | null;
  now: () => Date;
  /** Tells the owner the plan is ready or failed. Never throws. */
  notify?: (event: AdPlanEvent) => Promise<unknown>;
  maxOutputTokens?: number;
  /** How long a job may run before it must not try again. */
  budgetMs?: number;
}

export type ErrorCode = "bad_request" | "not_configured" | "no_shop" | "not_found" | "limit" | "busy";

export interface Refusal {
  ok: false;
  code: ErrorCode;
  error: string;
  credits?: CreditStatus;
}

export interface Started {
  ok: true;
  id: string;
  status: "running";
  credits: CreditStatus;
}

export interface StartOutcome {
  answer: Started | Refusal;
  /** Run this after the answer is sent (EdgeRuntime.waitUntil). null when nothing was started. */
  job: (() => Promise<void>) | null;
}

function refuse(code: ErrorCode, error: string, credits?: CreditStatus): Refusal {
  return credits ? { ok: false, code, error, credits } : { ok: false, code, error };
}

export function creditStatus(used: number, limit: number): CreditStatus {
  return { used, limit, left: Math.max(limit - used, 0) };
}

// --- the request ---------------------------------------------------------------------------------

function text(value: unknown, max: number): string {
  // deno-lint-ignore no-control-regex
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/\r\n?/g, "\n").trim().slice(0, max) : "";
}

function priceOrNull(value: unknown): number | null | "bad" {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 10_000_000 ? n : "bad";
}

export type ParsedStart = { ok: true; input: AdPlanInput; budget: Budget } | { ok: false; error: string };

export function parseStart(raw: unknown, settings: AdPlanSettings): ParsedStart {
  if (!raw || typeof raw !== "object") return { ok: false, error: "The request is not valid." };
  const body = raw as Record<string, unknown>;

  const goal = body["goal"];
  if (typeof goal !== "string" || !(AD_GOALS as readonly string[]).includes(goal)) return { ok: false, error: "Choose what the ads are for." };
  const language = body["language"];
  if (typeof language !== "string" || !(PLAN_LANGUAGES as readonly string[]).includes(language)) return { ok: false, error: "Choose the language of the plan." };

  const categoryRaw = text(body["category"], 30).toLowerCase();
  let category: string | null = null;
  if (categoryRaw !== "" && categoryRaw !== "other") {
    if (!CATEGORY_KEYS.includes(categoryRaw)) return { ok: false, error: "Choose a category from the list." };
    category = categoryRaw;
  }

  const productRaw = body["product"];
  if (!productRaw || typeof productRaw !== "object") return { ok: false, error: "Choose the product to advertise." };
  const p = productRaw as Record<string, unknown>;
  let product: ProductInput;
  if (p["type"] === "item") {
    const itemId = text(p["item_id"], 64);
    if (!/^[0-9a-f-]{36}$/i.test(itemId)) return { ok: false, error: "Choose a product from your inventory." };
    product = { type: "item", itemId };
  } else if (p["type"] === "manual") {
    const name = text(p["name"], 120);
    if (name === "") return { ok: false, error: "Write the name of the product." };
    const price = priceOrNull(p["price"]);
    if (price === "bad") return { ok: false, error: "The price must be a whole number of taka." };
    product = { type: "manual", name, about: text(p["about"], 600), price };
  } else {
    return { ok: false, error: "Choose the product to advertise." };
  }

  const areaRaw = body["area"] && typeof body["area"] === "object" ? (body["area"] as Record<string, unknown>) : {};
  const divisions: Division[] = [];
  for (const d of Array.isArray(areaRaw["divisions"]) ? areaRaw["divisions"] : []) {
    const key = text(d, 20).toLowerCase();
    if (key === "all") continue;
    if (!(DIVISIONS as readonly string[]).includes(key)) return { ok: false, error: "Choose the area from the list." };
    if (!divisions.includes(key as Division)) divisions.push(key as Division);
  }
  const area = { divisions: divisions.length === DIVISIONS.length ? [] : divisions, districts: text(areaRaw["districts"], 200) };

  const checked = normalizeBudget(body["budget"], settings);
  if (!checked.ok) return { ok: false, error: checked.error };
  const budgetRaw = body["budget"] as Record<string, unknown>;

  const input: AdPlanInput = {
    goal: goal as AdGoal,
    language: language as PlanLanguage,
    category,
    product,
    notes: text(body["notes"], 600),
    area,
    budget: { mode: checked.budget.mode, amount: Number(budgetRaw["amount"]), days: checked.budget.days },
  };
  return { ok: true, input, budget: checked.budget };
}

/** What is stored in ad_plans.input: the owner's choices, nothing else. */
export function inputToJson(input: AdPlanInput): Record<string, unknown> {
  return {
    goal: input.goal,
    language: input.language,
    category: input.category,
    product: input.product.type === "item" ? { type: "item", item_id: input.product.itemId } : { type: "manual", name: input.product.name, about: input.product.about, price: input.product.price },
    notes: input.notes,
    area: { divisions: input.area.divisions, districts: input.area.districts },
    budget: input.budget,
  };
}

// --- start ---------------------------------------------------------------------------------------

export async function start(deps: AdPlanDeps, shopId: string, raw: unknown): Promise<StartOutcome> {
  const none = (answer: Refusal): StartOutcome => ({ answer, job: null });

  const settings = await deps.db.getSettings();
  const parsed = parseStart(raw, settings);
  if (!parsed.ok) return none(refuse("bad_request", parsed.error));
  const { input, budget } = parsed;

  if (!deps.llm) return none(refuse("not_configured", "The AI service is not set up on the server yet."));
  const shop = await deps.db.getShopStyle(shopId);
  if (!shop) return none(refuse("no_shop", "Create your shop first."));

  let facts: ProductFacts | null;
  if (input.product.type === "item") {
    facts = await deps.db.getItemFacts(shopId, input.product.itemId);
    if (!facts) return none(refuse("not_found", "That product was not found in your inventory."));
  } else {
    facts = { name: input.product.name, category: null, description: input.product.about === "" ? null : input.product.about, features: [], price: input.product.price, variants: [] };
  }

  // The plan is written from the knowledge pack. Without one it would fall back on old memory of Ads Manager.
  const pack = await deps.db.getPack();
  if (!pack || Object.keys(pack.sections).length === 0) return none(refuse("not_configured", "The ad knowledge pack is not published on the server yet."));

  const reserved = await deps.db.reserve(shopId, { title: facts.name, goal: input.goal, language: input.language, input: inputToJson(input) });
  if (!reserved.ok) {
    const credits = creditStatus(reserved.used, reserved.limit);
    if (reserved.reason === "no_shop") return none(refuse("no_shop", "Create your shop first."));
    if (reserved.reason === "busy") return none(refuse("busy", "An ad plan is still being written. It takes a minute or two. Wait for it to finish.", credits));
    if (reserved.limit === 0) return none(refuse("limit", "Your plan has no ad plans yet.", credits));
    return none(refuse("limit", `You have used all ${reserved.limit} ad plans this month. They start again on the 1st.`, credits));
  }

  const ctx: JobContext = { planId: reserved.id, shopId, shop, input, budget, facts, pack, settings, llm: deps.llm };
  return {
    answer: { ok: true, id: reserved.id, status: "running", credits: creditStatus(reserved.used, reserved.limit) },
    job: () => runJob(deps, ctx),
  };
}

// --- the job -------------------------------------------------------------------------------------

interface JobContext {
  planId: string;
  shopId: string;
  shop: ShopStyle;
  input: AdPlanInput;
  budget: Budget;
  facts: ProductFacts;
  pack: KnowledgePack;
  settings: AdPlanSettings;
  llm: LlmProvider;
}

/** Never rejects: whatever happens, the plan ends as done or failed. */
export async function runJob(deps: AdPlanDeps, ctx: JobContext): Promise<void> {
  const startedAt = deps.now().getTime();
  const budgetMs = deps.budgetMs ?? DEFAULT_BUDGET_MS;

  const tell = async (ok: boolean): Promise<void> => {
    if (!deps.notify) return;
    try {
      await deps.notify({ shopId: ctx.shopId, title: ctx.facts.name, ok });
    } catch {
      // An email problem must not change the outcome.
    }
  };
  const fail = async (reason: string): Promise<void> => {
    try {
      await deps.db.fail(ctx.planId, reason);
    } catch {
      // The plan stays "running" until the clean-up fails it and gives the credit back.
      return;
    }
    await tell(false);
  };

  try {
    const { input, budget, facts, shop, pack } = ctx;
    const now = deps.now();

    const [benchRows, seasonRows, agentInfo] = await Promise.all([
      deps.db.getBenchmarks().catch(() => []),
      deps.db.getSeasons().catch(() => []),
      isMessagesGoal(input.goal) ? deps.db.getAgentInfo(ctx.shopId) : Promise.resolve(null),
    ]);

    const category = input.category ?? (facts.category !== null && CATEGORY_KEYS.includes(facts.category.toLowerCase()) ? facts.category.toLowerCase() : null);
    const benchmarks = pickBenchmarks(benchRows, input.goal, category);
    const agent = agentInfo ? agentCheck(input.goal, budget, benchmarks, agentInfo, ctx.settings) : null;
    const seasons = activeSeasons(seasonRows, now);
    const year = gregorianFromFixed(dhakaFixed(now)).year;

    const system = buildSystem({ language: input.language, useEmoji: shop.useEmoji });
    const userPrompt = buildUser({ input, shop, facts, budget, benchmarks, pack, seasons, agent });
    const guard = {
      language: input.language,
      facts,
      notes: input.notes,
      useEmoji: shop.useEmoji,
      budget,
      benchmarks: benchRows.filter((r) => benchmarks.some((b) => b.metric === r.metric && (r.category === "all" || r.category === category))),
      pack,
      agentNotes: agent?.notes ?? [],
      allowedDays: seasons.map((s) => s.daysUntil),
      allowedYears: [year, year + 1],
    };

    let answer = "";
    let problems: string[] = [];
    let plan = null as ReturnType<typeof checkPlan>["plan"];
    let inputTokens = 0;
    let outputTokens = 0;
    let outOfTime = false;

    for (let attempt = 0; attempt < 2 && plan === null; attempt++) {
      if (attempt > 0) {
        // A second try can take as long as the first; do not start one that cannot finish in the budget.
        const used = deps.now().getTime() - startedAt;
        if (used * 2 > budgetMs) {
          outOfTime = true;
          break;
        }
      }
      const parts = attempt === 0 ? [{ text: userPrompt }] : [{ text: userPrompt }, { text: buildRetry(answer, problems) }];
      const response = await ctx.llm.generate({
        system,
        contents: [{ role: "user", parts }],
        maxOutputTokens: deps.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        temperature: 0.6,
        json: true,
      });
      inputTokens += response.usage.inputTokens;
      outputTokens += response.usage.outputTokens;
      if (response.blocked) {
        problems = ["The answer was blocked. Write a plain, practical ad plan for the product."];
        answer = "";
        continue;
      }
      answer = response.text;
      const checked = checkPlan({ ...guard, text: answer });
      if (checked.plan) plan = checked.plan;
      else problems = checked.problems;
    }

    if (plan === null) {
      await fail(outOfTime ? "timeout" : "unsafe");
      return;
    }

    const benchmarksOut = benchmarks;
    const result: PlanResult = {
      version: 1,
      goal: input.goal,
      language: input.language,
      budget,
      summary: plan.summary,
      checklist: plan.checklist,
      ad_copies: plan.ad_copies,
      targeting: plan.targeting,
      budget_split: splitAmounts(plan.budget_split, budget),
      guidance: plan.guidance,
      watch_out: plan.watch_out,
      benchmarks: benchmarksOut,
      expectation: expectationFor(input.goal, budget.total, benchmarksOut),
      agent,
      pack: { version: pack.version, as_of: pack.asOf },
      seasons: seasons.map((s) => ({ key: s.key, name_en: s.nameEn, name_bn: s.nameBn, phase: s.phase, days_until: s.daysUntil })),
    };

    const saved = await deps.db.finish(ctx.planId, { title: facts.name, result, model: ctx.llm.model, inputTokens, outputTokens, knowledgeVersion: pack.version });
    // Not saved means the plan was already failed as lost (and its credit given back): say nothing more.
    if (saved) await tell(true);
  } catch {
    await fail("ai_failed");
  }
}

// --- status --------------------------------------------------------------------------------------

export interface StatusAnswer {
  ok: true;
  configured: boolean;
  credits: CreditStatus;
  limits: { min_daily_budget: number; max_total_budget: number; min_days: number; max_days: number };
  pack: { version: number; as_of: string } | null;
}

export async function status(deps: AdPlanDeps, shopId: string): Promise<StatusAnswer | Refusal> {
  const shop = await deps.db.getShopStyle(shopId);
  if (!shop) return refuse("no_shop", "Create your shop first.");
  // A plan whose job was lost is failed here and its credit goes back, before the owner reads the credits.
  await deps.db.expireStale(shopId).catch(() => undefined);
  const [credits, settings, pack] = await Promise.all([deps.db.creditStatus(shopId), deps.db.getSettings(), deps.db.getPack().catch(() => null)]);
  return {
    ok: true,
    configured: deps.llm !== null,
    credits: creditStatus(credits.used, credits.limit),
    limits: { min_daily_budget: settings.minDailyBudgetBdt, max_total_budget: settings.maxTotalBudgetBdt, min_days: settings.minDays, max_days: settings.maxDays },
    pack: pack ? { version: pack.version, as_of: pack.asOf } : null,
  };
}
