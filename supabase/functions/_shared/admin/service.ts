// Every Admin action: checks the input, calls the database, writes the log. Reads are not logged; every
// change is (who, what, which shop, the numbers).
import { hasEmoji, normalizeBdPhone } from "../ai/text.ts";
import { normalizeBkashNumber } from "../billing/rules.ts";
import type { BillingDb } from "../billing/types.ts";
import type {
  AdminDb,
  ApplyResult,
  KnowledgePack,
  PackPatch,
  PlanPatch,
  SettingsPatch,
} from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[a-z0-9][a-z0-9_-]{1,40}$/;

export interface AdminDeps {
  admin: AdminDb;
  billing: BillingDb;
  /** Tells the owner about an approved or rejected payment. Never throws. */
  notify: (paymentId: string) => Promise<unknown>;
}

export interface AdminResult {
  status: number;
  body: Record<string, unknown>;
}

class Bad extends Error {}

const ok = (body: Record<string, unknown> = {}): AdminResult => ({ status: 200, body: { ok: true, ...body } });

function text(body: Record<string, unknown>, key: string, max: number, required = true): string {
  const value = body[key];
  if (value === undefined || value === null || value === "") {
    if (required) throw new Bad(`${key} is required.`);
    return "";
  }
  if (typeof value !== "string") throw new Bad(`${key} must be text.`);
  const trimmed = value.trim();
  if (required && trimmed === "") throw new Bad(`${key} is required.`);
  if (trimmed.length > max) throw new Bad(`${key} is too long (most ${max} characters).`);
  if (hasEmoji(trimmed)) throw new Bad(`${key} must not hold emoji.`);
  return trimmed;
}

