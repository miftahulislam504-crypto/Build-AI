// The checks every draft passes before the owner sees it (M10). The writer is told to stay with the facts;
// this is the second protection, the same idea as the output guard of the sales agent.
//
// A draft fails when it: is not the JSON asked for, lacks a field or a language, is in the wrong script,
// names a number, phone number or link that is not in the facts, or promises something (free delivery,
// guarantee, warranty, refund, a discount) that the facts do not. Emoji are removed silently when the
// shop does not use them. A hook over 125 characters is NOT a failure: the owner sees a counter.
import { parseModelJson } from "../media/json.ts";
import { bengaliShare, collectNumbers, extractNumberClaims, sameNumber, stripEmoji, toAsciiDigits } from "../ai/text.ts";
import type { ContentKind, ContentLanguage, ContentResult, ContentVersion, PinnedComment, ProductFacts, VersionLanguage } from "./types.ts";

export const HOOK_HARD_MAX = 300;

const LIMITS = { headline: 160, body: 3000, cta: 240, pinnedPart: 300 };

export interface GuardInput {
  text: string;
  kind: ContentKind;
  language: ContentLanguage;
  facts: ProductFacts;
  /** Owner's notes: numbers and claims in them count as facts. */
  notes: string;
  useEmoji: boolean;
  /** Days to an occasion that the writer was told. */
  allowedDays: number[];
  /** Years that may be written (this one and the next). */
  allowedYears: number[];
}

export interface GuardOutcome {
  result: ContentResult | null;
  problems: string[];
}

export const PROMISES: Array<{ label: string; pattern: RegExp }> = [
  { label: "free delivery", pattern: /free delivery|delivery is free|ফ্রি ডেলিভারি|ডেলিভারি ফ্রি|ডেলিভারি চার্জ ফ্রি|বিনামূল্যে ডেলিভারি/iu },
  { label: "a guarantee", pattern: /guarantee|গ্যারান্টি|গ্যারাণ্টি/iu },
  { label: "a warranty", pattern: /warranty|ওয়ারেন্টি|ওয়ারান্টি/iu },
  { label: "a refund or money back", pattern: /money.?back|refund|রিফান্ড|টাকা ফেরত/iu },
  { label: "a discount or offer", pattern: /\b(?:discount|on sale|special offer|offer price|sale price)\b|ডিসকাউন্ট|অফার|মূল্যছাড়|সেল প্রাইস|সেলে/iu },
];

/** An amount next to a currency word or sign, of any size (the number check alone skips small ones). */
export function currencyAmounts(text: string): number[] {
  const ascii = toAsciiDigits(text);
  const out: number[] = [];
  const pattern = /(?:[\u09f3]|\btk\.?|\bbdt\b)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:[\u09f3]|\u099f\u09be\u0995\u09be|\btaka\b|\btk\b|\bbdt\b)/giu;
  for (const m of ascii.matchAll(pattern)) {
    const n = Number((m[1] ?? m[2] ?? "").replace(/,/g, ""));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

export const PERCENT = /\d\s*%|%\s*\d|শতাংশ|পার্সেন্ট|\bpercent\b/iu;
export const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|xyz|shop|store|bd)\b/iu;
export const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/u;

