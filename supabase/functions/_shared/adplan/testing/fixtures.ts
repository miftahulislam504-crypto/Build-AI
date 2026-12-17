// Shared by the ad plan tests: a product, the config rows (the same as the seed in
// supabase/migrations/20261128000000_ad_plans.sql, shortened) and a well-formed plan.
import type { AgentInfo, BenchmarkRow, Budget, KnowledgePack, ProductFacts, AdPlanSettings } from "../types.ts";

export const FACTS: ProductFacts = {
  name: "Cotton Panjabi",
  category: "Fashion",
  description: "সুতির পাঞ্জাবি। আরামদায়ক কাপড়, ঈদ কালেকশন।",
  features: ["Soft cotton", "Embroidered collar"],
  price: 1450,
  variants: ["M", "L", "XL"],
};

export const SETTINGS: AdPlanSettings = {
  minDailyBudgetBdt: 100,
  maxTotalBudgetBdt: 1_000_000,
  minDays: 7,
  maxDays: 30,
  repliesPerChatLow: 5,
  repliesPerChatHigh: 7,
};

export const BUDGET: Budget = { mode: "daily", daily: 500, total: 7000, days: 14 };

export const BENCHMARKS: BenchmarkRow[] = [
  { metric: "cpm", category: "all", low: 60, high: 250, unit: "bdt", basis: "placeholder", note: "rough" },
  { metric: "cpc", category: "all", low: 3, high: 12, unit: "bdt", basis: "placeholder", note: "rough" },
  { metric: "ctr", category: "all", low: 0.8, high: 2.5, unit: "percent", basis: "placeholder", note: "rough" },
  { metric: "cost_per_message", category: "all", low: 10, high: 50, unit: "bdt", basis: "placeholder", note: "rough" },
];

export const PACK: KnowledgePack = {
  version: 1,
  asOf: "2026-11-26",
  sections: {
    advantage_plus: "Meta now builds sales, app and leads campaigns in one Advantage+ campaign setup. Start with automatic placements.",
    messages: "For Click-to-WhatsApp ads choose the Messaging apps conversion location. Connect the EZ Sales AI agent before the ads go live.",
    pixel: "Install the Meta Pixel and the Conversions API. Meta suggests an Event Match Quality of 6 or higher.",
    reels: "Make a short vertical video (9:16). Put the hook in the first seconds.",
    learning_and_scaling: "Let an ad set gather about 50 results in a week. Raise the budget in steps of about 20 percent.",
  },
  sourceNote: "test",
};

export const AGENT_OK: AgentInfo = {
  planRepliesPerDay: 300,
  messenger: { connected: true, paused: false, needsReconnect: false },
  whatsapp: { connected: true, paused: false, needsReconnect: false, mode: "ads_only" },
};

const step = (title: string, detail: string) => ({ title, detail });

/** A plan that passes the guard for FACTS, BUDGET (14 days) and an English plan. */
export function planJson(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    summary: "This plan tests two ad copies for the Cotton Panjabi for two weeks, then puts more money behind the better one.",
    checklist: {
      day1: [
        step("Connect your Page", "Check that your Facebook Page and your agent are connected before the ads go live."),
        step("Create the campaign", "Choose the messages goal and let Meta pick the placements automatically."),
        step("Set the audience", "Choose your area and a broad age range. Keep the interests few."),
        step("Add both ad copies", "Create two ads in the same ad set, one for each copy."),
      ],
      days2_7: [
        step("Leave it alone", "Do not edit the ads in the first days. Let Meta learn."),
        step("Watch the chats", "Check how many chats start every day and whether your agent answers them."),
        step("Compare with the benchmark table", "See if your numbers are close to the ranges shown beside this plan."),
      ],
      day7_plus: [
        step("Pick the better copy", "Keep the copy that brings more chats for the same money."),
        step("Raise the budget slowly", "Raise the daily budget in small steps, not all at once."),
        step("Fix what is weak", "If chats do not turn into orders, look at the product price and the first reply."),
      ],
    },
    ad_copies: [
      { angle: "Benefit", headline: "ঈদের জন্য নরম সুতির পাঞ্জাবি", primary_text: "সুতির নরম কাপড়ে তৈরি এই পাঞ্জাবি সারাদিন আরাম দেয়।\nকলারে সুন্দর এমব্রয়ডারি।", cta: "অর্ডার করতে এখনই মেসেজ করুন।" },
      { angle: "Occasion", headline: "ঈদে নতুন পাঞ্জাবি খুঁজছেন?", primary_text: "দাম ১৪৫০ টাকা। সাইজ M, L ও XL পাওয়া যাচ্ছে।", cta: "সাইজ জানতে মেসেজ করুন।" },
    ],
    targeting: { location: "Dhaka and nearby areas", audience: "Men and women aged 18 to 45 who buy clothes online", interests: ["Online shopping", "Fashion"], notes: "Keep the audience broad and let Meta find the buyers." },
    budget_split: [
      { label: "Test copy A", percent: 40, note: "First week" },
      { label: "Test copy B", percent: 40, note: "First week" },
      { label: "Scale the winner", percent: 20, note: "Second week" },
    ],
    guidance: {
      advantage_plus: "Use the single Advantage+ campaign setup and automatic placements. Do not exclude placements one by one.",
      pixel: "A shop that sells through chat does not need a Pixel for message ads. Install it later if you add a website.",
      reels: "Make a short vertical video with the hook in the first seconds and captions on the screen.",
    },
    watch_out: ["Do not change the ads every day.", "Do not leave chats unanswered."],
    ...over,
  };
}

