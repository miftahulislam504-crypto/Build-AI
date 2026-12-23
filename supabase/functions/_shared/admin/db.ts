// The AdminDb on Supabase. Uses the service role; only the admin function reaches it, after the operator
// check. Money and plan changes go through the billing database functions.
import { PAYMENT_COLUMNS, toPayment } from "../billing/db.ts";
import type { BillingDb } from "../billing/types.ts";
import type {
  AdminDb,
  AdminOverview,
  ApplyResult,
  AppealRow,
  BenchmarkRow,
  GrantRow,
  KnowledgePack,
  PackRow,
  PlanRow,
  RunRow,
  SeasonRow,
  ShopRow,
} from "./types.ts";
import { safeError } from "../log.ts";
import { collectHealth } from "../ops/health.ts";

// deno-lint-ignore no-explicit-any
type Client = any;

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`.slice(0, 200));
}

const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const SETTINGS_COLUMN: Record<string, string> = {
  enabled: "enabled",
  bkashNumber: "bkash_number",
  bkashKind: "bkash_kind",
  instructions: "instructions",
  periodDays: "period_days",
  graceDays: "grace_days",
  remindDays: "remind_days",
  submitsPerDay: "submits_per_day",
  maxPending: "max_pending",
  receiptMaxAgeDays: "receipt_max_age_days",
  autoApprove: "auto_approve",
};

const PLAN_COLUMN: Record<string, string> = {
  name: "name",
  priceBdt: "price_bdt",
  aiRepliesPerDay: "ai_replies_per_day",
  channels: "channels",
  contentCreditsPerMonth: "content_credits_per_month",
  adPlansPerMonth: "ad_plans_per_month",
  isActive: "is_active",
};

const PACK_COLUMN: Record<string, string> = { name: "name", replies: "replies", priceBdt: "price_bdt", isActive: "is_active" };

function columns(patch: Record<string, unknown>, map: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) if (map[key] && value !== undefined) out[map[key]] = value;
  return out;
}

async function countOpenAppeals(sb: Client): Promise<number> {
  const { data, error } = await sb.rpc("admin_open_appeal_count");
  if (error) fail("Could not count the reports", error);
  return num(data);
}

async function count(sb: Client, table: string, filter: (q: Client) => Client): Promise<number> {
  const { count: n, error } = await filter(sb.from(table).select("*", { count: "exact", head: true }));
  if (error) fail(`Could not count ${table}`, error);
  return n ?? 0;
}

function applyResult(data: Record<string, unknown> | null, pick: Record<string, string>): ApplyResult {
  if (data?.["ok"] === true) {
    const out: Record<string, unknown> = {};
    for (const [from, to] of Object.entries(pick)) if (data[from] !== undefined) out[to] = data[from];
    return { ok: true, data: out };
  }
  return { ok: false, error: typeof data?.["error"] === "string" ? (data["error"] as string) : "failed" };
}

export function createSupabaseAdminDb(sb: Client, billing: BillingDb): AdminDb {
  return {
    async isAdmin(userId) {
      const { data } = await sb.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
      return !!data;
    },

    async overview(): Promise<AdminOverview> {
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const [pendingPayments, openAppeals, shops, shopsWithPlan, runs24h, runErrors24h] = await Promise.all([
        count(sb, "payments", (q) => q.eq("status", "pending")),
        countOpenAppeals(sb),
        count(sb, "shops", (q) => q),
        count(sb, "shops", (q) => q.not("plan_id", "is", null)),
        count(sb, "ai_runs", (q) => q.gte("created_at", since)),
        count(sb, "ai_runs", (q) => q.gte("created_at", since).eq("status", "error")),
      ]);
      return { pendingPayments, openAppeals, shops, shopsWithPlan, runs24h, runErrors24h };
    },

    async opsView() {
      const [health, snapshot] = await Promise.all([collectHealth(sb), sb.rpc("admin_ops_snapshot")]);
      if (snapshot.error) fail("Could not read the system health", snapshot.error);
      return {
        checkedAt: health?.checked_at ?? null,
        problems: health ? health.problems : null,
        snapshot: (snapshot.data ?? {}) as Record<string, unknown>,
      };
    },

    async listPayments(status, limit) {
      let query = sb.from("payments").select(PAYMENT_COLUMNS).order("created_at", { ascending: false }).limit(limit);
      if (status !== "all") query = query.eq("status", status);
      const { data, error } = await query;
      if (error) fail("Could not read the payments", error);
      return (data ?? []).map(toPayment);
    },

    async findShops(query, limit): Promise<ShopRow[]> {
      const { data, error } = await sb.rpc("admin_find_shops", { p_query: query || null, p_limit: limit });
      if (error) fail("Could not search the shops", error);
      return (data ?? []).map((r: Record<string, unknown>): ShopRow => ({
        shopId: str(r["shop_id"]),
        shopName: str(r["shop_name"]),
        ownerEmail: strOrNull(r["owner_email"]),
        planId: strOrNull(r["plan_id"]),
        planExpiresAt: strOrNull(r["plan_expires_at"]),
        aiState: str(r["ai_state"]),
        createdAt: str(r["created_at"]),
      }));
    },

    async shopDetail(shopId) {
      const shop = await billing.getShopBilling(shopId);
      if (!shop) return null;
      const [owner, usage, grants, payments] = await Promise.all([
        sb.auth.admin.getUserById(shop.ownerId),
        sb.from("usage").select("day, ai_replies, credit_replies").eq("shop_id", shopId).order("day", { ascending: false }).limit(7),
        sb.from("plan_grants").select("kind, plan_id, starts_at, ends_at, note, created_at").eq("shop_id", shopId)
          .order("created_at", { ascending: false }).limit(10),
        sb.from("payments").select(PAYMENT_COLUMNS).eq("shop_id", shopId).order("created_at", { ascending: false }).limit(10),
      ]);
      if (usage.error) fail("Could not read the usage", usage.error);
      if (grants.error) fail("Could not read the plan history", grants.error);
      if (payments.error) fail("Could not read the payments", payments.error);
      return {
        billing: shop,
        ownerEmail: owner.data?.user?.email ?? null,
        usage: (usage.data ?? []).map((r: Record<string, unknown>) => ({ day: str(r["day"]), aiReplies: num(r["ai_replies"]), creditReplies: num(r["credit_replies"]) })),
        grants: (grants.data ?? []).map((r: Record<string, unknown>): GrantRow => ({
          kind: str(r["kind"]), planId: strOrNull(r["plan_id"]), startsAt: strOrNull(r["starts_at"]), endsAt: strOrNull(r["ends_at"]),
          note: strOrNull(r["note"]), createdAt: str(r["created_at"]),
        })),
        payments: (payments.data ?? []).map(toPayment),
      };
    },

    async grantPlan(shopId, planId, days, by, note) {
      const { data, error } = await sb.rpc("billing_grant_plan", {
        p_shop: shopId, p_plan: planId, p_days: days, p_kind: "admin", p_payment: null, p_note: note, p_by: by,
      });
      if (error) fail("Could not give the plan", error);
      return applyResult(data, { plan_id: "planId", ends_at: "endsAt" });
    },

    async endPlan(shopId, by, note) {
      const { data, error } = await sb.rpc("billing_end_plan", { p_shop: shopId, p_by: by, p_note: note });
      if (error) fail("Could not end the plan", error);
      return applyResult(data, {});
    },

    async addCredits(shopId, delta, note) {
      const { data, error } = await sb.rpc("billing_add_credits", {
        p_shop: shopId, p_delta: delta, p_kind: "adjustment", p_payment: null, p_note: note,
      });
      if (error) fail("Could not change the credits", error);
      return applyResult(data, { balance: "balance" });
    },

    async listPlans() {
      const [plans, packs] = await Promise.all([
        sb.from("plans").select("id, name, ai_replies_per_day, channels, content_credits_per_month, ad_plans_per_month, price_bdt, is_active").order("sort_order"),
        sb.from("message_packs").select("id, name, replies, price_bdt, is_active").order("sort_order"),
      ]);
      if (plans.error) fail("Could not read the plans", plans.error);
      if (packs.error) fail("Could not read the packs", packs.error);
      return {
        plans: (plans.data ?? []).map((p: Record<string, unknown>): PlanRow => ({
          id: str(p["id"]), name: str(p["name"]), aiRepliesPerDay: num(p["ai_replies_per_day"]), channels: num(p["channels"]),
          contentCreditsPerMonth: num(p["content_credits_per_month"]), adPlansPerMonth: num(p["ad_plans_per_month"]),
          priceBdt: num(p["price_bdt"]), isActive: p["is_active"] === true,
        })),
        packs: (packs.data ?? []).map((p: Record<string, unknown>): PackRow => ({
          id: str(p["id"]), name: str(p["name"]), replies: num(p["replies"]), priceBdt: num(p["price_bdt"]), isActive: p["is_active"] === true,
        })),
      };
    },

    async updatePlan(id, patch) {
      const { data, error } = await sb.from("plans").update(columns(patch, PLAN_COLUMN)).eq("id", id).select("id");
      if (error) fail("Could not change the plan", error);
      return (data ?? []).length > 0;
    },

    async updatePack(id, patch) {
      const { data, error } = await sb.from("message_packs").update(columns(patch, PACK_COLUMN)).eq("id", id).select("id");
      if (error) fail("Could not change the pack", error);
      return (data ?? []).length > 0;
    },

    async updateSettings(patch) {
      const { error } = await sb.from("billing_settings")
        .update({ ...columns(patch, SETTINGS_COLUMN), updated_at: new Date().toISOString() }).eq("id", 1);
      if (error) fail("Could not save the settings", error);
    },

    async listAppeals(status, limit): Promise<AppealRow[]> {
      const { data, error } = await sb.rpc("admin_list_appeals", { p_status: status, p_limit: limit });
      if (error) fail("Could not read the reports", error);
      return (data ?? []).map((r: Record<string, unknown>) => ({
        id: str(r["id"]), createdAt: str(r["created_at"]), source: str(r["source"]), verified: r["verified"] === true,
        status: str(r["status"]), message: str(r["message"]), contact: strOrNull(r["contact"]),
      }));
    },

    async resolveAppeal(id, status, note) {
      const { data, error } = await sb.rpc("fraud_resolve_appeal", { p_id: id, p_status: status, p_note: note || null });
      if (error) fail("Could not close the report", error);
      return data === true;
    },

    async fraudCheck(phone) {
      const { data, error } = await sb.rpc("fraud_check", { p_phone: phone });
      if (error) fail("Could not check the number", error);
      return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    },

    async fraudClear(phone) {
      const { data, error } = await sb.rpc("fraud_clear_phone", { p_phone: phone });
      if (error) fail("Could not clear the number", error);
      return data?.ok === true;
    },

    async listRuns(filter): Promise<RunRow[]> {
      let query = sb.from("ai_runs")
        .select("id, shop_id, channel, model, status, llm_calls, input_tokens, output_tokens, tools, guard_failures, latency_ms, created_at")
        .order("created_at", { ascending: false }).limit(filter.limit);
      if (filter.shopId) query = query.eq("shop_id", filter.shopId);
      if (filter.status) query = query.eq("status", filter.status);
      const { data, error } = await query;
      if (error) fail("Could not read the AI runs", error);
      return (data ?? []).map((r: Record<string, unknown>) => ({
        id: str(r["id"]), shopId: str(r["shop_id"]), channel: str(r["channel"]), model: strOrNull(r["model"]), status: str(r["status"]),
        llmCalls: num(r["llm_calls"]), inputTokens: num(r["input_tokens"]), outputTokens: num(r["output_tokens"]),
        tools: list(r["tools"]), guardFailures: list(r["guard_failures"]),
        latencyMs: typeof r["latency_ms"] === "number" ? r["latency_ms"] : null, createdAt: str(r["created_at"]),
      }));
    },

    async runSummary() {
      // Counted in the database. The old way read the first rows and tallied them here, and the API returns at most
      // 1000 rows, so a busy day came out too low.
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const { data, error } = await sb.rpc("ai_run_summary", { p_since: since });
      if (error) fail("Could not read the AI runs", error);
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({ status: str(row["status"]), count: num(row["runs"]) }));
    },

    async listSeasons(): Promise<SeasonRow[]> {
      const { data, error } = await sb.from("content_seasons").select("key, name_en, kind, month, day, date_adjust_days, active").order("sort_order");
      if (error) fail("Could not read the seasons", error);
      return (data ?? []).map((r: Record<string, unknown>) => ({
        key: str(r["key"]), nameEn: str(r["name_en"]), kind: str(r["kind"]), month: num(r["month"]), day: num(r["day"]),
        dateAdjustDays: num(r["date_adjust_days"]), active: r["active"] === true,
      }));
    },

    async adjustSeason(key, days) {
      const { data, error } = await sb.from("content_seasons").update({ date_adjust_days: days }).eq("key", key).select("key");
      if (error) fail("Could not change the season", error);
      return (data ?? []).length > 0;
    },

    async listBenchmarks(): Promise<BenchmarkRow[]> {
      const { data, error } = await sb.from("ad_benchmarks").select("metric, category, low, high, unit, basis, note").order("metric").order("category");
      if (error) fail("Could not read the benchmarks", error);
      return (data ?? []).map((r: Record<string, unknown>) => ({
        metric: str(r["metric"]), category: str(r["category"]), low: num(r["low"]), high: num(r["high"]),
        unit: str(r["unit"]), basis: str(r["basis"]), note: str(r["note"]),
      }));
    },

    async upsertBenchmark(row) {
      const { error } = await sb.from("ad_benchmarks").upsert(
        { ...row, updated_at: new Date().toISOString() },
        { onConflict: "metric,category" },
      );
      if (error) fail("Could not save the benchmark", error);
    },

    async getKnowledgePack(): Promise<KnowledgePack | null> {
      const { data, error } = await sb.from("ad_knowledge_pack").select("version, as_of, sections, source_note").eq("active", true).maybeSingle();
      if (error) fail("Could not read the knowledge pack", error);
      if (!data) return null;
      const sections: Record<string, string> = {};
      for (const [key, value] of Object.entries((data.sections ?? {}) as Record<string, unknown>)) if (typeof value === "string") sections[key] = value;
      return { version: num(data.version), asOf: str(data.as_of), sections, sourceNote: str(data.source_note) };
    },

    async publishKnowledgePack(sections, sourceNote) {
      const { data, error } = await sb.rpc("admin_publish_knowledge_pack", { p_sections: sections, p_source_note: sourceNote });
      if (error) fail("Could not publish the knowledge pack", error);
      return num(data);
    },

    async log(entry) {
      const { error } = await sb.from("admin_log").insert({
        admin_id: entry.adminId, action: entry.action, shop_id: entry.shopId, detail: entry.detail,
      });
      // A failed log line must not undo a change that was already made.
      if (error) console.error("admin log failed:", safeError(error, 120));
    },
  };
}
