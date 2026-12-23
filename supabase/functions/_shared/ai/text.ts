// Text helpers: Bengali digits, Bangladesh phone numbers, emoji, script detection and number claims.
// Pure functions, no imports.

const BENGALI_DIGITS = "০১২৩৪৫৬৭৮৯";

/** Turns Bengali digits into 0-9. */
export function toAsciiDigits(text: string): string {
  let out = "";
  for (const ch of text) {
    const at = BENGALI_DIGITS.indexOf(ch);
    out += at === -1 ? ch : String(at);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

export type PhoneCheck =
  | { ok: true; normalized: string }
  | { ok: false; reason: "empty" | "format" };

/**
 * Bangladesh mobile numbers. Accepts 01XXXXXXXXX, 8801XXXXXXXXX and +8801XXXXXXXXX (spaces, dashes and
 * Bengali digits allowed) and returns +8801XXXXXXXXX. The operator digit after 01 must be 3 to 9.
 */
export function normalizeBdPhone(raw: string | null | undefined): PhoneCheck {
  if (raw === null || raw === undefined || raw.trim() === "") return { ok: false, reason: "empty" };
  let digits = toAsciiDigits(raw).replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return { ok: false, reason: "format" };
  if (digits.startsWith("880")) digits = "0" + digits.slice(3);
  if (!/^01[3-9]\d{8}$/.test(digits)) return { ok: false, reason: "format" };
  return { ok: true, normalized: "+88" + digits };
}

/** Last ten digits of a phone-like string, used to compare numbers written in different styles. */
export function phoneTail(raw: string): string | null {
  const check = normalizeBdPhone(raw);
  return check.ok ? check.normalized.slice(-10) : null;
}

// ---------------------------------------------------------------------------
// Emoji and script
// ---------------------------------------------------------------------------

// Written with escapes, so this file contains no emoji itself. A zero width joiner is removed only
// when it joins emoji: Bengali conjuncts also use it and must stay intact.
const EMOJI_CORE = "[\\u{1F000}-\\u{1FAFF}\\u2600-\\u27BF\\u2B50\\u2B55\\u2B1B\\u2B1C\\u231A\\u231B\\u23E9-\\u23F3\\u23F8-\\u23FA\\u2934\\u2935\\u3030\\u303D\\u3297\\u3299]";
const EMOJI_RUN = new RegExp(`${EMOJI_CORE}[\\uFE0F]?(?:\\u200D${EMOJI_CORE}[\\uFE0F]?)*\\u20E3?`, "gu");
const EMOJI_TEST = new RegExp(EMOJI_CORE, "u");

export function hasEmoji(text: string): boolean {
  return EMOJI_TEST.test(text);
}

export function stripEmoji(text: string): string {
  return text.replace(EMOJI_RUN, "").replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1").trim();
}

/** Share of Bengali-script letters among Bengali and Latin letters (digits and symbols ignored). */
export function bengaliShare(text: string): { share: number; letters: number } {
  let bn = 0;
  let latin = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x0980 && code <= 0x09ff) {
      const isDigit = code >= 0x09e6 && code <= 0x09ef;
      const isSymbol = code === 0x09f3 || code === 0x09f2 || code === 0x09fb || code === 0x09e4 || code === 0x09e5;
      if (!isDigit && !isSymbol) bn++;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latin++;
    }
  }
  const letters = bn + latin;
  return { share: letters === 0 ? 0 : bn / letters, letters };
}

// ---------------------------------------------------------------------------
// Number claims
// ---------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
  // Bengali
  "এক": 1, "একটা": 1, "একটি": 1, "দুই": 2, "দুটো": 2, "দুটি": 2, "দুইটা": 2, "দুইটি": 2, "দুখানা": 2,
  "তিন": 3, "তিনটা": 3, "তিনটি": 3, "চার": 4, "চারটা": 4, "চারটি": 4, "পাঁচ": 5, "পাঁচটা": 5, "পাঁচটি": 5,
  "ছয়": 6, "ছয়টা": 6, "সাত": 7, "সাতটা": 7, "আট": 8, "আটটা": 8, "নয়": 9, "নয়টা": 9, "দশ": 10, "দশটা": 10,
  // English
  "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
  // Banglish
  "ek": 1, "ekta": 1, "dui": 2, "duita": 2, "duto": 2, "tin": 3, "tinta": 3, "char": 4, "charta": 4,
  "pach": 5, "panch": 5, "pachta": 5, "choy": 6, "choyta": 6, "shat": 7, "sat": 7, "at": 8, "aat": 8,
  "noy": 9, "dosh": 10, "doshta": 10,
};

