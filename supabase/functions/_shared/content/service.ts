// The Content Generator (M10): one draft per credit.
//
//   1. Check the request. Find the product facts: an item of the shop, the owner's own words, or a
//      photo (the model reads the photo into a name and a few things it can see).
//   2. Take one credit (one step that two requests cannot both win). No credit left: stop here.
//   3. Write the draft with the model, check it with the guard, give it one second try with the
//      problems listed, and if it still fails give the credit back.
//   4. Save it in the history and answer with the draft and a hook counter.
//
// Nothing here reads a cost price: the only item fields used are name, category, description, price and
// the variant names.
import { SUPPORTED_IMAGE_MIMES, sniffMime } from "../media/fetch.ts";
import { jsonString, jsonStringList, parseModelJson } from "../media/json.ts";
import type { LlmProvider } from "../ai/types.ts";
import { CATEGORIES, chipsFor, chipsPrompt, CHIPS_SYSTEM, parseChips } from "./chips.ts";
import { checkContent } from "./guard.ts";
import { checkHook, type HookCheck } from "./hook.ts";
import { buildRetry, buildSystem, buildUser, houseStyleFor, PHOTO_SYSTEM } from "./prompt.ts";
import { activeSeasons, dhakaFixed, gregorianFromFixed, type ActiveSeason } from "./seasons.ts";
import {
  CONTENT_KINDS,
  CONTENT_LANGUAGES,
  type ContentDb,
  type ContentVersion,
  type CreditStatus,
  type GenerateInput,
  type ProductFacts,
  type SampleChip,
  type SourceInput,
} from "./types.ts";

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_OUTPUT_TOKENS = 3500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ContentDeps {
  db: ContentDb;
  /** null when GEMINI_API_KEY is not set. */
  llm: LlmProvider | null;
  now: () => Date;
}

export type ErrorCode = "bad_request" | "no_shop" | "not_found" | "not_configured" | "limit" | "photo" | "ai_failed" | "unsafe";

export interface Refusal {
  ok: false;
  code: ErrorCode;
  error: string;
  credits?: CreditStatus;
}

export interface SeasonOut {
  key: string;
  name_en: string;
  name_bn: string;
  phase: "now" | "upcoming";
  days_until: number;
}

export interface VersionOut extends ContentVersion {
  /** Only for a short post: the counter and a shorter suggestion when the hook is over 125 characters. */
  hook_check?: HookCheck;
}

export interface Draft {
  ok: true;
  id: string;
  title: string;
  kind: GenerateInput["kind"];
  language: GenerateInput["language"];
  versions: VersionOut[];
  seasons: SeasonOut[];
  credits: CreditStatus;
  /** false when the draft could not be saved to the history (it is still shown). */
  saved: boolean;
}

function refuse(code: ErrorCode, error: string, credits?: CreditStatus): Refusal {
  return credits ? { ok: false, code, error, credits } : { ok: false, code, error };
}

export function creditStatus(used: number, limit: number): CreditStatus {
  return { used, limit, left: Math.max(limit - used, 0) };
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, max) : "";
}

function price(value: unknown): number | null | "bad" {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return "bad";
  return Math.round(n * 100) / 100;
}