/** The same plan, written in Bengali script, for language "bn" tests. */
export function planJsonBn(): Record<string, unknown> {
  return planJson({
    summary: "এই প্ল্যানে দুই সপ্তাহ ধরে কটন পাঞ্জাবির দুটি বিজ্ঞাপন পরীক্ষা করা হবে, তারপর যেটা ভালো করবে তাতে বেশি টাকা দেওয়া হবে।",
    checklist: {
      day1: [
        step("পেজ কানেক্ট করুন", "বিজ্ঞাপন চালুর আগে আপনার ফেসবুক পেজ ও এজেন্ট কানেক্ট আছে কিনা দেখুন।"),
        step("ক্যাম্পেইন তৈরি করুন", "মেসেজ লক্ষ্য বেছে নিন এবং প্লেসমেন্ট Meta-কে বেছে নিতে দিন।"),
        step("অডিয়েন্স ঠিক করুন", "আপনার এলাকা ও বড় একটি বয়সসীমা দিন। আগ্রহ কম রাখুন।"),
      ],
      days2_7: [
        step("হাত দেবেন না", "প্রথম কয়েক দিন বিজ্ঞাপন বদলাবেন না। Meta-কে শিখতে দিন।"),
        step("চ্যাট দেখুন", "প্রতিদিন কয়টি চ্যাট শুরু হলো এবং এজেন্ট উত্তর দিচ্ছে কিনা দেখুন।"),
        step("বেঞ্চমার্কের সাথে মিলান", "পাশের বেঞ্চমার্ক টেবিলের সাথে আপনার ফলাফল মিলিয়ে দেখুন।"),
      ],
      day7_plus: [
        step("ভালো বিজ্ঞাপন বেছে নিন", "যেটা একই টাকায় বেশি চ্যাট আনে সেটা রাখুন।"),
        step("বাজেট ধীরে বাড়ান", "দৈনিক বাজেট ছোট ধাপে বাড়ান, একবারে নয়।"),
        step("দুর্বল জায়গা ঠিক করুন", "চ্যাট থেকে অর্ডার না হলে দাম ও প্রথম উত্তর দেখুন।"),
      ],
    },
    targeting: { location: "ঢাকা ও আশপাশের এলাকা", audience: "১৮ থেকে ৪৫ বছরের নারী-পুরুষ যারা অনলাইনে পোশাক কেনেন", interests: ["অনলাইন শপিং", "ফ্যাশন"], notes: "অডিয়েন্স বড় রাখুন, Meta ক্রেতা খুঁজে নেবে।" },
    budget_split: [
      { label: "বিজ্ঞাপন ক-এর পরীক্ষা", percent: 40, note: "প্রথম সপ্তাহ" },
      { label: "বিজ্ঞাপন খ-এর পরীক্ষা", percent: 40, note: "প্রথম সপ্তাহ" },
      { label: "বিজয়ীকে বাড়ানো", percent: 20, note: "দ্বিতীয় সপ্তাহ" },
    ],
    guidance: {
      advantage_plus: "একটি Advantage+ ক্যাম্পেইন সেটআপ ও অটোমেটিক প্লেসমেন্ট ব্যবহার করুন।",
      pixel: "চ্যাটে বিক্রি করলে মেসেজ বিজ্ঞাপনের জন্য Pixel লাগে না। পরে ওয়েবসাইট হলে বসাবেন।",
      reels: "একটি ছোট ভার্টিকাল ভিডিও বানান, শুরুতেই হুক রাখুন এবং ক্যাপশন দিন।",
    },
    watch_out: ["প্রতিদিন বিজ্ঞাপন বদলাবেন না।", "চ্যাট উত্তরহীন রাখবেন না।"],
  });
}