export interface NumberClaims {
  /** Numbers of 11 or more (prices, totals, long quantities). */
  large: number[];
  /** Numbers of 10 or less that are written as a count of items ("3টি", "only 2 left"). */
  counts: number[];
  /** Numbers of 10 or less followed only by "টা", which can be a count or a clock hour ("১০টা"). */
  ambiguous: number[];
  /** Phone numbers, as the last ten digits. */
  phones: string[];
}

const PHONE_IN_TEXT = /(?:\+?\s?88)?\s?0?1[3-9](?:[\s-]?\d){8}/g;

/** Splits text into the pieces we check: phones first, then times and dates are dropped, then numbers. */
export function extractNumberClaims(text: string): NumberClaims {
  let work = toAsciiDigits(text);

  const phones: string[] = [];
  work = work.replace(PHONE_IN_TEXT, (match) => {
    const tail = phoneTail(match.replace(/\s/g, ""));
    if (tail) phones.push(tail);
    return " ";
  });

  // Clock times (10:30) and dates (12/05, 12/05/2026) are not prices or stock.
  work = work.replace(/\b\d{1,2}[:.]\d{2}\b/g, " ").replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ");

  const large: number[] = [];
  const counts: number[] = [];
  const ambiguous: number[] = [];

  const tokens = work.matchAll(/\d[\d,]*(?:\.\d+)?/g);
  for (const m of tokens) {
    const raw = m[0];
    const at = m.index ?? 0;
    const pieces = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? [raw.replace(/,/g, "")] : raw.split(",").filter(Boolean);
    for (const piece of pieces) {
      const value = Number(piece);
      if (!Number.isFinite(value)) continue;
      if (value >= 11) {
        large.push(value);
      } else {
        const kind = countContext(work, at, at + raw.length);
        if (kind === "count") counts.push(value);
        else if (kind === "ambiguous") ambiguous.push(value);
      }
    }
  }
  return { large, counts, ambiguous, phones };
}

const TIME_WORDS = /(?:সকাল|দুপুর|বিকাল|বিকেল|সন্ধ্যা|রাত|থেকে|পর্যন্ত|টায়|am|pm|from|until|to|till|at|open|close)\s*$/i;
const COUNT_UNITS = /^\s*(?:টি|খানা|পিস|পিছ|পিচ|ইউনিট|pcs?\b|pieces?\b|piece\b|units?\b|items?\b|in stock|left\b|available)/i;
const TA_AFTER = /^\s*(?:টা|টাই|টায়)/;
const COUNT_BEFORE = /(?:stock|স্টক|মাত্র|only|বাকি|মজুদ|quantity|পরিমাণ|qty)\s*[:\-=]?\s*$/i;

function countContext(text: string, start: number, end: number): "count" | "ambiguous" | null {
  const before = text.slice(Math.max(0, start - 14), start);
  const after = text.slice(end, end + 14);
  if (COUNT_BEFORE.test(before) || COUNT_UNITS.test(after)) return "count";
  if (TA_AFTER.test(after)) {
    // "রাত ১০টা" is a time, not a count.
    return TIME_WORDS.test(before) ? null : "ambiguous";
  }
  return null;
}

// Money amounts: a number written as a price (R-01, R-02). The guard holds these to a stricter rule than
// other numbers: they must come from this turn's shop data, never from what the customer typed or from an
// older reply. Currency marks and price words decide which numbers are meant as money.
const CURRENCY_AFTER = /^\s*(?:টাকা|টাকায়|টাকার|টাকাই|৳|\/-|tk\b|taka\b|bdt\b|tk\.|rs\b)/i;
const CURRENCY_BEFORE = /(?:৳|\btk\.?|\bbdt|\brs\.?)\s*$/i;
const PRICE_WORD_BEFORE =
  /(?:দাম|দামটা|মূল্য|মূল্যটা|মোট|সর্বমোট|সাবটোটাল|চার্জ|ডেলিভারি|ছাড়|ডিসকাউন্ট|অগ্রিম|বিল|ভাড়া|price|cost|total|subtotal|charge|fee|discount|advance|bill)\s*(?:হবে|হলো|এখন|মাত্র|ছিল|is|are|will be|:|=|-)?\s*$/i;

/** The amounts in the text that are written as money, as numbers. Phones, times and dates are left out. */
export function extractMoneyClaims(text: string): number[] {
  let work = toAsciiDigits(text);
  work = work.replace(PHONE_IN_TEXT, " ");
  work = work.replace(/\b\d{1,2}[:.]\d{2}\b/g, " ").replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ");

  const found: number[] = [];
  for (const m of work.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0];
    const at = m.index ?? 0;
    const before = work.slice(Math.max(0, at - 24), at);
    const after = work.slice(at + raw.length, at + raw.length + 12);
    const countLike = COUNT_UNITS.test(after) || TA_AFTER.test(after);
    const isMoney = CURRENCY_AFTER.test(after) || CURRENCY_BEFORE.test(before) || (PRICE_WORD_BEFORE.test(before) && !countLike);
    if (!isMoney) continue;
    const pieces = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? [raw.replace(/,/g, "")] : raw.split(",").filter(Boolean);
    for (const piece of pieces) {
      const value = Number(piece);
      if (Number.isFinite(value) && value > 0) found.push(value);
    }
  }
  return found;
}

