// An in-memory BillingDb for tests. It follows the database functions of migration 20261129000000_billing.sql
// step by step (rate limits, one TrxID once, the match, the plan end date), but it is not Postgres: the real
// functions still need a run against a database (see docs/phases/PHASE-11.md).
import { nextPlanEnd } from "../rules.ts";
import type {
  BillingDb,
  BillingSettings,
  DecisionOutcome,
  DueNotice,
  NoticeKind,
  PackOffer,
  PaymentRecord,
  PlanOffer,
  ReceiptArgs,
  ReceiptOutcome,
  ShopBilling,
  SubmitArgs,
  SubmitOutcome,
} from "../types.ts";

export const SETTINGS: BillingSettings = {
  enabled: true,
  bkashNumber: "01711111111",
  bkashKind: "send_money",
  instructions: "",
  periodDays: 30,
  graceDays: 2,
  remindDays: 3,
  submitsPerDay: 10,
  maxPending: 3,
  receiptMaxAgeDays: 14,
  autoApprove: false,
};

export const PLANS: PlanOffer[] = [
  { id: "starter", name: "Starter", aiRepliesPerDay: 30, channels: 1, contentCreditsPerMonth: 20, adPlansPerMonth: 1, priceBdt: 399 },
  { id: "growth", name: "Growth", aiRepliesPerDay: 100, channels: 2, contentCreditsPerMonth: 60, adPlansPerMonth: 3, priceBdt: 1199 },
];

export const PACKS: PackOffer[] = [
  { id: "pack-300", name: "300 extra messages", replies: 300, priceBdt: 299 },
  { id: "pack-1000", name: "1,000 extra messages", replies: 1000, priceBdt: 999 },
];

interface ShopState {
  id: string;
  name: string;
  ownerId: string;
  planId: string | null;
  planExpiresAt: string | null;
  aiState: string;
  credits: number;
  creditsUsed: number;
}

interface Received {
  trxId: string;
  amount: number;
  sender: string | null;
  receivedAt: string;
  claimedPaymentId: string | null;
}

export interface Grant {
  shopId: string;
  planId: string | null;
  kind: "purchase" | "admin" | "expired" | "ended";
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}

export class MemoryBillingDb implements BillingDb {
  settings: BillingSettings = { ...SETTINGS };
  plans: PlanOffer[] = PLANS.map((p) => ({ ...p }));
  packs: PackOffer[] = PACKS.map((p) => ({ ...p }));
  shops = new Map<string, ShopState>();
  payments: PaymentRecord[] = [];
  received = new Map<string, Received>();
  grants: Grant[] = [];
  notices = new Set<string>();
  now = new Date("2026-11-28T06:00:00Z");
  private nextId = 1;

  addShop(id: string, patch: Partial<ShopState> = {}): ShopState {
    const shop: ShopState = {
      id, name: `Shop ${id}`, ownerId: `owner-${id}`, planId: null, planExpiresAt: null, aiState: "off", credits: 0, creditsUsed: 0,
      ...patch,
    };
    this.shops.set(id, shop);
    return shop;
  }

  advanceDays(days: number): void {
    this.now = new Date(this.now.getTime() + days * 86_400_000);
  }

  private id(): string {
    return `pay-${this.nextId++}`;
  }

  getSettings(): Promise<BillingSettings> {
    return Promise.resolve({ ...this.settings });
  }

  getOffers() {
    return Promise.resolve({ plans: this.plans.map((p) => ({ ...p })), packs: this.packs.map((p) => ({ ...p })) });
  }

  getShopBilling(shopId: string): Promise<ShopBilling | null> {
    const s = this.shops.get(shopId);
    if (!s) return Promise.resolve(null);
    const plan = this.plans.find((p) => p.id === s.planId);
    return Promise.resolve({
      shopId: s.id, shopName: s.name, ownerId: s.ownerId, planId: s.planId, planName: plan?.name ?? null,
      planExpiresAt: s.planExpiresAt, aiState: s.aiState, extraMessages: Math.max(0, s.credits - s.creditsUsed),
    });
  }