function whole(body: Record<string, unknown>, key: string, min: number, max: number): number {
  const value = body[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Bad(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function optionalWhole(body: Record<string, unknown>, key: string, min: number, max: number): number | undefined {
  return body[key] === undefined ? undefined : whole(body, key, min, max);
}

function flag(body: Record<string, unknown>, key: string): boolean | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Bad(`${key} must be true or false.`);
  return value;
}

function uuid(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !UUID.test(value)) throw new Bad(`${key} is not valid.`);
  return value.toLowerCase();
}

function id(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !ID.test(value)) throw new Bad(`${key} is not valid.`);
  return value;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function limitOf(body: Record<string, unknown>, fallback = 50): number {
  return optionalWhole(body, "limit", 1, 100) ?? fallback;
}

function applied(result: ApplyResult, messages: Record<string, string>): AdminResult {
  if (result.ok) return ok(result.data ?? {});
  const code = result.error ?? "failed";
  return { status: 400, body: { ok: false, error: code, message: messages[code] ?? "That could not be done." } };
}

const KNOWLEDGE_KEYS = ["advantage_plus", "messages", "pixel", "reels", "learning_and_scaling"] as const;
const RUN_STATUSES = ["replied", "fallback_owner", "limit_reached", "skipped", "error"] as const;
const PAYMENT_FILTERS = ["pending", "approved", "rejected", "all"] as const;

export async function handleAdmin(deps: AdminDeps, adminId: string, body: Record<string, unknown>): Promise<AdminResult> {
  try {
    return await run(deps, adminId, body);
  } catch (error) {
    if (error instanceof Bad) return { status: 400, body: { ok: false, error: "bad_request", message: error.message } };
    throw error;
  }
}

async function run(deps: AdminDeps, adminId: string, body: Record<string, unknown>): Promise<AdminResult> {
  const { admin, billing } = deps;
  const log = (action: string, shopId: string | null, detail: Record<string, unknown>) =>
    admin.log({ adminId, action, shopId, detail });

  switch (body["action"]) {
    case "overview":
      return ok({ overview: await admin.overview() });

    case "ops":
      return ok({ ops: await admin.opsView() });

    // ---- payments ----
    case "payments": {
      const status = pick(body["status"], PAYMENT_FILTERS, "pending");
      return ok({ payments: await admin.listPayments(status, limitOf(body)) });
    }
    case "payment_approve": {
      const paymentId = uuid(body, "id");
      const result = await billing.approvePayment(paymentId, adminId, "admin");
      if (!result.ok) {
        return applied(result, {
          not_pending: "This payment was already decided.",
          shop_gone: "The shop of this payment was deleted.",
          no_payment: "Payment not found.",
        });
      }
      if (!result.already) {
        await log("payment_approve", null, { paymentId });
        await deps.notify(paymentId);
      }
      return ok({ already: result.already === true });
    }
    case "payment_reject": {
      const paymentId = uuid(body, "id");
      const reason = text(body, "reason", 300);
      const result = await billing.rejectPayment(paymentId, adminId, reason);
      if (!result.ok) {
        return applied(result, { not_pending: "This payment was already decided.", no_payment: "Payment not found." });
      }
      await log("payment_reject", null, { paymentId, reason });
      await deps.notify(paymentId);
      return ok();
    }

    // ---- shops ----
    case "shops":
      return ok({ shops: await admin.findShops(text(body, "query", 80, false), limitOf(body, 30)) });
    case "shop": {
      const detail = await admin.shopDetail(uuid(body, "shop_id"));
      return detail ? ok({ shop: detail }) : { status: 404, body: { ok: false, error: "not_found", message: "Shop not found." } };
    }
    case "grant_plan": {
      const shopId = uuid(body, "shop_id");
      const planId = id(body, "plan_id");
      const days = whole(body, "days", 1, 366);
      const note = text(body, "note", 200, false) || null;
      const result = await admin.grantPlan(shopId, planId, days, adminId, note);
      if (result.ok) await log("grant_plan", shopId, { planId, days, note });
      return applied(result, { unknown_plan: "That plan does not exist.", no_shop: "Shop not found.", bad_days: "Days must be 1 to 366." });
    }
    case "end_plan": {
      const shopId = uuid(body, "shop_id");
      const note = text(body, "note", 200, false) || null;
      const result = await admin.endPlan(shopId, adminId, note);
      if (result.ok) await log("end_plan", shopId, { note });
      return applied(result, { no_plan: "This shop has no plan.", no_shop: "Shop not found." });
    }
    case "credits": {
      const shopId = uuid(body, "shop_id");
      const delta = whole(body, "delta", -1_000_000, 1_000_000);
      if (delta === 0) throw new Bad("delta must not be 0.");
      const note = text(body, "note", 200);
      const result = await admin.addCredits(shopId, delta, note);
      if (result.ok) await log("credits", shopId, { delta, note });
      return applied(result, { below_zero: "The balance cannot go below zero.", no_shop: "Shop not found." });
    }

    // ---- plans, packs, billing settings ----
    case "plans":
      return ok({ ...(await admin.listPlans()), settings: await billing.getSettings() });
    case "plan_update": {
      const planId = id(body, "id");
      const patch: PlanPatch = {};
      if (body["name"] !== undefined) patch.name = text(body, "name", 40);
      const price = optionalWhole(body, "price_bdt", 0, 10_000_000);
      if (price !== undefined) patch.priceBdt = price;
      const replies = optionalWhole(body, "ai_replies_per_day", 0, 100_000);
      if (replies !== undefined) patch.aiRepliesPerDay = replies;
      const channels = optionalWhole(body, "channels", 0, 50);
      if (channels !== undefined) patch.channels = channels;
      const content = optionalWhole(body, "content_credits_per_month", 0, 100_000);
      if (content !== undefined) patch.contentCreditsPerMonth = content;
      const adPlans = optionalWhole(body, "ad_plans_per_month", 0, 10_000);
      if (adPlans !== undefined) patch.adPlansPerMonth = adPlans;
      const active = flag(body, "is_active");
      if (active !== undefined) patch.isActive = active;
      if (Object.keys(patch).length === 0) throw new Bad("Nothing to change.");
      if (!(await admin.updatePlan(planId, patch))) return { status: 404, body: { ok: false, error: "not_found", message: "Plan not found." } };
      await log("plan_update", null, { planId, ...patch });
      return ok();
    }
    case "pack_update": {
      const packId = id(body, "id");
      const patch: PackPatch = {};
      if (body["name"] !== undefined) patch.name = text(body, "name", 80);
      const replies = optionalWhole(body, "replies", 1, 1_000_000);
      if (replies !== undefined) patch.replies = replies;
      const price = optionalWhole(body, "price_bdt", 1, 10_000_000);
      if (price !== undefined) patch.priceBdt = price;
      const active = flag(body, "is_active");
      if (active !== undefined) patch.isActive = active;
      if (Object.keys(patch).length === 0) throw new Bad("Nothing to change.");
      if (!(await admin.updatePack(packId, patch))) return { status: 404, body: { ok: false, error: "not_found", message: "Pack not found." } };
      await log("pack_update", null, { packId, ...patch });
      return ok();
    }
    case "settings_update": {
      const current = await billing.getSettings();
      const patch: SettingsPatch = {};
      if (body["bkash_number"] !== undefined) {
        const raw = typeof body["bkash_number"] === "string" ? body["bkash_number"].trim() : "";
        const number = raw === "" ? "" : normalizeBkashNumber(raw);
        if (number === null) throw new Bad("bkash_number must be a Bangladesh mobile number like 01XXXXXXXXX.");
        patch.bkashNumber = number;
      }
      if (body["bkash_kind"] !== undefined) {
        if (body["bkash_kind"] !== "send_money" && body["bkash_kind"] !== "payment") throw new Bad("bkash_kind must be send_money or payment.");
        patch.bkashKind = body["bkash_kind"];
      }
      if (body["instructions"] !== undefined) patch.instructions = text(body, "instructions", 1500, false);
      const period = optionalWhole(body, "period_days", 1, 366);
      if (period !== undefined) patch.periodDays = period;
      const grace = optionalWhole(body, "grace_days", 0, 30);
      if (grace !== undefined) patch.graceDays = grace;
      const remind = optionalWhole(body, "remind_days", 0, 30);
      if (remind !== undefined) patch.remindDays = remind;
      const perDay = optionalWhole(body, "submits_per_day", 1, 100);
      if (perDay !== undefined) patch.submitsPerDay = perDay;
      const pending = optionalWhole(body, "max_pending", 1, 20);
      if (pending !== undefined) patch.maxPending = pending;
      const age = optionalWhole(body, "receipt_max_age_days", 1, 90);
      if (age !== undefined) patch.receiptMaxAgeDays = age;
      const auto = flag(body, "auto_approve");
      if (auto !== undefined) patch.autoApprove = auto;
      const enabled = flag(body, "enabled");
      if (enabled !== undefined) patch.enabled = enabled;
      if (Object.keys(patch).length === 0) throw new Bad("Nothing to change.");
      const next = { ...current, ...patch };
      if (next.enabled && next.bkashNumber === "") throw new Bad("Type the bKash number before switching payments on.");
      await admin.updateSettings(patch);
      await log("settings_update", null, { ...patch });
      return ok();
    }

    // ---- fraud network ----
    case "appeals": {
      const status = pick(body["status"], ["open", "resolved", "rejected", "all"] as const, "open");
      return ok({ appeals: await admin.listAppeals(status, limitOf(body)) });
    }
    case "appeal_resolve": {
      const appealId = uuid(body, "id");
      const status = pick(body["status"], ["resolved", "rejected"] as const, "rejected");
      if (body["status"] !== "resolved" && body["status"] !== "rejected") throw new Bad("status must be resolved or rejected.");
      const note = text(body, "note", 300, false);
      if (!(await admin.resolveAppeal(appealId, status, note))) return { status: 404, body: { ok: false, error: "not_found", message: "Appeal not found." } };
      await log("appeal_resolve", null, { appealId, status });
      return ok();
    }
    case "fraud_check": {
      const phone = normalizeBdPhone(text(body, "phone", 30));
      if (!phone.ok) throw new Bad("That is not a Bangladesh mobile number.");
      return ok({ check: await admin.fraudCheck(phone.normalized) });
    }
    case "fraud_clear": {
      const phone = normalizeBdPhone(text(body, "phone", 30));
      if (!phone.ok) throw new Bad("That is not a Bangladesh mobile number.");
      if (body["confirm"] !== true) throw new Bad("Confirm that you want to clear this number's record.");
      const cleared = await admin.fraudClear(phone.normalized);
      // The number itself is not written to the log, only that a record was cleared.
      await log("fraud_clear", null, { cleared });
      return ok({ cleared });
    }

    // ---- AI trace ----
    case "ai_runs": {
      const shopId = body["shop_id"] === undefined || body["shop_id"] === null || body["shop_id"] === "" ? null : uuid(body, "shop_id");
      const status = typeof body["status"] === "string" && body["status"] !== "" ? pick(body["status"], RUN_STATUSES, "error") : null;
      if (typeof body["status"] === "string" && body["status"] !== "" && !(RUN_STATUSES as readonly string[]).includes(body["status"])) {
        throw new Bad("status is not valid.");
      }
      return ok({ runs: await admin.listRuns({ shopId, status, limit: limitOf(body) }), summary: await admin.runSummary() });
    }

    // ---- config ----
    case "config":
      return ok({ seasons: await admin.listSeasons(), benchmarks: await admin.listBenchmarks(), pack: await admin.getKnowledgePack() });
    case "season_adjust": {
      const key = typeof body["key"] === "string" && /^[a-z][a-z0-9_]{1,40}$/.test(body["key"]) ? body["key"] : null;
      if (!key) throw new Bad("key is not valid.");
      const days = whole(body, "days", -1, 1);
      if (!(await admin.adjustSeason(key, days))) return { status: 404, body: { ok: false, error: "not_found", message: "Season not found." } };
      await log("season_adjust", null, { key, days });
      return ok();
    }
    case "benchmark_update": {
      const metric = pick(body["metric"], ["cpm", "cpc", "ctr", "cost_per_message"] as const, "cpm");
      if (body["metric"] !== metric) throw new Bad("metric is not valid.");
      const category = typeof body["category"] === "string" && /^[a-z]{3,20}$/.test(body["category"]) ? body["category"] : null;
      if (!category) throw new Bad("category is not valid.");
      const low = body["low"];
      const high = body["high"];
      if (typeof low !== "number" || typeof high !== "number" || !Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high < low) {
        throw new Bad("low and high must be numbers, high not below low.");
      }
      const basis = pick(body["basis"], ["placeholder", "measured"] as const, "placeholder");
      const note = text(body, "note", 300, false);
      await admin.upsertBenchmark({ metric, category, low, high, unit: metric === "ctr" ? "percent" : "bdt", basis, note });
      await log("benchmark_update", null, { metric, category, low, high, basis });
      return ok();
    }
    case "pack_publish": {
      const raw = body["sections"];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Bad("sections must be an object.");
      const sections: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!(KNOWLEDGE_KEYS as readonly string[]).includes(key)) throw new Bad(`${key} is not a section the writer reads.`);
        sections[key] = text({ [key]: value }, key, 4000);
      }
      if (Object.keys(sections).length === 0) throw new Bad("Give at least one section to change.");
      const sourceNote = text(body, "source_note", 1000, false);
      const version: KnowledgePack["version"] = await admin.publishKnowledgePack(sections, sourceNote);
      await log("pack_publish", null, { version, sections: Object.keys(sections) });
      return ok({ version });
    }
    default:
      return { status: 400, body: { ok: false, error: "unknown_action", message: "Unknown action." } };
  }
}