/** Every number written in the text, as digits or as a counting word. Used to build the allowed set. */
export function collectNumbers(text: string): { numbers: Set<number>; phones: Set<string> } {
  const numbers = new Set<number>();
  const phones = new Set<string>();
  const ascii = toAsciiDigits(text);

  for (const m of ascii.matchAll(PHONE_IN_TEXT)) {
    const tail = phoneTail(m[0].replace(/\s/g, ""));
    if (tail) phones.add(tail);
  }
  const withoutPhones = ascii.replace(PHONE_IN_TEXT, " ");

  for (const m of withoutPhones.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0];
    const pieces = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? [raw.replace(/,/g, "")] : raw.split(",").filter(Boolean);
    for (const piece of pieces) {
      const value = Number(piece);
      if (Number.isFinite(value)) numbers.add(value);
    }
  }

  for (const word of withoutPhones.toLowerCase().split(/[^\p{L}\p{M}]+/u)) {
    const value = NUMBER_WORDS[word];
    if (value !== undefined) numbers.add(value);
  }
  return { numbers, phones };
}

/**
 * Keys that hold identifiers or times. Their digits are not prices, stock or counts, so they must never make a number
 * "allowed": a UUID such as 7b1e5042-... would otherwise allow the price 5042, and a timestamp would allow 2026 (S3, B3).
 */
const NOT_SHOP_NUMBERS = new Set(["id", "item_id", "variant_id", "updated_at", "checked_at", "created_at"]);

/** Walks any JSON value and returns all numbers and phone-like strings in it. Identifier and time keys are skipped. */
export function collectNumbersFromJson(value: unknown): { numbers: Set<number>; phones: Set<string> } {
  const numbers = new Set<number>();
  const phones = new Set<string>();
  const visit = (v: unknown): void => {
    if (typeof v === "number" && Number.isFinite(v)) {
      numbers.add(v);
    } else if (typeof v === "string") {
      const found = collectNumbers(v);
      found.numbers.forEach((n) => numbers.add(n));
      found.phones.forEach((p) => phones.add(p));
    } else if (Array.isArray(v)) {
      v.forEach(visit);
    } else if (v && typeof v === "object") {
      for (const [key, inner] of Object.entries(v as Record<string, unknown>)) {
        if (!NOT_SHOP_NUMBERS.has(key)) visit(inner);
      }
    }
  };
  visit(value);
  return { numbers, phones };
}

/** Whole numbers shown with thousands commas or not both equal the same value. */
export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005;
}

// ---------------------------------------------------------------------------
// Durations (S3, B3): "৩ দিনের মধ্যে", "2-3 days", "দুই দিন". A delivery time is a promise, and a small number is
// easy to miss for the number check, which only looks at counts and amounts. So every number written with a unit
// of time is collected here and held to the shop's own data.
// ---------------------------------------------------------------------------

const DURATION_UNIT = "(?:দিনের|দিনে|দিন|ঘণ্টার|ঘণ্টায়|ঘণ্টা|ঘন্টার|ঘন্টায়|ঘন্টা|সপ্তাহের|সপ্তাহ|কর্মদিবস|কার্যদিবস|days?|hours?|hrs?|weeks?|working\\s+days?|din|dine|ghonta|ghontar)";
const DURATION_DIGITS = new RegExp(
  `(\\d+(?:\\.\\d+)?)(?:\\s*(?:-|–|—|to|থেকে)\\s*(\\d+(?:\\.\\d+)?))?\\s*${DURATION_UNIT}(?![\\p{L}\\p{M}])`,
  "giu",
);
const DURATION_WORDS = new RegExp(`([\\p{L}\\p{M}]+)\\s+${DURATION_UNIT}(?![\\p{L}\\p{M}])`, "giu");

/** The numbers written together with a unit of time, for example [2, 3] for "2-3 days" and [2] for "দুই দিন". */
export function extractDurationClaims(text: string): number[] {
  const ascii = toAsciiDigits(text);
  const found: number[] = [];
  for (const m of ascii.matchAll(DURATION_DIGITS)) {
    for (const part of [m[1], m[2]]) {
      if (part === undefined) continue;
      const value = Number(part);
      if (Number.isFinite(value)) found.push(value);
    }
  }
  for (const m of ascii.matchAll(DURATION_WORDS)) {
    const value = NUMBER_WORDS[m[1].toLowerCase()];
    if (value !== undefined) found.push(value);
  }
  return found;
}