/** Decodes a base64 string without trusting its size first. */
function decodeBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value.replace(/\s/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function parseGenerate(raw: unknown): { ok: true; input: GenerateInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Send the request as an object." };
  const body = raw as Record<string, unknown>;
  const kind = body["kind"];
  const language = body["language"];
  if (typeof kind !== "string" || !(CONTENT_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Choose Short post or Full post." };
  if (typeof language !== "string" || !(CONTENT_LANGUAGES as readonly string[]).includes(language)) return { ok: false, error: "Choose Bengali, English or both." };

  const src = body["source"];
  if (!src || typeof src !== "object") return { ok: false, error: "Choose a product." };
  const s = src as Record<string, unknown>;
  let source: SourceInput;

  if (s["type"] === "item") {
    const itemId = typeof s["item_id"] === "string" ? s["item_id"] : "";
    if (!UUID.test(itemId)) return { ok: false, error: "Choose a product from your inventory." };
    source = { type: "item", itemId };
  } else if (s["type"] === "manual") {
    const name = text(s["name"], 120);
    if (name === "") return { ok: false, error: "Write the product name." };
    const p = price(s["price"]);
    if (p === "bad") return { ok: false, error: "The price must be a number of taka." };
    source = { type: "manual", name, features: text(s["features"], 800), price: p, notes: text(s["notes"], 600) };
  } else if (s["type"] === "photo") {
    const mime = typeof s["mime"] === "string" ? s["mime"].toLowerCase() : "";
    const base64 = typeof s["base64"] === "string" ? s["base64"] : "";
    if (!SUPPORTED_IMAGE_MIMES.has(mime) || base64 === "") return { ok: false, error: "Add a JPG, PNG or WebP photo." };
    if (Math.floor((base64.length * 3) / 4) > MAX_PHOTO_BYTES + 4) return { ok: false, error: "The photo is too big. Use one under 3 MB." };
    const p = price(s["price"]);
    if (p === "bad") return { ok: false, error: "The price must be a number of taka." };
    source = { type: "photo", mime, base64, price: p, notes: text(s["notes"], 600) };
  } else {
    return { ok: false, error: "Choose a product." };
  }
  return { ok: true, input: { kind: kind as GenerateInput["kind"], language: language as GenerateInput["language"], source } };
}

/** "Soft cotton, embroidered collar" or one feature per line becomes a list. */
export function splitFeatures(value: string): string[] {
  return value
    .split(/\n|,|;|\u0964/u)
    .map((f) => f.replace(/\s+/g, " ").trim().slice(0, 100))
    .filter((f) => f !== "")
    .slice(0, 10);
}

// ---------------------------------------------------------------------------
// Photo: read the picture into a name and a few visible features
// ---------------------------------------------------------------------------

interface PhotoFacts {
  name: string;
  category: string | null;
  features: string[];
  inputTokens: number;
  outputTokens: number;
}

async function readPhoto(llm: LlmProvider, source: Extract<SourceInput, { type: "photo" }>): Promise<PhotoFacts | Refusal> {
  const bytes = decodeBase64(source.base64);
  if (!bytes || bytes.length > MAX_PHOTO_BYTES) return refuse("photo", "The photo could not be read. Use a JPG, PNG or WebP photo under 3 MB.");
  const real = sniffMime(bytes);
  if (real === null || !SUPPORTED_IMAGE_MIMES.has(real)) return refuse("photo", "The photo could not be read. Use a JPG, PNG or WebP photo.");

  let response;
  try {
    response = await llm.generate({
      system: PHOTO_SYSTEM,
      contents: [{ role: "user", parts: [{ text: "Describe the product in this picture." }, { inlineData: { mimeType: real, data: source.base64.replace(/\s/g, "") } }] }],
      maxOutputTokens: 700,
      temperature: 0.2,
      json: true,
    });
  } catch {
    return refuse("ai_failed", "The AI service did not answer. Please try again in a moment.");
  }
  const found = parseModelJson(response.text);
  if (!found || found["is_product"] !== true) {
    return refuse("photo", "That picture does not look like a product. Try a clear photo of the product.");
  }
  const name = jsonString(found["name"], 120);
  if (name === "") return refuse("photo", "The product in the photo could not be recognised. Type its name instead.");
  const category = jsonString(found["category"], 20).toLowerCase();
  return {
    name,
    category: CATEGORIES.some((c) => c.key === category) ? category : null,
    // What a picture says is not a fact the writer may repeat as a number: a feature with a digit in it
    // (a printed price, a weight) is dropped. The owner can add such details in the notes.
    features: jsonStringList(found["features"], 6, 100).filter((f) => !/[0-9\u09e6-\u09ef]/u.test(f)),
    inputTokens: response.usage.inputTokens,
    outputTokens: response.usage.outputTokens,
  };
}

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

function seasonOut(s: ActiveSeason): SeasonOut {
  return { key: s.key, name_en: s.nameEn, name_bn: s.nameBn, phase: s.phase, days_until: s.daysUntil };
}

function withHookCheck(v: ContentVersion): VersionOut {
  return v.hook === undefined ? v : { ...v, hook_check: checkHook(v.hook) };
}

export async function generate(deps: ContentDeps, shopId: string, raw: unknown): Promise<Draft | Refusal> {
  const parsed = parseGenerate(raw);
  if (!parsed.ok) return refuse("bad_request", parsed.error);
  const { input } = parsed;

  if (!deps.llm) return refuse("not_configured", "The AI service is not set up on the server yet.");
  const shop = await deps.db.getShopStyle(shopId);
  if (!shop) return refuse("no_shop", "Create your shop first.");

  // Facts that are known before a credit is taken.
  let facts: ProductFacts | null = null;
  let notes = "";
  let itemId: string | null = null;
  if (input.source.type === "item") {
    facts = await deps.db.getItemFacts(shopId, input.source.itemId);
    if (!facts) return refuse("not_found", "That product was not found in your inventory.");
    itemId = input.source.itemId;
  } else if (input.source.type === "manual") {
    facts = { name: input.source.name, category: null, description: null, features: splitFeatures(input.source.features), price: input.source.price, variants: [] };
    notes = input.source.notes;
  } else {
    notes = input.source.notes;
  }

  // The credit.
  const reserved = await deps.db.reserve(shopId, {
    kind: input.kind,
    language: input.language,
    source: input.source.type,
    title: facts?.name ?? "",
    itemId,
  });
  if (!reserved.ok) {
    const credits = creditStatus(reserved.used, reserved.limit);
    if (reserved.reason === "no_shop") return refuse("no_shop", "Create your shop first.");
    if (reserved.limit === 0) return refuse("limit", "Your plan has no content credits yet.", credits);
    return refuse("limit", `You have used all ${reserved.limit} content credits this month. They start again on the 1st.`, credits);
  }

  const giveBack = async (refusal: Refusal): Promise<Refusal> => {
    try {
      await deps.db.release(reserved.id);
    } catch {
      // The credit stays used; the draft row is cleaned up later.
    }
    const status = await deps.db.creditStatus(shopId).catch(() => null);
    return status ? { ...refusal, credits: creditStatus(status.used, status.limit) } : refusal;
  };

  let inputTokens = 0;
  let outputTokens = 0;

  try {
    if (input.source.type === "photo") {
      const seen = await readPhoto(deps.llm, input.source);
      if ("ok" in seen) return await giveBack(seen);
      inputTokens += seen.inputTokens;
      outputTokens += seen.outputTokens;
      facts = { name: seen.name, category: seen.category, description: null, features: seen.features, price: input.source.price, variants: [] };
    }
    if (!facts) return await giveBack(refuse("bad_request", "Choose a product."));

    const now = deps.now();
    const seasonRows = await deps.db.getSeasons().catch(() => []);
    const seasons = activeSeasons(seasonRows, now);
    const style = houseStyleFor(facts, shop);
    const system = buildSystem({ kind: input.kind, language: input.language, style, useEmoji: shop.useEmoji });
    const userPrompt = buildUser({ kind: input.kind, language: input.language, shop, facts, notes, seasons });
    const year = gregorianFromFixed(dhakaFixed(now)).year;
    const guard = { kind: input.kind, language: input.language, facts, notes, useEmoji: shop.useEmoji, allowedDays: seasons.map((s) => s.daysUntil), allowedYears: [year, year + 1] };

    let answer = "";
    let problems: string[] = [];
    let versions: ContentVersion[] | null = null;
    for (let attempt = 0; attempt < 2 && versions === null; attempt++) {
      const parts = attempt === 0 ? [{ text: userPrompt }] : [{ text: userPrompt }, { text: buildRetry(answer, problems) }];
      const response = await deps.llm.generate({ system, contents: [{ role: "user", parts }], maxOutputTokens: MAX_OUTPUT_TOKENS, temperature: 0.8, json: true });
      inputTokens += response.usage.inputTokens;
      outputTokens += response.usage.outputTokens;
      if (response.blocked) {
        problems = ["The answer was blocked. Write a plain, friendly post about the product."];
        answer = "";
        continue;
      }
      answer = response.text;
      const checked = checkContent({ ...guard, text: answer });
      if (checked.result) versions = checked.result.versions;
      else problems = checked.problems;
    }
    if (versions === null) {
      return await giveBack(refuse("unsafe", "The draft could not be made safe, so no credit was used. Try again, or add more detail about the product."));
    }

    let saved = true;
    try {
      await deps.db.finish(reserved.id, {
        title: facts.name,
        result: { versions },
        model: deps.llm.model,
        inputTokens,
        outputTokens,
        seasonKeys: seasons.map((s) => s.key),
      });
    } catch {
      saved = false;
    }

    return {
      ok: true,
      id: reserved.id,
      title: facts.name,
      kind: input.kind,
      language: input.language,
      versions: versions.map(withHookCheck),
      seasons: seasons.map(seasonOut),
      credits: creditStatus(reserved.used, reserved.limit),
      saved,
    };
  } catch (error) {
    console.error("content: could not write a draft:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
    return await giveBack(refuse("ai_failed", "The AI service did not answer, so no credit was used. Please try again in a moment."));
  }
}

// ---------------------------------------------------------------------------
// Status, chips
// ---------------------------------------------------------------------------

export interface StatusAnswer {
  ok: true;
  credits: CreditStatus;
  seasons: SeasonOut[];
}

export async function status(deps: Pick<ContentDeps, "db" | "now">, shopId: string): Promise<StatusAnswer> {
  const [credits, rows] = await Promise.all([deps.db.creditStatus(shopId), deps.db.getSeasons().catch(() => [])]);
  return { ok: true, credits: creditStatus(credits.used, credits.limit), seasons: activeSeasons(rows, deps.now()).map(seasonOut) };
}

export interface ChipsAnswer {
  ok: true;
  categories: Array<{ key: string; name_en: string; name_bn: string; source: "daily" | "default"; chips: SampleChip[] }>;
}

/** What the app shows: today's cached chips per category, or the built-in list. Never asks the model. */
export async function chips(deps: Pick<ContentDeps, "db">): Promise<ChipsAnswer> {
  const rows = await deps.db.getChips().catch(() => []);
  const latest = new Map<string, SampleChip[]>();
  for (const row of [...rows].sort((a, b) => a.day.localeCompare(b.day))) latest.set(row.category, row.chips);
  return {
    ok: true,
    categories: CATEGORIES.map((c) => {
      const shown = chipsFor(c.key, latest.get(c.key) ?? null);
      return { key: c.key, name_en: c.en, name_bn: c.bn, source: shown.source, chips: shown.chips };
    }),
  };
}

export interface RefreshResult {
  refreshed: number;
  skipped: number;
  failed: number;
}

/** The daily job: one model call per category that has no chips for today yet. */
export async function refreshChips(deps: ContentDeps): Promise<RefreshResult> {
  const result: RefreshResult = { refreshed: 0, skipped: 0, failed: 0 };
  if (!deps.llm) return { ...result, failed: CATEGORIES.length };

  const now = deps.now();
  const local = gregorianFromFixed(dhakaFixed(now));
  const today = `${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`;
  const existing = await deps.db.getChips().catch(() => []);
  const seasons = activeSeasons(await deps.db.getSeasons().catch(() => []), now);

  for (const category of CATEGORIES) {
    if (existing.some((row) => row.category === category.key && row.day === today)) {
      result.skipped++;
      continue;
    }
    const before = existing.filter((row) => row.category === category.key).sort((a, b) => b.day.localeCompare(a.day))[0]?.chips ?? [];
    try {
      const response = await deps.llm.generate({
        system: CHIPS_SYSTEM,
        contents: [{ role: "user", parts: [{ text: chipsPrompt(category, seasons, before) }] }],
        maxOutputTokens: 800,
        temperature: 0.9,
        json: true,
      });
      const fresh = response.blocked ? null : parseChips(response.text);
      if (!fresh) {
        result.failed++;
        continue;
      }
      await deps.db.saveChips({ category: category.key, day: today, chips: fresh });
      result.refreshed++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
