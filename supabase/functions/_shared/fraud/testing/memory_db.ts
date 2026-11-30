// An in-memory copy of the fraud network rules in
// supabase/migrations/20261124000000_fraud_network.sql, for tests. It is NOT Postgres: it follows the
// SQL functions line by line (hash, event limits, flag rule, lookup limit, appeals), so a rule changed
// in one place must be changed in the other. The SQL itself has never been run (see PHASE-8.md).
import { normalizeBdPhone } from "../../ai/text.ts";
import { reportedOutcome } from "../rules.ts";
import type { AppealResult, AppealStartResult, AppealVerifyResult, FraudDb, FraudOutcome, LookupQuota, NetworkCheck } from "../types.ts";

export interface FraudSettings {
  flagMinCancelled: number;
  flagMinSellers: number;
  flagCountsReturned: boolean;
  maxEventsPerShopPhone: number;
  shopDailyNegativeLimit: number;
  lookupDailyLimit: number;
  appealDailyLimit: number;
  reporterMinDelivered: number;
  appealSmsDailyLimit: number;
  appealCodesPerPhoneDaily: number;
  appealCodeMinutes: number;
  appealCodeMaxTries: number;
  appealCustomerDailyLimit: number;
}

/** The defaults of the fraud_settings table. */
export const DEFAULT_SETTINGS: FraudSettings = {
  flagMinCancelled: 2,
  flagMinSellers: 1,
  flagCountsReturned: true,
  maxEventsPerShopPhone: 3,
  shopDailyNegativeLimit: 100,
  lookupDailyLimit: 30,
  appealDailyLimit: 5,
  reporterMinDelivered: 3,
  appealSmsDailyLimit: 300,
  appealCodesPerPhoneDaily: 3,
  appealCodeMinutes: 10,
  appealCodeMaxTries: 5,
  appealCustomerDailyLimit: 2,
};

export interface SignalRow {
  delivered: number;
  cancelled: number;
  returned: number;
}

export interface EventRow {
  orderRef: string;
  shopHash: string;
  phoneHash: string;
  outcome: FraudOutcome;
  counted: boolean;
  skippedReason: string | null;
  updatedAt: number;
}

export interface AppealRow {
  id: number;
  shopId: string | null;
  phoneHash: string;
  message: string;
  contact: string | null;
  status: "open" | "resolved" | "rejected";
  source: "shop" | "customer";
  verified: boolean;
  resolutionNote: string | null;
  createdAt: number;
}

export interface CodeRow {
  codeHash: string;
  expiresAt: number;
  tries: number;
}

/** An order as the back-fill reads it. */
export interface BackfillOrder {
  shopId: string;
  orderId: string;
  phone: string | null;
  status: string;
  source: string;
  at: number;
}

export interface BackfillResult {
  ok: boolean;
  reason?: "not_ready";
  processed: number;
  counted: number;
  capped: number;
  duplicate: number;
  skipped: number;
  more: boolean;
}

export type ApplyResult = "counted" | "capped" | "duplicate" | "skipped";

const encoder = new TextEncoder();

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function dhakaDay(ms: number): string {
  return new Date(ms + 6 * 3600_000).toISOString().slice(0, 10);
}

export class MemoryFraudDb implements FraudDb {
  settings: FraudSettings = { ...DEFAULT_SETTINGS };
  /** False: the Vault secret is missing, so nothing is hashed, recorded or answered. */
  keyPresent = true;
  secret = "test-hash-secret";
  clock = Date.UTC(2026, 10, 24, 6, 0, 0);

  signals = new Map<string, SignalRow>();
  events = new Map<string, EventRow>();
  lookups = new Map<string, number>();
  appeals: AppealRow[] = [];
  codes = new Map<string, CodeRow>();
  /** phone hash + day -> SMS codes sent */
  smsSent = new Map<string, number>();

  // ---- hashing -----------------------------------------------------------

  async hash(value: string): Promise<string | null> {
    return this.keyPresent ? await hmacHex(this.secret, value) : null;
  }

