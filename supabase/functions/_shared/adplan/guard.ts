// The checks every ad plan passes before the owner sees it (M11). The planner is told to stay with the facts;
// this is the second protection, the same idea as the output guard of the sales agent and the content guard.
//
// A plan fails when it: is not the JSON asked for, lacks a part or has too few or too many steps, has a
// budget split that does not add up to 100 percent, is in the wrong script, names an amount of taka that
// is not the budget or the price, writes a benchmark number (those come from the config table), writes a
// percentage or a number that is not in the facts, promises results, or contains a phone number, a link or a
// hashtag. The two ad copies face customers, so they get the content guard's checks: no stray numbers, no
// promise of free delivery, a guarantee, a warranty, a refund or a discount that the facts do not make.
// Emoji are removed silently when the shop does not use them.
import { bengaliShare, collectNumbers, extractNumberClaims, sameNumber, stripEmoji, toAsciiDigits } from "../ai/text.ts";
import { currencyAmounts, HASHTAG, LINK, oneLine, paragraphs, PERCENT, PROMISES } from "../content/guard.ts";
import { parseModelJson } from "../media/json.ts";
import type { AdCopy, BenchmarkRow, Budget, ChecklistItem, Guidance, KnowledgePack, PlanBody, PlanLanguage, ProductFacts, SplitItem, Targeting } from "./types.ts";

const LIMITS = {
  summary: 700,
  stepTitle: 120,
  stepDetail: 600,
  copyAngle: 120,
  copyHeadline: 120,
  copyText: 800,
  copyCta: 120,
  targetingText: 500,
  interest: 80,
  splitLabel: 100,
  splitNote: 300,
  guidance: 900,
  warning: 300,
};

export interface GuardInput {
  text: string;
  language: PlanLanguage;
  facts: ProductFacts;
  /** The owner's notes: numbers and claims in them count as facts. */
  notes: string;
  useEmoji: boolean;
  budget: Budget;
  /** The benchmark rows given to the writer (their numbers may appear in the plan's own table, not its text). */
  benchmarks: BenchmarkRow[];
  pack: KnowledgePack;
  /** The agent check's notes, which the writer was shown (they hold numbers). */
  agentNotes: string[];
  /** Days to an occasion that the writer was told. */
  allowedDays: number[];
  allowedYears: number[];
}

export interface GuardOutcome {
  plan: PlanBody | null;
  problems: string[];
}

// Things a plan must never promise, whatever the facts say.
const RESULT_PROMISE = /\bguarantee[ds]?\b|\broas\b|risk.?free|\bsure (?:sales|profit)\b|গ্যারান্টি|গ্যারাণ্টি|নিশ্চিত(?:ভাবে)?\s*(?:বিক্রি|লাভ|সেল)/iu;

// A benchmark word followed by an amount or a percentage: the numbers belong to the config table.
const BENCHMARK_NUMBER = /\b(?:cpm|cpc|ctr|cost per (?:message|click|conversation|result|thousand)|click.?through rate|click rate)\b[^.\n]{0,40}?(?:\u09f3\s*\d|\d\s*(?:%|tk\b|taka\b|\u099f\u09be\u0995\u09be)|\btk\.?\s*\d)/iu;

// "aged 18 to 45", "age 18-45", "18+": allowed without being in the facts.
const AGE_RANGE = /(?:\bages?d?\b|\bage group\b|বয়স)[^.\n]{0,20}?\d{2}\s*(?:\+|(?:-|\u2013|to|থেকে)\s*\d{2}\+?)?|\b\d{2}\s*(?:-|\u2013|to|থেকে)\s*\d{2}\s*(?:years|yrs|বছর)|\b\d{2}\+\s*(?:years|yrs|বছর)?/giu;

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function factsText(facts: ProductFacts, notes: string): string {
  return [facts.name, facts.category ?? "", facts.description ?? "", ...facts.features, ...facts.variants, facts.price === null ? "" : String(facts.price), notes].join("\n");
}

