// Sample product chips (M10). Each category shows a few example products the owner can tap to fill the
// form. The app never asks the model for them: a worker writes fresh ones once a day (content-worker,
// started by the database cron) into content_chips, and the app reads that cache. Before the first run,
// or when the model is not available, the built-in lists below are shown.
import { parseModelJson } from "../media/json.ts";
import type { ActiveSeason } from "./seasons.ts";
import type { SampleChip } from "./types.ts";

export interface Category {
  key: string;
  en: string;
  bn: string;
}

/** Nine categories. The keys are stored in content_chips and sent by the app. */
export const CATEGORIES: readonly Category[] = [
  { key: "fashion", en: "Fashion", bn: "ফ্যাশন" },
  { key: "electronics", en: "Electronics", bn: "ইলেকট্রনিক্স" },
  { key: "food", en: "Food", bn: "খাবার" },
  { key: "beauty", en: "Beauty", bn: "বিউটি" },
  { key: "home", en: "Home", bn: "হোম" },
  { key: "grocery", en: "Grocery", bn: "গ্রোসারি" },
  { key: "kids", en: "Kids", bn: "কিডস" },
  { key: "health", en: "Health", bn: "হেলথ" },
  { key: "gifts", en: "Gifts and accessories", bn: "গিফট ও এক্সেসরিজ" },
];

export const CATEGORY_KEYS: readonly string[] = CATEGORIES.map((c) => c.key);

const chip = (en: string, bn: string): SampleChip => ({ en, bn });

export const DEFAULT_CHIPS: Readonly<Record<string, readonly SampleChip[]>> = {
  fashion: [chip("Cotton panjabi", "সুতির পাঞ্জাবি"), chip("Jamdani saree", "জামদানি শাড়ি"), chip("Three-piece set", "থ্রি-পিস"), chip("Polo t-shirt", "পোলো টি-শার্ট"), chip("Leather sandals", "চামড়ার স্যান্ডেল"), chip("Winter jacket", "শীতের জ্যাকেট")],
  electronics: [chip("Bluetooth earbuds", "ব্লুটুথ ইয়ারবাড"), chip("Power bank", "পাওয়ার ব্যাংক"), chip("Smart watch", "স্মার্ট ওয়াচ"), chip("Phone charger", "ফোন চার্জার"), chip("Table fan", "টেবিল ফ্যান"), chip("LED bulb", "এলইডি বাল্ব")],
  food: [chip("Homemade pickle", "ঘরে তৈরি আচার"), chip("Mango honey", "আমের মধু"), chip("Beef tehari", "গরুর তেহারি"), chip("Fresh cake", "ফ্রেশ কেক"), chip("Date and nut box", "খেজুর ও বাদামের বক্স"), chip("Frozen snacks", "ফ্রোজেন স্ন্যাকস")],
  beauty: [chip("Face wash", "ফেস ওয়াশ"), chip("Matte lipstick", "ম্যাট লিপস্টিক"), chip("Hair oil", "হেয়ার অয়েল"), chip("Sunscreen", "সানস্ক্রিন"), chip("Perfume", "পারফিউম"), chip("Skin care set", "স্কিন কেয়ার সেট")],
  home: [chip("Bed sheet set", "বেডশিট সেট"), chip("Non-stick pan", "নন-স্টিক প্যান"), chip("Wall clock", "ওয়াল ক্লক"), chip("Storage box", "স্টোরেজ বক্স"), chip("Curtain", "পর্দা"), chip("Dinner set", "ডিনার সেট")],
  grocery: [chip("Premium rice", "প্রিমিয়াম চাল"), chip("Mustard oil", "সরিষার তেল"), chip("Spice box", "মসলার বক্স"), chip("Tea leaves", "চা পাতা"), chip("Lentils", "ডাল"), chip("Monthly bazar pack", "মাসিক বাজার প্যাক")],
  kids: [chip("Baby romper", "বেবি রম্পার"), chip("School bag", "স্কুল ব্যাগ"), chip("Building blocks", "বিল্ডিং ব্লক"), chip("Kids panjabi", "বাচ্চাদের পাঞ্জাবি"), chip("Feeding bottle", "ফিডিং বোতল"), chip("Story books", "গল্পের বই")],
  health: [chip("Digital thermometer", "ডিজিটাল থার্মোমিটার"), chip("Vitamin C", "ভিটামিন সি"), chip("Blood pressure monitor", "ব্লাড প্রেশার মনিটর"), chip("Herbal tea", "হার্বাল চা"), chip("Yoga mat", "যোগা ম্যাট"), chip("Hand sanitizer", "হ্যান্ড স্যানিটাইজার")],
  gifts: [chip("Leather wallet", "চামড়ার ওয়ালেট"), chip("Gift hamper", "গিফট হ্যাম্পার"), chip("Handbag", "হ্যান্ডব্যাগ"), chip("Wrist watch", "হাতঘড়ি"), chip("Silver ring", "রুপার আংটি"), chip("Scented candle", "সুগন্ধি মোমবাতি")],
};