export function oneLine(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Keeps line breaks and blank lines between paragraphs, tidies the rest. */
export function paragraphs(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

function allText(v: ContentVersion): string {
  return [v.hook ?? "", v.headline ?? "", v.body, v.cta, v.pinned.opener, v.pinned.how_to_order, v.pinned.question].join("\n");
}

function readVersion(raw: Record<string, unknown>, lang: VersionLanguage, kind: ContentKind, useEmoji: boolean, problems: string[]): ContentVersion | null {
  const clean = (text: string) => (useEmoji ? text : stripEmoji(text));
  const pinnedRaw = raw["pinned_comment"];
  const pinnedObj = pinnedRaw && typeof pinnedRaw === "object" && !Array.isArray(pinnedRaw) ? (pinnedRaw as Record<string, unknown>) : {};
  const pinned: PinnedComment = {
    opener: clean(oneLine(pinnedObj["opener"], LIMITS.pinnedPart)),
    how_to_order: clean(oneLine(pinnedObj["how_to_order"], LIMITS.pinnedPart)),
    question: clean(oneLine(pinnedObj["question"], LIMITS.pinnedPart)),
  };
  const version: ContentVersion = {
    lang,
    body: clean(paragraphs(raw["body"], LIMITS.body)),
    cta: clean(oneLine(raw["cta"], LIMITS.cta)),
    pinned,
  };

  const missing: string[] = [];
  if (kind === "short_post") {
    const hook = clean(oneLine(raw["hook"], HOOK_HARD_MAX + 1));
    if (hook === "") missing.push("hook");
    if (Array.from(hook).length > HOOK_HARD_MAX) problems.push(`The "${lang}" hook is far too long. Keep it to 125 characters.`);
    version.hook = hook;
  } else {
    const headline = clean(oneLine(raw["headline"], LIMITS.headline));
    if (headline === "") missing.push("headline");
    version.headline = headline;
  }
  if (version.body === "") missing.push("body");
  if (version.cta === "") missing.push("cta");
  for (const part of ["opener", "how_to_order", "question"] as const) if (pinned[part] === "") missing.push(`pinned_comment.${part}`);

  if (missing.length > 0) {
    problems.push(`The "${lang}" version is missing: ${missing.join(", ")}.`);
    return null;
  }
  return version;
}

function factsText(facts: ProductFacts, notes: string): string {
  return [facts.name, facts.category ?? "", facts.description ?? "", ...facts.features, ...facts.variants, facts.price === null ? "" : String(facts.price), notes].join("\n");
}

export function checkContent(input: GuardInput): GuardOutcome {
  const problems: string[] = [];
  const parsed = parseModelJson(input.text);
  const list = parsed?.["versions"];
  if (!Array.isArray(list)) return { result: null, problems: ["The answer must be one JSON object with a \"versions\" list."] };

  const wanted: VersionLanguage[] = input.language === "both" ? ["bn", "en"] : [input.language];
  const versions: ContentVersion[] = [];
  for (const lang of wanted) {
    const raw = list.find((v) => v && typeof v === "object" && (v as Record<string, unknown>)["lang"] === lang) as Record<string, unknown> | undefined;
    if (!raw) {
      problems.push(`The "${lang}" version is missing.`);
      continue;
    }
    const version = readVersion(raw, lang, input.kind, input.useEmoji, problems);
    if (version) versions.push(version);
  }
  if (versions.length !== wanted.length) return { result: null, problems };

  // Facts the writer may rely on: the product, the owner's notes, the price, years and days to an occasion.
  const known = collectNumbers(factsText(input.facts, input.notes));
  if (input.facts.price !== null) known.numbers.add(input.facts.price);
  for (const y of input.allowedYears) known.numbers.add(y);
  for (const d of input.allowedDays) known.numbers.add(d);
  const factsPlain = factsText(input.facts, input.notes);

  for (const v of versions) {
    const text = allText(v);
    const tag = `The "${v.lang}" version`;

    // Script
    const { share, letters } = bengaliShare(text);
    if (letters >= 20) {
      if (v.lang === "bn" && share < 0.6) problems.push(`${tag} must be written in Bengali script.`);
      if (v.lang === "en" && share > 0.1) problems.push(`${tag} must be in English, with no Bengali script.`);
    }

    // Numbers, phone numbers, links, hashtags
    const claims = extractNumberClaims(text);
    const stray = [...claims.large, ...claims.counts].filter((n) => ![...known.numbers].some((k) => sameNumber(k, n)));
    if (stray.length > 0) problems.push(`${tag} contains numbers that are not in the facts: ${[...new Set(stray)].join(", ")}. Remove them.`);
    const strayPrices = currencyAmounts(text).filter((n) => ![...known.numbers].some((k) => sameNumber(k, n)));
    if (strayPrices.length > 0) problems.push(`${tag} names a price that is not the shop's price: ${[...new Set(strayPrices)].join(", ")} taka. Use only the price in the facts, or no price.`);
    const strayPhones = claims.phones.filter((p) => !known.phones.has(p));
    if (strayPhones.length > 0) problems.push(`${tag} contains a phone number. Remove it.`);
    if (LINK.test(text)) problems.push(`${tag} contains a link or web address. Remove it.`);
    if (HASHTAG.test(text)) problems.push(`${tag} contains a hashtag. Remove it.`);

    // Promises the facts do not make
    if (PERCENT.test(toAsciiDigits(text)) && !PERCENT.test(toAsciiDigits(factsPlain))) problems.push(`${tag} mentions a percentage that is not in the facts. Remove it.`);
    for (const promise of PROMISES) {
      if (promise.pattern.test(text) && !promise.pattern.test(factsPlain)) problems.push(`${tag} promises ${promise.label}, which is not in the facts. Remove it.`);
    }
  }

  if (problems.length > 0) return { result: null, problems };
  return { result: { versions }, problems: [] };
}