function readSteps(value: unknown, name: string, clean: (t: string) => string, problems: string[]): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  for (const raw of list(value)) {
    const o = obj(raw);
    const title = clean(oneLine(o["title"], LIMITS.stepTitle));
    const detail = clean(paragraphs(o["detail"], LIMITS.stepDetail));
    if (title !== "" && detail !== "") out.push({ title, detail });
  }
  if (out.length < 3) problems.push(`checklist.${name} needs at least three complete steps (a title and a detail).`);
  if (out.length > 8) problems.push(`checklist.${name} has too many steps. Keep it to eight at most.`);
  return out;
}

function readCopies(value: unknown, clean: (t: string) => string, problems: string[]): AdCopy[] {
  const out: AdCopy[] = [];
  for (const raw of list(value)) {
    const o = obj(raw);
    const copy: AdCopy = {
      angle: clean(oneLine(o["angle"], LIMITS.copyAngle)),
      headline: clean(oneLine(o["headline"], LIMITS.copyHeadline)),
      primary_text: clean(paragraphs(o["primary_text"], LIMITS.copyText)),
      cta: clean(oneLine(o["cta"], LIMITS.copyCta)),
    };
    if (copy.angle !== "" && copy.headline !== "" && copy.primary_text !== "" && copy.cta !== "") out.push(copy);
  }
  if (out.length !== 2) problems.push(`ad_copies must hold exactly two complete ad copies (angle, headline, primary_text, cta). It has ${out.length}.`);
  return out;
}

function readTargeting(value: unknown, clean: (t: string) => string, problems: string[]): Targeting {
  const o = obj(value);
  const t: Targeting = {
    location: clean(oneLine(o["location"], LIMITS.targetingText)),
    audience: clean(oneLine(o["audience"], LIMITS.targetingText)),
    interests: list(o["interests"]).map((i) => clean(oneLine(i, LIMITS.interest))).filter((i) => i !== "").slice(0, 6),
    notes: clean(paragraphs(o["notes"], LIMITS.targetingText)),
  };
  if (t.location === "" || t.audience === "") problems.push("targeting needs a location and an audience.");
  return t;
}

function readSplit(value: unknown, clean: (t: string) => string, problems: string[]): SplitItem[] {
  const out: SplitItem[] = [];
  let bad = false;
  for (const raw of list(value)) {
    const o = obj(raw);
    const percent = typeof o["percent"] === "number" ? o["percent"] : Number(o["percent"]);
    const label = clean(oneLine(o["label"], LIMITS.splitLabel));
    if (label === "" || !Number.isInteger(percent) || percent < 1 || percent > 100) {
      bad = true;
      continue;
    }
    out.push({ label, percent, note: clean(oneLine(o["note"], LIMITS.splitNote)) });
  }
  if (bad) problems.push("Every part of budget_split needs a label and a whole-number percent from 1 to 100.");
  if (out.length < 2 || out.length > 6) problems.push(`budget_split must have three to five parts. It has ${out.length}.`);
  const sum = out.reduce((a, b) => a + b.percent, 0);
  if (out.length > 0 && !bad && sum !== 100) problems.push(`The percents in budget_split add up to ${sum}. They must add up to exactly 100.`);
  return out;
}

function readGuidance(value: unknown, clean: (t: string) => string, problems: string[]): Guidance {
  const o = obj(value);
  const g: Guidance = {
    advantage_plus: clean(paragraphs(o["advantage_plus"], LIMITS.guidance)),
    pixel: clean(paragraphs(o["pixel"], LIMITS.guidance)),
    reels: clean(paragraphs(o["reels"], LIMITS.guidance)),
  };
  const missing = (["advantage_plus", "pixel", "reels"] as const).filter((k) => g[k] === "");
  if (missing.length > 0) problems.push(`guidance is missing: ${missing.join(", ")}.`);
  return g;
}