  async phoneHash(raw: string): Promise<string | null> {
    const phone = normalizeBdPhone(raw);
    return phone.ok ? await this.hash(`phone:${phone.normalized}`) : null;
  }

  // ---- recording (fraud_apply_event and the orders trigger) --------------

  async applyEvent(shopId: string, orderId: string, phone: string, outcome: FraudOutcome, at: number = this.clock): Promise<ApplyResult> {
    const phoneHash = await this.phoneHash(phone);
    const shopHash = await this.hash(`shop:${shopId}`);
    const orderRef = await this.hash(`order:${orderId}`);
    if (phoneHash === null || shopHash === null || orderRef === null) return "skipped";

    const old = this.events.get(orderRef);
    if (old) {
      if (old.outcome === outcome) return "duplicate";
      if (old.counted) {
        const row = this.signals.get(old.phoneHash);
        if (row) row[old.outcome] = Math.max(row[old.outcome] - 1, 0);
      }
    }

    let counted = true;
    let reason: string | null = null;
    const others = [...this.events.values()].filter((e) => e.orderRef !== orderRef);
    const samePair = others.filter((e) => e.shopHash === shopHash && e.phoneHash === phoneHash && e.counted).length;
    if (samePair >= this.settings.maxEventsPerShopPhone) {
      counted = false;
      reason = "shop_phone_cap";
    } else if (outcome === "cancelled" || outcome === "returned") {
      const recent = others.filter(
        (e) => e.shopHash === shopHash && (e.outcome === "cancelled" || e.outcome === "returned") && e.counted && e.updatedAt <= at && e.updatedAt > at - 24 * 3600_000,
      ).length;
      if (recent >= this.settings.shopDailyNegativeLimit) {
        counted = false;
        reason = "shop_daily_limit";
      } else {
        // Collusion defence: a shop with no delivered parcels in the network cannot flag anyone yet.
        const delivered = others.filter((e) => e.shopHash === shopHash && e.outcome === "delivered" && e.counted).length;
        if (delivered < this.settings.reporterMinDelivered) {
          counted = false;
          reason = "new_reporter";
        }
      }
    }

    this.events.set(orderRef, { orderRef, shopHash, phoneHash, outcome, counted, skippedReason: reason, updatedAt: at });
    if (!counted) return "capped";
    const row = this.signals.get(phoneHash) ?? { delivered: 0, cancelled: 0, returned: 0 };
    row[outcome] += 1;
    this.signals.set(phoneHash, row);
    return "counted";
  }

  /** The orders trigger: an order moved from one status to another. Never throws, like the trigger. */
  async recordStatusChange(order: { shopId: string; orderId: string; phone: string | null; source: string; from: string; to: string }): Promise<ApplyResult | "not_reported"> {
    const outcome = reportedOutcome(order.from, order.to, order.source);
    if (outcome === null) return "not_reported";
    try {
      return await this.applyEvent(order.shopId, order.orderId, order.phone ?? "", outcome);
    } catch {
      return "skipped";
    }
  }

  // ---- reading (fraud_state, fraud_check) --------------------------------

  async stateOf(phoneHash: string): Promise<{ delivered: number; cancelled: number; returned: number; flagged: boolean }> {
    const row = this.signals.get(phoneHash);
    if (!row) return { delivered: 0, cancelled: 0, returned: 0, flagged: false };
    const sellers = new Set(
      [...this.events.values()]
        .filter((e) => e.phoneHash === phoneHash && e.counted && (e.outcome === "cancelled" || (this.settings.flagCountsReturned && e.outcome === "returned")))
        .map((e) => e.shopHash),
    ).size;
    const bad = row.cancelled + (this.settings.flagCountsReturned ? row.returned : 0);
    return {
      delivered: row.delivered,
      cancelled: row.cancelled,
      returned: row.returned,
      flagged: bad >= this.settings.flagMinCancelled && sellers >= this.settings.flagMinSellers,
    };
  }

