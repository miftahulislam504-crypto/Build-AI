// An in-memory AdminDb for tests. Payments, shops, plans and credits are the MemoryBillingDb's, so an
// admin action and a billing action see the same state.
import { MemoryBillingDb } from "../../billing/testing/memory_db.ts";
import type {
  AdminDb,
  AdminOverview,
  ApplyResult,
  AppealRow,
  BenchmarkRow,
  KnowledgePack,
  LogEntry,
  OpsView,
  PackPatch,
  PlanPatch,
  PlanRow,
  RunFilter,
  RunRow,
  SeasonRow,
  SettingsPatch,
  ShopDetail,
  ShopRow,
} from "../types.ts";

export class MemoryAdminDb implements AdminDb {
  admins = new Set<string>();
  appeals: AppealRow[] = [];
  runs: RunRow[] = [];
  seasons: SeasonRow[] = [];
  benchmarks: BenchmarkRow[] = [];
  pack: KnowledgePack | null = null;
  clearedPhones: string[] = [];
  logs: LogEntry[] = [];
  planActive = new Map<string, boolean>();
  ops: OpsView = { checkedAt: null, problems: [], snapshot: {} };

  readonly billing: MemoryBillingDb;

  constructor(billing: MemoryBillingDb) {
    this.billing = billing;
  }

  isAdmin(userId: string) {
    return Promise.resolve(this.admins.has(userId));
  }

  overview(): Promise<AdminOverview> {
    return Promise.resolve({
      pendingPayments: this.billing.payments.filter((p) => p.status === "pending").length,
      openAppeals: this.appeals.filter((a) => a.status === "open").length,
      shops: this.billing.shops.size,
      shopsWithPlan: [...this.billing.shops.values()].filter((s) => s.planId).length,
      runs24h: this.runs.length,
      runErrors24h: this.runs.filter((r) => r.status === "error").length,
    });
  }

  opsView(): Promise<OpsView> {
    return Promise.resolve(this.ops);
  }

  listPayments(status: string, limit: number) {
    return Promise.resolve(this.billing.payments.filter((p) => status === "all" || p.status === status).slice(0, limit));
  }

  findShops(query: string, limit: number): Promise<ShopRow[]> {
    const q = query.toLowerCase();
    return Promise.resolve(
      [...this.billing.shops.values()]
        .filter((s) => q === "" || s.name.toLowerCase().includes(q) || `${s.ownerId}@mail.test`.includes(q))
        .slice(0, limit)
        .map((s) => ({
          shopId: s.id, shopName: s.name, ownerEmail: `${s.ownerId}@mail.test`, planId: s.planId, planExpiresAt: s.planExpiresAt,
          aiState: s.aiState, createdAt: this.billing.now.toISOString(),
        })),
    );
  }

  async shopDetail(shopId: string): Promise<ShopDetail | null> {
    const billing = await this.billing.getShopBilling(shopId);
    if (!billing) return null;
    return {
      billing, ownerEmail: `${billing.ownerId}@mail.test`, usage: [],
      grants: this.billing.grants.filter((g) => g.shopId === shopId).map((g) => ({
        kind: g.kind, planId: g.planId, startsAt: g.startsAt, endsAt: g.endsAt, note: null, createdAt: g.createdAt,
      })),
      payments: this.billing.payments.filter((p) => p.shopId === shopId),
    };
  }

  grantPlan(shopId: string, planId: string, days: number): Promise<ApplyResult> {
    const shop = this.billing.shops.get(shopId);
    if (!shop) return Promise.resolve({ ok: false, error: "no_shop" });
    if (!this.billing.plans.some((p) => p.id === planId)) return Promise.resolve({ ok: false, error: "unknown_plan" });
    const result = this.billing.grantPlan(shop, planId, days, "admin");
    return Promise.resolve({ ok: true, data: { planId, endsAt: result.endsAt } });
  }

  endPlan(shopId: string): Promise<ApplyResult> {
    const shop = this.billing.shops.get(shopId);
    if (!shop) return Promise.resolve({ ok: false, error: "no_shop" });
    if (!shop.planId) return Promise.resolve({ ok: false, error: "no_plan" });
    this.billing.grants.push({ shopId, planId: shop.planId, kind: "ended", startsAt: null, endsAt: this.billing.now.toISOString(), createdAt: this.billing.now.toISOString() });
    shop.planId = null;
    shop.planExpiresAt = null;
    shop.aiState = "off";
    return Promise.resolve({ ok: true });
  }