function planText(plan: PlanBody): string {
  return [
    plan.summary,
    ...Object.values(plan.checklist).flatMap((steps) => steps.flatMap((s) => [s.title, s.detail])),
    plan.targeting.location,
    plan.targeting.audience,
    ...plan.targeting.interests,
    plan.targeting.notes,
    ...plan.budget_split.flatMap((s) => [s.label, s.note]),
    plan.guidance.advantage_plus,
    plan.guidance.pixel,
    plan.guidance.reels,
    ...plan.watch_out,
  ].join("\n");
}

function copyText(copy: AdCopy): string {
  return [copy.angle, copy.headline, copy.primary_text, copy.cta].join("\n");
}

export function checkPlan(input: GuardInput): GuardOutcome {
  const problems: string[] = [];
  const parsed = parseModelJson(input.text);
  if (!parsed) return { plan: null, problems: ["The answer must be one JSON object."] };

  const clean = (text: string) => (input.useEmoji ? text : stripEmoji(text));
  const checklistRaw = obj(parsed["checklist"]);

  const plan: PlanBody = {
    summary: clean(paragraphs(parsed["summary"], LIMITS.summary)),
    checklist: {
      day1: readSteps(checklistRaw["day1"], "day1", clean, problems),
      days2_7: readSteps(checklistRaw["days2_7"], "days2_7", clean, problems),
      day7_plus: readSteps(checklistRaw["day7_plus"], "day7_plus", clean, problems),
    },
    ad_copies: readCopies(parsed["ad_copies"], clean, problems),
    targeting: readTargeting(parsed["targeting"], clean, problems),
    budget_split: readSplit(parsed["budget_split"], clean, problems),
    guidance: readGuidance(parsed["guidance"], clean, problems),
    watch_out: list(parsed["watch_out"]).map((w) => clean(oneLine(w, LIMITS.warning))).filter((w) => w !== "").slice(0, 5),
  };
  if (plan.summary === "") problems.push("summary is missing.");

  // The shape comes first: the text checks below only make sense on a complete plan.
  if (problems.length > 0) return { plan: null, problems };

  // --- the plan's own text ---------------------------------------------------------------------
  const text = planText(plan);
  const ascii = toAsciiDigits(text);

  const { share, letters } = bengaliShare(text);
  if (letters >= 40) {
    if (input.language === "bn" && share < 0.4) problems.push("The plan text must be written in Bengali script (except the ad copies' fields, which are always Bengali).");
    if (input.language === "en" && share > 0.1) problems.push("The plan text must be in English, with no Bengali script.");
  }

  // Numbers the plan may use: facts, the budget, the days of the plan, the split's own percents, the
  // numbers in the knowledge pack and the agent check, benchmark values (they may be named in the table
  // but not in text: see BENCHMARK_NUMBER), years and days to an occasion.
  const known = collectNumbers(factsText(input.facts, input.notes));
  if (input.facts.price !== null) known.numbers.add(input.facts.price);
  for (const n of [input.budget.daily, input.budget.total, input.budget.days]) known.numbers.add(n);
  for (let d = 1; d <= input.budget.days; d++) known.numbers.add(d);
  for (const s of plan.budget_split) known.numbers.add(s.percent);
  for (const section of Object.values(input.pack.sections)) for (const n of collectNumbers(section).numbers) known.numbers.add(n);
  for (const note of input.agentNotes) for (const n of collectNumbers(note).numbers) known.numbers.add(n);
  for (const b of input.benchmarks) {
    known.numbers.add(b.low);
    known.numbers.add(b.high);
  }
  for (const y of input.allowedYears) known.numbers.add(y);
  for (const d of input.allowedDays) known.numbers.add(d);

  const withoutAges = ascii.replace(AGE_RANGE, " ");
  const claims = extractNumberClaims(withoutAges);
  const stray = [...claims.large, ...claims.counts].filter((n) => ![...known.numbers].some((k) => sameNumber(k, n)));
  if (stray.length > 0) problems.push(`The plan contains numbers that are not in the facts: ${[...new Set(stray)].join(", ")}. Remove them or use only the numbers you were given.`);

  const moneyAllowed = [input.budget.daily, input.budget.total, ...(input.facts.price === null ? [] : [input.facts.price])];
  const strayMoney = currencyAmounts(withoutAges).filter((n) => !moneyAllowed.some((k) => sameNumber(k, n)));
  if (strayMoney.length > 0) {
    problems.push(`The plan names amounts of taka that are not the budget or the price: ${[...new Set(strayMoney)].join(", ")}. Use only the daily budget, the total budget and the price, and describe the split with percents.`);
  }

  if (BENCHMARK_NUMBER.test(withoutAges)) problems.push("The plan writes benchmark numbers (cost per click, cost per message, click rate or similar). Remove them: the app shows the benchmark table.");

  for (const match of withoutAges.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:%|percent\b|\u09b6\u09a4\u09be\u0982\u09b6)/giu)) {
    const n = Number((match[1] ?? "").replace(/,/g, ""));
    if (Number.isFinite(n) && ![...known.numbers].some((k) => sameNumber(k, n))) problems.push(`The plan mentions ${n} percent, which is not in the facts. Remove it.`);
  }

  if (claims.phones.length > 0) problems.push("The plan contains a phone number. Remove it.");
  if (LINK.test(text)) problems.push("The plan contains a link or web address. Remove it.");
  if (HASHTAG.test(text)) problems.push("The plan contains a hashtag. Remove it.");
  if (RESULT_PROMISE.test(text) && !RESULT_PROMISE.test(factsText(input.facts, input.notes))) problems.push("The plan promises a result (guaranteed sales, profit or return). Remove it: say what to watch and do instead.");

  // --- the two ad copies (they face customers) --------------------------------------------------
  const factsPlain = factsText(input.facts, input.notes);
  const copyKnown = collectNumbers(factsPlain);
  if (input.facts.price !== null) copyKnown.numbers.add(input.facts.price);
  for (const y of input.allowedYears) copyKnown.numbers.add(y);
  for (const d of input.allowedDays) copyKnown.numbers.add(d);

  plan.ad_copies.forEach((copy, index) => {
    const tag = `Ad copy ${index + 1}`;
    const t = copyText(copy);
    const bn = bengaliShare(t);
    if (bn.letters >= 20 && bn.share < 0.6) problems.push(`${tag} must be written in Bengali script.`);

    const c = extractNumberClaims(t);
    const cStray = [...c.large, ...c.counts].filter((n) => ![...copyKnown.numbers].some((k) => sameNumber(k, n)));
    if (cStray.length > 0) problems.push(`${tag} contains numbers that are not in the product facts: ${[...new Set(cStray)].join(", ")}. Remove them.`);
    const cMoney = currencyAmounts(t).filter((n) => ![...copyKnown.numbers].some((k) => sameNumber(k, n)));
    if (cMoney.length > 0) problems.push(`${tag} names a price that is not the shop's price: ${[...new Set(cMoney)].join(", ")} taka. Use only the price in the facts, or no price.`);
    if (c.phones.length > 0) problems.push(`${tag} contains a phone number. Remove it.`);
    if (LINK.test(t)) problems.push(`${tag} contains a link or web address. Remove it.`);
    if (HASHTAG.test(t)) problems.push(`${tag} contains a hashtag. Remove it.`);
    if (PERCENT.test(toAsciiDigits(t)) && !PERCENT.test(toAsciiDigits(factsPlain))) problems.push(`${tag} mentions a percentage that is not in the facts. Remove it.`);
    for (const promise of PROMISES) {
      if (promise.pattern.test(t) && !promise.pattern.test(factsPlain)) problems.push(`${tag} promises ${promise.label}, which is not in the facts. Remove it.`);
    }
    if (RESULT_PROMISE.test(t) && !RESULT_PROMISE.test(factsPlain)) problems.push(`${tag} promises a result. Remove it.`);
  });

  if (problems.length > 0) return { plan: null, problems };
  return { plan, problems: [] };
}