const MAX_CHIPS = 8;
const MAX_CHIP_CHARS = 40;

/** A chip is a short product name in both languages, with no digits, links or odd symbols. */
function cleanChip(en: unknown, bn: unknown): SampleChip | null {
  const clean = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
  const e = clean(en);
  const b = clean(bn);
  if (e === "" || b === "" || e.length > MAX_CHIP_CHARS || b.length > MAX_CHIP_CHARS) return null;
  if (/[0-9\u09e6-\u09ef]|https?:|@|[<>{}[\]\\|]/u.test(e + b)) return null;
  return { en: e, bn: b };
}

/** Reads the model's answer: {"chips": [{"en": "...", "bn": "..."}]}. Bad entries are dropped. */
export function parseChips(text: string): SampleChip[] | null {
  const value = parseModelJson(text);
  const list = value?.["chips"];
  if (!Array.isArray(list)) return null;
  const out: SampleChip[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const item = cleanChip(row["en"], row["bn"]);
    if (!item || seen.has(item.en.toLowerCase())) continue;
    seen.add(item.en.toLowerCase());
    out.push(item);
    if (out.length >= MAX_CHIPS) break;
  }
  return out.length >= 4 ? out : null;
}

export const CHIPS_SYSTEM = [
  "You suggest sample products for a Bangladeshi online shop's post generator. Answer with one JSON object only.",
  'Format: {"chips": [{"en": "...", "bn": "..."}]} with 6 to 8 entries.',
  "Each entry is a short, everyday product name that shoppers in Bangladesh buy online in the given category: English in \"en\", natural Bengali in \"bn\". Two to four words.",
  "No brand names, no prices, no numbers, no claims, no emoji. Mix classic everyday products with a few that suit the occasion when one is given.",
].join("\n");

export function chipsPrompt(category: Category, seasons: ActiveSeason[], previous: SampleChip[]): string {
  const lines = [`Category: ${category.en}`];
  if (seasons.length > 0) lines.push(`Occasions in Bangladesh now: ${seasons.map((s) => `${s.nameEn} (${s.phase === "now" ? "on now" : `in ${s.daysUntil} days`})`).join("; ")}.`);
  else lines.push("No special occasion now.");
  if (previous.length > 0) lines.push(`Do not just repeat these, vary them: ${previous.map((c) => c.en).join(", ")}.`);
  return lines.join("\n");
}

/** What the app shows for a category: today's cached chips, or the built-in list. */
export function chipsFor(categoryKey: string, cached: SampleChip[] | null): { chips: SampleChip[]; source: "daily" | "default" } {
  if (cached && cached.length >= 4) return { chips: cached, source: "daily" };
  return { chips: [...(DEFAULT_CHIPS[categoryKey] ?? [])], source: "default" };
}