  addCredits(shopId: string, delta: number): Promise<ApplyResult> {
    const shop = this.billing.shops.get(shopId);
    if (!shop) return Promise.resolve({ ok: false, error: "no_shop" });
    const balance = shop.credits - shop.creditsUsed;
    if (balance + delta < 0) return Promise.resolve({ ok: false, error: "below_zero" });
    this.billing.addCredits(shop, delta);
    return Promise.resolve({ ok: true, data: { balance: balance + delta } });
  }

  listPlans() {
    const plans: PlanRow[] = this.billing.plans.map((p) => ({ ...p, isActive: this.planActive.get(p.id) ?? true }));
    return Promise.resolve({ plans, packs: this.billing.packs.map((p) => ({ ...p, isActive: true })) });
  }

  updatePlan(id: string, patch: PlanPatch) {
    const plan = this.billing.plans.find((p) => p.id === id);
    if (!plan) return Promise.resolve(false);
    const { isActive, ...rest } = patch;
    Object.assign(plan, rest);
    if (isActive !== undefined) this.planActive.set(id, isActive);
    return Promise.resolve(true);
  }

  updatePack(id: string, patch: PackPatch) {
    const pack = this.billing.packs.find((p) => p.id === id);
    if (!pack) return Promise.resolve(false);
    const { isActive: _ignored, ...rest } = patch;
    Object.assign(pack, rest);
    return Promise.resolve(true);
  }

  updateSettings(patch: SettingsPatch) {
    Object.assign(this.billing.settings, patch);
    return Promise.resolve();
  }

  listAppeals(status: string, limit: number) {
    return Promise.resolve(this.appeals.filter((a) => status === "all" || a.status === status).slice(0, limit));
  }

  resolveAppeal(id: string, status: "resolved" | "rejected") {
    const appeal = this.appeals.find((a) => a.id === id && a.status === "open");
    if (!appeal) return Promise.resolve(false);
    appeal.status = status;
    return Promise.resolve(true);
  }

  fraudCheck() {
    return Promise.resolve({ delivered: 3, cancelled: 2, returned: 0 });
  }

  fraudClear(phone: string) {
    this.clearedPhones.push(phone);
    return Promise.resolve(true);
  }

  listRuns(filter: RunFilter) {
    return Promise.resolve(
      this.runs.filter((r) => (!filter.shopId || r.shopId === filter.shopId) && (!filter.status || r.status === filter.status)).slice(0, filter.limit),
    );
  }

  runSummary() {
    const tally = new Map<string, number>();
    for (const r of this.runs) tally.set(r.status, (tally.get(r.status) ?? 0) + 1);
    return Promise.resolve([...tally.entries()].map(([status, count]) => ({ status, count })));
  }

  listSeasons() {
    return Promise.resolve(this.seasons);
  }

  adjustSeason(key: string, days: number) {
    const season = this.seasons.find((s) => s.key === key);
    if (!season) return Promise.resolve(false);
    season.dateAdjustDays = days;
    return Promise.resolve(true);
  }

  listBenchmarks() {
    return Promise.resolve(this.benchmarks);
  }

  upsertBenchmark(row: BenchmarkRow) {
    const at = this.benchmarks.findIndex((b) => b.metric === row.metric && b.category === row.category);
    if (at >= 0) this.benchmarks[at] = row;
    else this.benchmarks.push(row);
    return Promise.resolve();
  }

  getKnowledgePack() {
    return Promise.resolve(this.pack);
  }

  publishKnowledgePack(sections: Record<string, string>, sourceNote: string) {
    const version = (this.pack?.version ?? 0) + 1;
    this.pack = { version, asOf: "2026-11-28", sections: { ...(this.pack?.sections ?? {}), ...sections }, sourceNote };
    return Promise.resolve(version);
  }

  log(entry: LogEntry) {
    this.logs.push(entry);
    return Promise.resolve();
  }
}