  async check(phone: string): Promise<NetworkCheck> {
    const norm = normalizeBdPhone(phone);
    if (!norm.ok) return { ready: true, valid: false, phone: null, delivered: 0, cancelled: 0, returned: 0, flagged: false };
    const hash = await this.phoneHash(norm.normalized);
    if (hash === null) return { ready: false, valid: true, phone: norm.normalized, delivered: 0, cancelled: 0, returned: 0, flagged: false };
    return { ready: true, valid: true, phone: norm.normalized, ...(await this.stateOf(hash)) };
  }

  // ---- limits and appeals --------------------------------------------------

  async consumeLookup(shopId: string): Promise<LookupQuota> {
    const key = `${shopId}|${dhakaDay(this.clock)}`;
    const used = this.lookups.get(key) ?? 0;
    const limit = this.settings.lookupDailyLimit;
    if (used >= limit) return { allowed: false, used, limit };
    this.lookups.set(key, used + 1);
    return { allowed: true, used: used + 1, limit };
  }

  async lookupStatus(shopId: string): Promise<{ used: number; limit: number }> {
    return { used: this.lookups.get(`${shopId}|${dhakaDay(this.clock)}`) ?? 0, limit: this.settings.lookupDailyLimit };
  }

  async submitAppeal(input: { shopId: string; phone: string; message: string; contact: string | null }): Promise<AppealResult> {
    if (!normalizeBdPhone(input.phone).ok) return { ok: false, reason: "invalid" };
    const phoneHash = await this.phoneHash(input.phone);
    if (phoneHash === null) return { ok: false, reason: "not_ready" };
    const today = this.appeals.filter((a) => a.shopId === input.shopId && a.createdAt >= this.clock - 24 * 3600_000).length;
    if (today >= this.settings.appealDailyLimit) return { ok: false, reason: "limit" };
    this.addAppeal({ shopId: input.shopId, phoneHash, message: input.message, contact: input.contact, source: "shop", verified: false });
    return { ok: true };
  }

  private addAppeal(a: { shopId: string | null; phoneHash: string; message: string; contact: string | null; source: "shop" | "customer"; verified: boolean }): void {
    this.appeals.push({
      id: this.appeals.length + 1,
      shopId: a.shopId,
      phoneHash: a.phoneHash,
      message: a.message.trim().slice(0, 1000),
      contact: a.contact,
      status: "open",
      source: a.source,
      verified: a.verified,
      resolutionNote: null,
      createdAt: this.clock,
    });
  }

  // ---- customer appeals with an SMS code (fraud_appeal_start / fraud_appeal_verify) ----------

  async appealStart(phone: string, code: string): Promise<AppealStartResult> {
    if (!normalizeBdPhone(phone).ok) return { ok: false, reason: "invalid" };
    if (!/^[0-9]{6}$/.test(code)) throw new Error("The code must be six digits.");
    const phoneHash = await this.phoneHash(phone);
    if (phoneHash === null) return { ok: false, reason: "not_ready" };

    const day = dhakaDay(this.clock);
    let total = 0;
    for (const [key, sent] of this.smsSent) if (key.endsWith(`|${day}`)) total += sent;
    if (total >= this.settings.appealSmsDailyLimit) return { ok: false, reason: "busy" };

    // Only a number the network has something on gets a code; the answer looks the same either way.
    const row = this.signals.get(phoneHash);
    if (!row || row.delivered + row.cancelled + row.returned === 0) return { ok: true, send: false };
    const key = `${phoneHash}|${day}`;
    if ((this.smsSent.get(key) ?? 0) >= this.settings.appealCodesPerPhoneDaily) return { ok: true, send: false };

    this.smsSent.set(key, (this.smsSent.get(key) ?? 0) + 1);
    this.codes.set(phoneHash, {
      codeHash: (await this.hash(`otp:${phoneHash}:${code}`)) as string,
      expiresAt: this.clock + this.settings.appealCodeMinutes * 60_000,
      tries: 0,
    });
    return { ok: true, send: true };
  }

