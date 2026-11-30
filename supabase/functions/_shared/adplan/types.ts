// Types of the Ad Plan Generator (Phase 10). Plain TypeScript, no Deno or npm imports.
import type { CreditStatus, ProductFacts, SeasonRow, ShopStyle } from "../content/types.ts";

export type AdGoal = "messages_whatsapp" | "messages_messenger" | "sales" | "traffic" | "awareness";
export type PlanLanguage = "bn" | "en";
export type BudgetMode = "daily" | "total";

export const AD_GOALS: readonly AdGoal[] = ["messages_whatsapp", "messages_messenger", "sales", "traffic", "awareness"];
export const PLAN_LANGUAGES: readonly PlanLanguage[] = ["bn", "en"];

export const DIVISIONS = ["dhaka", "chattogram", "rajshahi", "khulna", "barishal", "sylhet", "rangpur", "mymensingh"] as const;
export type Division = (typeof DIVISIONS)[number];

export const DIVISION_NAMES: Record<Division, { en: string; bn: string }> = {
  dhaka: { en: "Dhaka", bn: "ঢাকা" },
  chattogram: { en: "Chattogram", bn: "চট্টগ্রাম" },
  rajshahi: { en: "Rajshahi", bn: "রাজশাহী" },
  khulna: { en: "Khulna", bn: "খুলনা" },
  barishal: { en: "Barishal", bn: "বরিশাল" },
  sylhet: { en: "Sylhet", bn: "সিলেট" },
  rangpur: { en: "Rangpur", bn: "রংপুর" },
  mymensingh: { en: "Mymensingh", bn: "ময়মনসিংহ" },
};

export function isMessagesGoal(goal: AdGoal): boolean {
  return goal === "messages_whatsapp" || goal === "messages_messenger";
}

export type ProductInput =
  | { type: "item"; itemId: string }
  | { type: "manual"; name: string; about: string; price: number | null };

export interface AdPlanInput {
  goal: AdGoal;
  language: PlanLanguage;
  /** One of the content categories, or null. */
  category: string | null;
  product: ProductInput;
  /** Anything else the plan must know (an offer the shop really runs, a deadline). */
  notes: string;
  area: { divisions: Division[]; districts: string };
  budget: { mode: BudgetMode; amount: number; days: number };
}

export interface AdPlanSettings {
  minDailyBudgetBdt: number;
  maxTotalBudgetBdt: number;
  minDays: number;
  maxDays: number;
  repliesPerChatLow: number;
  repliesPerChatHigh: number;
}

/** The budget after the owner's numbers are checked. Whole taka. */
export interface Budget {
  mode: BudgetMode;
  daily: number;
  total: number;
  days: number;
}

export type BenchmarkMetric = "cpm" | "cpc" | "ctr" | "cost_per_message";

export interface BenchmarkRow {
  metric: BenchmarkMetric;
  category: string;
  low: number;
  high: number;
  unit: "bdt" | "percent";
  basis: "placeholder" | "measured";
  note: string;
}

export interface KnowledgePack {
  version: number;
  /** yyyy-mm-dd */
  asOf: string;
  sections: Record<string, string>;
  sourceNote: string;
}

export interface ChannelInfo {
  connected: boolean;
  paused: boolean;
  needsReconnect: boolean;
  /** WhatsApp only. */
  mode?: "ads_only" | "ads_and_direct";
}

export interface AgentInfo {
  planRepliesPerDay: number;
  messenger: ChannelInfo;
  whatsapp: ChannelInfo;
}

// --- the plan the writer returns ------------------------------------------------------------------

export interface ChecklistItem {
  title: string;
  detail: string;
}

export interface AdCopy {
  angle: string;
  headline: string;
  primary_text: string;
  cta: string;
}

export interface Targeting {
  location: string;
  audience: string;
  interests: string[];
  notes: string;
}

export interface SplitItem {
  label: string;
  percent: number;
  note: string;
}

export interface Guidance {
  advantage_plus: string;
  pixel: string;
  reels: string;
}