  listPayments(shopId: string, limit: number) {
    const rows = this.payments.filter((p) => p.shopId === shopId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
    return Promise.resolve(rows.map((p) => ({
      id: p.id, kind: p.kind, productName: p.productName, amountBdt: p.amountBdt, trxId: p.trxId, status: p.status,
      note: p.note, createdAt: p.createdAt, decidedAt: p.decidedAt,
    })));
  }

  getPayment(paymentId: string) {
    const p = this.payments.find((x) => x.id === paymentId);
    return Promise.resolve(p ? { ...p } : null);
  }

  submitPayment(args: SubmitArgs): Promise<SubmitOutcome> {
    const fail = (error: Extract<SubmitOutcome, { ok: false }>["error"]): Promise<SubmitOutcome> => Promise.resolve({ ok: false, error });
    const set = this.settings;
    if (!set.enabled) return fail("disabled");
    const shop = this.shops.get(args.shopId);
    if (!shop) return fail("no_shop");

    const mine = this.payments.filter((p) => p.shopId === args.shopId);
    const dhakaDay = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
    const today = mine.filter((p) => dhakaDay(new Date(p.createdAt)) === dhakaDay(this.now)).length;
    if (today >= set.submitsPerDay) return fail("too_many");
    if (mine.filter((p) => p.status === "pending").length >= set.maxPending) return fail("too_many_pending");

    let name: string;
    let amount: number;
    let quantity: number | null = null;
    let days: number | null = null;
    if (args.kind === "plan") {
      const plan = this.plans.find((p) => p.id === args.productId);
      if (!plan) return fail("unknown_product");
      name = plan.name; amount = plan.priceBdt; days = set.periodDays;
    } else {
      const pack = this.packs.find((p) => p.id === args.productId);
      if (!pack) return fail("unknown_product");
      if (!shop.planId) return fail("plan_needed");
      name = pack.name; amount = pack.priceBdt; quantity = pack.replies;
    }
    if (this.payments.some((p) => p.trxId === args.trxId && p.status !== "rejected")) return fail("trx_used");

    const record: PaymentRecord = {
      id: this.id(), shopId: shop.id, shopName: shop.name, kind: args.kind, productId: args.productId, productName: name,
      amountBdt: amount, periodDays: days, quantity, trxId: args.trxId, senderPhone: args.senderPhone, status: "pending",
      verifiedBy: null, note: null, createdAt: this.now.toISOString(), decidedAt: null,
    };
    this.payments.push(record);
    this.tryMatch(record);
    return Promise.resolve({ ok: true, paymentId: record.id, status: record.status, note: record.note });
  }

  receiveSms(args: ReceiptArgs): Promise<ReceiptOutcome> {
    const trx = args.trxId.toUpperCase();
    if (!/^[A-Z0-9]{8,12}$/.test(trx)) return Promise.resolve({ ok: false, error: "bad_trx" });
    if (!(args.amount > 0)) return Promise.resolve({ ok: false, error: "bad_amount" });
    const duplicate = this.received.has(trx);
    if (!duplicate) {
      const at = args.at ? new Date(Math.min(new Date(args.at).getTime(), this.now.getTime())) : this.now;
      this.received.set(trx, { trxId: trx, amount: args.amount, sender: args.senderPhone, receivedAt: at.toISOString(), claimedPaymentId: null });
    }
    const pending = this.payments.find((p) => p.trxId === trx && p.status === "pending");
    const result = pending ? this.tryMatch(pending) : null;
    return Promise.resolve({ ok: true, duplicate, matched: result === "approved", paymentId: pending?.id ?? null, result });
  }

  /** The database's billing_try_match. */
  private tryMatch(pay: PaymentRecord): string {
    if (pay.status !== "pending") return "not_pending";
    const rec = this.received.get(pay.trxId);
    if (!rec) return "no_receipt";
    if (rec.claimedPaymentId && rec.claimedPaymentId !== pay.id) return "receipt_used";
    const set = this.settings;
    if (new Date(rec.receivedAt).getTime() < this.now.getTime() - set.receiptMaxAgeDays * 86_400_000) {
      pay.note = `The bKash message for this TrxID is older than ${set.receiptMaxAgeDays} days.`;
      return "too_old";
    }
    if (rec.amount < pay.amountBdt) {
      pay.note = `The bKash message says Tk ${rec.amount}, the price is Tk ${pay.amountBdt}.`;
      return "amount_low";
    }
    if (rec.sender && rec.sender !== pay.senderPhone) {
      pay.note = "The bKash message is from another number than the one typed.";
      return "sender_differs";
    }
    if (!set.autoApprove) {
      pay.note = `The bKash message matches (Tk ${rec.amount}, TrxID ${rec.trxId}). Safe to approve.`;
      return "matched_waiting";
    }
    rec.claimedPaymentId = pay.id;
    const result = this.approveNow(pay, null, "sms");
    if (!result.ok) {
      rec.claimedPaymentId = null;
      pay.note = `Matched, but it could not be applied: ${result.error}`;
      return "apply_failed";
    }
    return "approved";
  }

  private approveNow(pay: PaymentRecord, by: string | null, via: "admin" | "sms"): DecisionOutcome {
    if (pay.status === "approved") return { ok: true, already: true };
    if (pay.status !== "pending") return { ok: false, error: "not_pending" };
    if (!pay.shopId) return { ok: false, error: "shop_gone" };
    const shop = this.shops.get(pay.shopId);
    if (!shop) return { ok: false, error: "no_shop" };
    if (pay.kind === "plan") {
      this.grantPlan(shop, pay.productId, pay.periodDays ?? 30, "purchase");
    } else {
      this.addCredits(shop, pay.quantity ?? 0);
    }
    pay.status = "approved";
    pay.verifiedBy = via;
    pay.decidedAt = this.now.toISOString();
    if (via === "sms") pay.note = null;
    void by;
    return { ok: true, already: false };
  }

  /** billing_grant_plan */
  grantPlan(shop: ShopState, planId: string, days: number, kind: "purchase" | "admin"): { startsAt: string; endsAt: string } {
    const end = nextPlanEnd(this.now, { planId: shop.planId, expiresAt: shop.planExpiresAt }, planId, days);
    const start = new Date(end.getTime() - days * 86_400_000);
    shop.planId = planId;
    shop.planExpiresAt = end.toISOString();
    if (shop.aiState === "off" || shop.aiState === "limit_reached") shop.aiState = "active";
    this.grants.push({ shopId: shop.id, planId, kind, startsAt: start.toISOString(), endsAt: end.toISOString(), createdAt: this.now.toISOString() });
    return { startsAt: start.toISOString(), endsAt: end.toISOString() };
  }

  /** billing_add_credits (the purchase path) */
  addCredits(shop: ShopState, delta: number): void {
    shop.credits += delta;
    if (delta > 0 && shop.planId && shop.aiState === "limit_reached") shop.aiState = "active";
  }

  approvePayment(paymentId: string, by: string | null, via: "admin" | "sms"): Promise<DecisionOutcome> {
    const pay = this.payments.find((p) => p.id === paymentId);
    if (!pay) return Promise.resolve({ ok: false, error: "no_payment" });
    return Promise.resolve(this.approveNow(pay, by, via));
  }

  rejectPayment(paymentId: string, _by: string | null, note: string): Promise<DecisionOutcome> {
    const pay = this.payments.find((p) => p.id === paymentId);
    if (!pay) return Promise.resolve({ ok: false, error: "no_payment" });
    if (pay.status !== "pending") return Promise.resolve({ ok: false, error: "not_pending" });
    pay.status = "rejected";
    pay.note = note.slice(0, 500);
    pay.decidedAt = this.now.toISOString();
    return Promise.resolve({ ok: true });
  }

  expirePlans(): Promise<number> {
    let n = 0;
    for (const shop of this.shops.values()) {
      if (!shop.planId || !shop.planExpiresAt) continue;
      const stops = new Date(shop.planExpiresAt).getTime() + this.settings.graceDays * 86_400_000;
      if (stops < this.now.getTime()) {
        this.grants.push({ shopId: shop.id, planId: shop.planId, kind: "expired", startsAt: null, endsAt: shop.planExpiresAt, createdAt: this.now.toISOString() });
        shop.planId = null;
        shop.planExpiresAt = null;
        shop.aiState = "off";
        n++;
      }
    }
    return Promise.resolve(n);
  }

  dueNotices(): Promise<DueNotice[]> {
    const out: DueNotice[] = [];
    const set = this.settings;
    for (const shop of this.shops.values()) {
      if (shop.planId && shop.planExpiresAt && set.remindDays > 0) {
        const end = new Date(shop.planExpiresAt).getTime();
        if (end <= this.now.getTime() + set.remindDays * 86_400_000 && !this.notices.has(`${shop.id}|expiring|${shop.planExpiresAt}`)) {
          out.push({
            shopId: shop.id, ownerId: shop.ownerId, shopName: shop.name, kind: "expiring", periodEnd: shop.planExpiresAt,
            stopsAt: new Date(end + set.graceDays * 86_400_000).toISOString(),
            planName: this.plans.find((p) => p.id === shop.planId)?.name ?? shop.planId,
          });
        }
      }
    }
    for (const g of this.grants) {
      if (g.kind !== "expired" || !g.endsAt) continue;
      if (new Date(g.createdAt).getTime() <= this.now.getTime() - 3 * 86_400_000) continue;
      const shop = this.shops.get(g.shopId);
      if (!shop || this.notices.has(`${g.shopId}|expired|${g.endsAt}`)) continue;
      out.push({
        shopId: shop.id, ownerId: shop.ownerId, shopName: shop.name, kind: "expired", periodEnd: g.endsAt, stopsAt: g.endsAt,
        planName: this.plans.find((p) => p.id === g.planId)?.name ?? g.planId ?? "",
      });
    }
    return Promise.resolve(out);
  }

  claimNotice(shopId: string, kind: NoticeKind, periodEnd: string): Promise<boolean> {
    const key = `${shopId}|${kind}|${periodEnd}`;
    if (this.notices.has(key)) return Promise.resolve(false);
    this.notices.add(key);
    return Promise.resolve(true);
  }
}
