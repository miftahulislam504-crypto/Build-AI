// An in-memory AdPlanDb that behaves like the SQL functions in 20261128000000_ad_plans.sql. Used by the tests.
import type { SeasonRow } from "../../content/seasons.ts";
import type { CreditStatus, ProductFacts, ShopStyle } from "../../content/types.ts";
import type { AdGoal, AdPlanDb, AdPlanSettings, AgentInfo, BenchmarkRow, FinishData, KnowledgePack, NotifyInfo, PlanLanguage, ReserveOutcome } from "../types.ts";
import { AGENT_OK, BENCHMARKS, PACK, SETTINGS } from "./fixtures.ts";

export interface PlanRow {
  id: string;
  shopId: string;
  title: string;
  goal: AdGoal;
  language: PlanLanguage;
  status: "running" | "done" | "failed";
  input: Record<string, unknown>;
  data: FinishData | null;
  error: string | null;
  createdAt: number;
}

export class MemoryAdPlanDb implements AdPlanDb {
  shops = new Map<string, ShopStyle>();
  items = new Map<string, { shopId: string; facts: ProductFacts }>();
  seasons: SeasonRow[] = [];
  settings: AdPlanSettings = { ...SETTINGS };
  benchmarks: BenchmarkRow[] = BENCHMARKS;
  pack: KnowledgePack | null = PACK;
  agent: AgentInfo = AGENT_OK;
  notify = new Map<string, NotifyInfo>();
  plans: Record<string, number> = { starter: 1, growth: 3, pro: 8, scale: 20 };
  usage = new Map<string, number>();
  rows: PlanRow[] = [];
  /** 27 Nov 2026, 12:00 in Dhaka */
  clock = Date.UTC(2026, 10, 27, 6, 0, 0);
  failFinish = false;
  failFail = false;
  private next = 0;

  private month(at: number): string {
    const local = new Date(at + 6 * 3_600_000);
    return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  private limit(shopId: string): number | null {
    const shop = this.shops.get(shopId);
    return shop ? (this.plans[shop.planId] ?? 0) : null;
  }

  async getShopStyle(shopId: string): Promise<ShopStyle | null> {
    return this.shops.get(shopId) ?? null;
  }
  async getItemFacts(shopId: string, itemId: string): Promise<ProductFacts | null> {
    const item = this.items.get(itemId);
    return item && item.shopId === shopId ? item.facts : null;
  }
  async getSeasons(): Promise<SeasonRow[]> {
    return this.seasons;
  }
  async getSettings(): Promise<AdPlanSettings> {
    return this.settings;
  }
  async getBenchmarks(): Promise<BenchmarkRow[]> {
    return this.benchmarks;
  }
  async getPack(): Promise<KnowledgePack | null> {
    return this.pack;
  }
  async getAgentInfo(_shopId: string): Promise<AgentInfo> {
    return this.agent;
  }
  async getNotifyInfo(shopId: string): Promise<NotifyInfo | null> {
    return this.notify.get(shopId) ?? null;
  }

  async reserve(shopId: string, meta: { title: string; goal: AdGoal; language: PlanLanguage; input: Record<string, unknown> }): Promise<ReserveOutcome> {
    const limit = this.limit(shopId);
    if (limit === null) return { ok: false, reason: "no_shop", used: 0, limit: 0 };
    await this.expireStale(shopId);
    const key = `${shopId}|${this.month(this.clock)}`;
    const used = this.usage.get(key) ?? 0;
    if (this.rows.some((r) => r.shopId === shopId && r.status === "running")) return { ok: false, reason: "busy", used, limit };
    if (used >= limit) return { ok: false, reason: "limit", used, limit };
    this.usage.set(key, used + 1);
    const id = `plan-${++this.next}`;
    this.rows.push({ id, shopId, title: meta.title, goal: meta.goal, language: meta.language, status: "running", input: meta.input, data: null, error: null, createdAt: this.clock });
    return { ok: true, id, used: used + 1, limit };
  }

  async finish(id: string, data: FinishData): Promise<boolean> {
    if (this.failFinish) throw new Error("finish failed");
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.status !== "running") return false;
    row.status = "done";
    row.data = data;
    row.title = data.title;
    return true;
  }

  async fail(id: string, reason: string): Promise<void> {
    if (this.failFail) throw new Error("fail failed");
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.status !== "running") return;
    row.status = "failed";
    row.error = reason;
    const key = `${row.shopId}|${this.month(row.createdAt)}`;
    this.usage.set(key, Math.max((this.usage.get(key) ?? 0) - 1, 0));
  }

  async creditStatus(shopId: string): Promise<CreditStatus> {
    const limit = this.limit(shopId) ?? 0;
    const used = this.usage.get(`${shopId}|${this.month(this.clock)}`) ?? 0;
    return { used, limit, left: Math.max(limit - used, 0) };
  }

  async expireStale(shopId: string): Promise<void> {
    for (const row of this.rows) {
      if (row.shopId === shopId && row.status === "running" && row.createdAt < this.clock - 15 * 60_000) await this.fail(row.id, "timeout");
    }
  }
}