export interface PlanBody {
  summary: string;
  checklist: { day1: ChecklistItem[]; days2_7: ChecklistItem[]; day7_plus: ChecklistItem[] };
  ad_copies: AdCopy[];
  targeting: Targeting;
  budget_split: SplitItem[];
  guidance: Guidance;
  watch_out: string[];
}

// --- what the code adds (never the model) ---------------------------------------------------------

export interface BenchmarkOut {
  metric: BenchmarkMetric;
  low: number;
  high: number;
  unit: "bdt" | "percent";
  basis: "placeholder" | "measured";
  note: string;
}

export interface Expectation {
  unit: "conversations" | "clicks" | "impressions";
  low: number;
  high: number;
}

export type AgentVerdict = "ok" | "tight" | "over" | "not_connected" | "paused" | "no_plan" | "unknown";

export interface AgentCheck {
  channel: "whatsapp" | "messenger";
  connected: boolean;
  verdict: AgentVerdict;
  plan_replies_per_day: number;
  /** Chats a day the budget can bring, from the benchmark range. null without a benchmark. */
  chats_per_day: { low: number; high: number } | null;
  /** Chats a day the plan's AI replies can answer. null without a plan. */
  capacity_per_day: { low: number; high: number } | null;
  notes: string[];
}

export interface SeasonOut {
  key: string;
  name_en: string;
  name_bn: string;
  phase: "now" | "upcoming";
  days_until: number;
}

export interface SplitOut extends SplitItem {
  amount_total: number;
  amount_per_day: number;
}

/** What is saved in ad_plans.result and shown in the app. */
export interface PlanResult {
  version: 1;
  goal: AdGoal;
  language: PlanLanguage;
  budget: Budget;
  summary: string;
  checklist: PlanBody["checklist"];
  ad_copies: AdCopy[];
  targeting: Targeting;
  budget_split: SplitOut[];
  guidance: Guidance;
  watch_out: string[];
  benchmarks: BenchmarkOut[];
  expectation: Expectation | null;
  agent: AgentCheck | null;
  pack: { version: number; as_of: string };
  seasons: SeasonOut[];
}

// --- the database ---------------------------------------------------------------------------------

export type ReserveOutcome =
  | { ok: true; id: string; used: number; limit: number }
  | { ok: false; reason: "limit" | "busy" | "no_shop"; used: number; limit: number };

export interface FinishData {
  title: string;
  result: PlanResult;
  model: string;
  inputTokens: number;
  outputTokens: number;
  knowledgeVersion: number;
}

export interface NotifyInfo {
  ownerId: string;
  shopName: string;
  notifyAdPlan: boolean;
}

export interface AdPlanDb {
  getShopStyle(shopId: string): Promise<ShopStyle | null>;
  /** The item's public facts. null when it does not exist or belongs to another shop. */
  getItemFacts(shopId: string, itemId: string): Promise<ProductFacts | null>;
  getSeasons(): Promise<SeasonRow[]>;
  getSettings(): Promise<AdPlanSettings>;
  getBenchmarks(): Promise<BenchmarkRow[]>;
  /** The active version. null when none is published. */
  getPack(): Promise<KnowledgePack | null>;
  getAgentInfo(shopId: string): Promise<AgentInfo>;
  getNotifyInfo(shopId: string): Promise<NotifyInfo | null>;
  /** Takes one credit and opens a running plan. */
  reserve(shopId: string, meta: { title: string; goal: AdGoal; language: PlanLanguage; input: Record<string, unknown> }): Promise<ReserveOutcome>;
  /** Saves the plan. false when the plan was no longer running (the result is not saved). */
  finish(id: string, data: FinishData): Promise<boolean>;
  /** Fails the plan and gives its credit back. */
  fail(id: string, reason: string): Promise<void>;
  creditStatus(shopId: string): Promise<CreditStatus>;
  expireStale(shopId: string): Promise<void>;
}

export type { CreditStatus, ProductFacts, SeasonRow, ShopStyle };
