// Shared by the content tests: a product and a well-formed draft of a post about it.
import type { SeasonRow } from "../seasons.ts";
import type { ProductFacts } from "../types.ts";

export const FACTS: ProductFacts = {
  name: "Cotton Panjabi",
  category: "Fashion",
  description: "সুতির পাঞ্জাবি। আরামদায়ক কাপড়, ঈদ কালেকশন।",
  features: ["Soft cotton", "Embroidered collar"],
  price: 1450,
  variants: ["M", "L", "XL"],
};

export function shortJson(over: Record<string, unknown> = {}, lang = "bn"): Record<string, unknown> {
  const bn = {
    lang: "bn",
    hook: "ঈদে নতুন পাঞ্জাবি খুঁজছেন?",
    body: "সুতির নরম কাপড়ে তৈরি এই পাঞ্জাবি সারাদিন আরাম দেয়।\n\nকলারে সুন্দর এমব্রয়ডারি।",
    cta: "অর্ডার করতে আমাদের পেজে মেসেজ করুন।",
    pinned_comment: { opener: "দাম ১৪৫০ টাকা, সাইজ M, L ও XL।", how_to_order: "অর্ডার করতে ইনবক্সে মেসেজ দিন।", question: "আপনার প্রিয় রং কোনটা?" },
  };
  const en = {
    lang: "en",
    hook: "Looking for a new panjabi this Eid?",
    body: "Made of soft cotton, this panjabi keeps you comfortable all day.\n\nThe collar has fine embroidery.",
    cta: "Message our page to order.",
    pinned_comment: { opener: "Price is 1450 taka, sizes M, L and XL.", how_to_order: "Send us a message to order.", question: "Which colour do you like?" },
  };
  return { ...(lang === "bn" ? bn : en), ...over };
}

export function season(key: string, fields: Partial<SeasonRow> & Pick<SeasonRow, "kind" | "month" | "day">): SeasonRow {
  return {
    key,
    nameEn: key,
    nameBn: key,
    endMonth: null,
    endDay: null,
    durationDays: 1,
    leadDays: 7,
    dateAdjustDays: 0,
    hintEn: `${key} hint`,
    hintBn: `${key} hint`,
    active: true,
    ...fields,
  };
}

// The same rows as the seed in supabase/migrations/20261126000000_content.sql (hints shortened).
export const SEASONS: SeasonRow[] = [
  season("ramadan", { nameEn: "Ramadan", nameBn: "রমজান", kind: "hijri", month: 9, day: 1, durationDays: 30, leadDays: 14 }),
  season("eid_ul_fitr", { nameEn: "Eid-ul-Fitr", nameBn: "ঈদুল ফিতর", kind: "hijri", month: 10, day: 1, durationDays: 4, leadDays: 21 }),
  season("eid_ul_adha", { nameEn: "Eid-ul-Adha", nameBn: "ঈদুল আযহা", kind: "hijri", month: 12, day: 10, durationDays: 4, leadDays: 14 }),
  season("pohela_boishakh", { nameEn: "Pohela Boishakh", nameBn: "পহেলা বৈশাখ", kind: "fixed", month: 4, day: 14, durationDays: 1, leadDays: 14 }),
  season("pohela_falgun", { nameEn: "Pohela Falgun", nameBn: "পহেলা ফাল্গুন", kind: "fixed", month: 2, day: 14, durationDays: 1, leadDays: 7 }),
  season("winter", { nameEn: "Winter", nameBn: "শীত", kind: "range", month: 12, day: 1, endMonth: 2, endDay: 15, leadDays: 7 }),
  season("summer", { nameEn: "Summer", nameBn: "গ্রীষ্ম", kind: "range", month: 3, day: 15, endMonth: 6, endDay: 14, leadDays: 7 }),
  season("monsoon", { nameEn: "Monsoon", nameBn: "বর্ষা", kind: "range", month: 6, day: 15, endMonth: 9, endDay: 30, leadDays: 7 }),
];