  async appealVerify(input: { phone: string; code: string; message: string; contact: string | null }): Promise<AppealVerifyResult> {
    if (!normalizeBdPhone(input.phone).ok) return { ok: false, reason: "invalid" };
    const phoneHash = await this.phoneHash(input.phone);
    if (phoneHash === null) return { ok: false, reason: "not_ready" };

    const row = this.codes.get(phoneHash);
    if (!row || row.expiresAt < this.clock || row.tries >= this.settings.appealCodeMaxTries) return { ok: false, reason: "code" };
    if (row.codeHash !== (await this.hash(`otp:${phoneHash}:${input.code}`))) {
      row.tries += 1;
      return { ok: false, reason: "code" };
    }

    const today = this.appeals.filter((a) => a.source === "customer" && a.phoneHash === phoneHash && a.createdAt >= this.clock - 24 * 3600_000).length;
    if (today >= this.settings.appealCustomerDailyLimit) return { ok: false, reason: "limit" };

    this.addAppeal({ shopId: null, phoneHash, message: input.message, contact: input.contact, source: "customer", verified: true });
    this.codes.delete(phoneHash);
    return { ok: true };
  }

  // ---- operator functions (fraud_resolve_appeal, fraud_clear_phone) ---------------------------

  resolveAppeal(id: number, status: "resolved" | "rejected", note: string | null): boolean {
    const appeal = this.appeals.find((a) => a.id === id && a.status === "open");
    if (!appeal) return false;
    appeal.status = status;
    appeal.resolutionNote = note && note.trim() !== "" ? note.trim().slice(0, 1000) : null;
    return true;
  }

  /** Totals go to zero; the stored events stay, marked cleared, so a back-fill cannot load them again. */
  async clearPhone(phone: string): Promise<{ ok: boolean; eventsCleared?: number }> {
    const phoneHash = await this.phoneHash(phone);
    if (phoneHash === null) return { ok: false };
    let cleared = 0;
    for (const e of this.events.values()) {
      if (e.phoneHash === phoneHash && e.counted) {
        e.counted = false;
        e.skippedReason = "cleared";
        e.updatedAt = this.clock;
        cleared += 1;
      }
    }
    this.signals.delete(phoneHash);
    return { ok: true, eventsCleared: cleared };
  }

  // ---- back-fill (fraud_backfill_orders) -------------------------------------------------------

  async backfillOrders(orders: BackfillOrder[], limit = 5000): Promise<BackfillResult> {
    const empty = { processed: 0, counted: 0, capped: 0, duplicate: 0, skipped: 0, more: false };
    if (!this.keyPresent) return { ok: false, reason: "not_ready", ...empty };

    const wanted: BackfillOrder[] = [];
    for (const o of orders) {
      if (!["delivered", "cancelled", "returned"].includes(o.status) || o.source === "playground") continue;
      if (o.phone === null || !normalizeBdPhone(o.phone).ok) continue;
      const ref = await this.hash(`order:${o.orderId}`);
      if (ref !== null && this.events.has(ref)) continue;
      wanted.push(o);
    }
    // Delivered first, so a shop's own history is in place before its bad outcomes are judged.
    wanted.sort((a, b) => Number(b.status === "delivered") - Number(a.status === "delivered") || a.at - b.at);
    const batch = wanted.slice(0, Math.max(limit, 1));

    const result = { ...empty, processed: batch.length, more: batch.length >= Math.max(limit, 1) };
    for (const o of batch) {
      const applied = await this.applyEvent(o.shopId, o.orderId, o.phone ?? "", o.status as FraudOutcome, o.at);
      if (applied === "counted") result.counted += 1;
      else if (applied === "capped") result.capped += 1;
      else if (applied === "duplicate") result.duplicate += 1;
      else result.skipped += 1;
    }
    return { ok: true, ...result };
  }
}

/** A database with the reporter gate off, for tests that are not about it. */
export function plainDb(): MemoryFraudDb {
  const db = new MemoryFraudDb();
  db.settings.reporterMinDelivered = 0;
  return db;
}
