// The AdPlanDb on Supabase. Uses the service role. The item and season readers are the Content Generator's
// (they name their columns, so no cost price can come through); the rest reads the ad plan tables.
import { createSupabaseContentDb } from "../content/db.ts";
import type { CreditStatus } from "../content/types.ts";
import type { AdPlanDb, AdPlanSettings, AgentInfo, BenchmarkRow, ChannelInfo, FinishData, KnowledgePack, NotifyInfo, ReserveOutcome } from "./types.ts";

// deno-lint-ignore no-explicit-any
type Client = any;

function fail(what: string, error: { message?: string } | null): never {
  // The message names a database function at most; it never holds a phone number or a token.
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`.slice(0, 200));
}

function num(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function channel(value: unknown): ChannelInfo {
  const o = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const info: ChannelInfo = { connected: o["connected"] === true, paused: o["paused"] === true, needsReconnect: o["needs_reconnect"] === true };
  if (o["mode"] === "ads_only" || o["mode"] === "ads_and_direct") info.mode = o["mode"];
  return info;
}

export const DEFAULT_SETTINGS: AdPlanSettings = {
  minDailyBudgetBdt: 100,
  maxTotalBudgetBdt: 1_000_000,
  minDays: 7,
  maxDays: 30,
  repliesPerChatLow: 5,
  repliesPerChatHigh: 7,
};

export function createSupabaseAdPlanDb(sb: Client): AdPlanDb {
  const content = createSupabaseContentDb(sb);
  return {
    getShopStyle: (shopId) => content.getShopStyle(shopId),
    getItemFacts: (shopId, itemId) => content.getItemFacts(shopId, itemId),
    getSeasons: () => content.getSeasons(),

    async getSettings(): Promise<AdPlanSettings> {
      const { data, error } = await sb.from("ad_plan_settings").select("*").eq("id", 1).maybeSingle();
      if (error) fail("Could not read the ad plan settings", error);
      if (!data) return DEFAULT_SETTINGS;
      return {
        minDailyBudgetBdt: num(data.min_daily_budget_bdt, DEFAULT_SETTINGS.minDailyBudgetBdt),
        maxTotalBudgetBdt: num(data.max_total_budget_bdt, DEFAULT_SETTINGS.maxTotalBudgetBdt),
        minDays: num(data.min_days, DEFAULT_SETTINGS.minDays),
        maxDays: num(data.max_days, DEFAULT_SETTINGS.maxDays),
        repliesPerChatLow: num(data.replies_per_chat_low, DEFAULT_SETTINGS.repliesPerChatLow),
        repliesPerChatHigh: num(data.replies_per_chat_high, DEFAULT_SETTINGS.repliesPerChatHigh),
      };
    },

    async getBenchmarks(): Promise<BenchmarkRow[]> {
      const { data, error } = await sb.from("ad_benchmarks").select("metric, category, low, high, unit, basis, note");
      if (error) fail("Could not read the benchmarks", error);
      return (data ?? []).map((r: Record<string, unknown>): BenchmarkRow => ({
        metric: r["metric"] as BenchmarkRow["metric"],
        category: String(r["category"]),
        low: num(r["low"], 0),
        high: num(r["high"], 0),
        unit: r["unit"] === "percent" ? "percent" : "bdt",
        basis: r["basis"] === "measured" ? "measured" : "placeholder",
        note: String(r["note"] ?? ""),
      }));
    },

    async getPack(): Promise<KnowledgePack | null> {
      const { data, error } = await sb.from("ad_knowledge_pack").select("version, as_of, sections, source_note").eq("active", true).maybeSingle();
      if (error) fail("Could not read the knowledge pack", error);
      if (!data) return null;
      const sections: Record<string, string> = {};
      if (data.sections && typeof data.sections === "object") {
        for (const [key, value] of Object.entries(data.sections as Record<string, unknown>)) if (typeof value === "string" && value.trim() !== "") sections[key] = value.trim();
      }
      return { version: num(data.version, 0), asOf: String(data.as_of ?? "").slice(0, 10), sections, sourceNote: String(data.source_note ?? "") };
    },

    async getAgentInfo(shopId: string): Promise<AgentInfo> {
      const { data, error } = await sb.rpc("adplan_agent_info", { p_shop_id: shopId });
      if (error) fail("Could not read the agent state", error);
      return { planRepliesPerDay: num(data?.plan_replies_per_day, 0), messenger: channel(data?.messenger), whatsapp: channel(data?.whatsapp) };
    },

    async getNotifyInfo(shopId: string): Promise<NotifyInfo | null> {
      const { data, error } = await sb.from("shops").select("owner_id, name, notify_ad_plan").eq("id", shopId).maybeSingle();
      if (error) fail("Could not read the shop", error);
      if (!data) return null;
      return { ownerId: String(data.owner_id), shopName: String(data.name ?? ""), notifyAdPlan: data.notify_ad_plan !== false };
    },

    async reserve(shopId, meta): Promise<ReserveOutcome> {
      const { data, error } = await sb.rpc("adplan_reserve", {
        p_shop_id: shopId,
        p_title: meta.title,
        p_goal: meta.goal,
        p_language: meta.language,
        p_input: meta.input,
      });
      if (error) fail("Could not take an ad plan credit", error);
      if (data?.ok === true) return { ok: true, id: String(data.id), used: Number(data.used), limit: Number(data.limit) };
      const reason = data?.reason === "no_shop" ? "no_shop" : data?.reason === "busy" ? "busy" : "limit";
      return { ok: false, reason, used: Number(data?.used ?? 0), limit: Number(data?.limit ?? 0) };
    },

    async finish(id: string, data: FinishData): Promise<boolean> {
      const { data: saved, error } = await sb.rpc("adplan_finish", {
        p_id: id,
        p_title: data.title,
        p_result: data.result,
        p_model: data.model,
        p_input_tokens: data.inputTokens,
        p_output_tokens: data.outputTokens,
        p_knowledge_version: data.knowledgeVersion,
      });
      if (error) fail("Could not save the ad plan", error);
      return saved === true;
    },

    async fail(id: string, reason: string): Promise<void> {
      const { error } = await sb.rpc("adplan_fail", { p_id: id, p_reason: reason });
      if (error) fail("Could not fail the ad plan", error);
    },

    async creditStatus(shopId: string): Promise<CreditStatus> {
      const { data, error } = await sb.rpc("adplan_credit_status", { p_shop_id: shopId });
      if (error) fail("Could not read the ad plan credits", error);
      const used = Number(data?.used ?? 0);
      const limit = Number(data?.limit ?? 0);
      return { used, limit, left: Math.max(limit - used, 0) };
    },

    async expireStale(shopId: string): Promise<void> {
      const { error } = await sb.rpc("adplan_expire_stale", { p_shop_id: shopId });
      if (error) fail("Could not clean up old ad plans", error);
    },
  };
}
