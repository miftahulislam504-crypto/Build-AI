// The BillingDb on Supabase. Uses the service role. Money and plans change only through the database
// functions of migration 20261129000000_billing.sql; the plain reads here name their columns.
import type {
  BillingDb,
  BillingSettings,
  DecisionOutcome,
  DueNotice,
  NoticeKind,
  PackOffer,
  PaymentKind,
  PaymentRecord,
  PaymentStatus,
  PaymentView,
  PlanOffer,
  ReceiptOutcome,
  ShopBilling,
  SubmitError,
  SubmitOutcome,
} from "./types.ts";

// deno-lint-ignore no-explicit-any
type Client = any;

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`.slice(0, 200));
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const SUBMIT_ERRORS: SubmitError[] = [
  "disabled", "bad_trx", "bad_sender", "no_shop", "too_many", "too_many_pending", "unknown_product", "plan_needed", "trx_used",
];

const SETTINGS_COLUMNS =
  "enabled, bkash_number, bkash_kind, instructions, period_days, grace_days, remind_days, submits_per_day, max_pending, receipt_max_age_days, auto_approve";

export function toSettings(row: Record<string, unknown> | null): BillingSettings {
  const r = row ?? {};
  return {
    enabled: r["enabled"] === true,
    bkashNumber: str(r["bkash_number"]),
    bkashKind: r["bkash_kind"] === "payment" ? "payment" : "send_money",
    instructions: str(r["instructions"]),
    periodDays: num(r["period_days"], 30),
    graceDays: num(r["grace_days"], 2),
    remindDays: num(r["remind_days"], 3),
    submitsPerDay: num(r["submits_per_day"], 10),
    maxPending: num(r["max_pending"], 3),
    receiptMaxAgeDays: num(r["receipt_max_age_days"], 14),
    autoApprove: r["auto_approve"] === true,
  };
}

export function toPayment(r: Record<string, unknown>): PaymentRecord {
  return {
    id: str(r["id"]),
    shopId: typeof r["shop_id"] === "string" ? r["shop_id"] : null,
    shopName: str(r["shop_name"]),
    kind: (r["kind"] === "message_pack" ? "message_pack" : "plan") as PaymentKind,
    productId: str(r["product_id"]),
    productName: str(r["product_name"]),
    amountBdt: num(r["amount_bdt"]),
    trxId: str(r["trx_id"]),
    senderPhone: str(r["sender_phone"]),
    status: (r["status"] === "approved" || r["status"] === "rejected" ? r["status"] : "pending") as PaymentStatus,
    verifiedBy: r["verified_by"] === "admin" || r["verified_by"] === "sms" ? r["verified_by"] : null,
    note: typeof r["note"] === "string" ? r["note"] : null,
    periodDays: typeof r["period_days"] === "number" ? r["period_days"] : null,
    quantity: typeof r["quantity"] === "number" ? r["quantity"] : null,
    createdAt: str(r["created_at"]),
    decidedAt: typeof r["decided_at"] === "string" ? r["decided_at"] : null,
  };
}

export const PAYMENT_COLUMNS =
  "id, shop_id, shop_name, kind, product_id, product_name, amount_bdt, period_days, quantity, trx_id, sender_phone, status, verified_by, note, created_at, decided_at";

function toView(record: PaymentRecord): PaymentView {
  return {
    id: record.id,
    kind: record.kind,
    productName: record.productName,
    amountBdt: record.amountBdt,
    trxId: record.trxId,
    status: record.status,
    note: record.note,
    createdAt: record.createdAt,
    decidedAt: record.decidedAt,
  };
}

export function createSupabaseBillingDb(sb: Client): BillingDb {
  return {
    async getSettings() {
      const { data, error } = await sb.from("billing_settings").select(SETTINGS_COLUMNS).eq("id", 1).maybeSingle();
      if (error) fail("Could not read the billing settings", error);
      return toSettings(data);
    },

    async getOffers() {
      const [plans, packs] = await Promise.all([
        sb.from("plans")
          .select("id, name, ai_replies_per_day, channels, content_credits_per_month, ad_plans_per_month, price_bdt")
          .eq("is_active", true).order("sort_order"),
        sb.from("message_packs").select("id, name, replies, price_bdt").eq("is_active", true).order("sort_order"),
      ]);
      if (plans.error) fail("Could not read the plans", plans.error);
      if (packs.error) fail("Could not read the packs", packs.error);
      return {
        plans: (plans.data ?? []).map((p: Record<string, unknown>): PlanOffer => ({
          id: str(p["id"]),
          name: str(p["name"]),
          aiRepliesPerDay: num(p["ai_replies_per_day"]),
          channels: num(p["channels"]),
          contentCreditsPerMonth: num(p["content_credits_per_month"]),
          adPlansPerMonth: num(p["ad_plans_per_month"]),
          priceBdt: num(p["price_bdt"]),
        })),
        packs: (packs.data ?? []).map((p: Record<string, unknown>): PackOffer => ({
          id: str(p["id"]),
          name: str(p["name"]),
          replies: num(p["replies"]),
          priceBdt: num(p["price_bdt"]),
        })),
      };
    },

    async getShopBilling(shopId): Promise<ShopBilling | null> {
      const { data: shop, error } = await sb.from("shops")
        .select("id, name, owner_id, plan_id, plan_expires_at, ai_state").eq("id", shopId).maybeSingle();
      if (error) fail("Could not read the shop", error);
      if (!shop) return null;
      let planName: string | null = null;
      if (shop.plan_id) {
        const { data: plan } = await sb.from("plans").select("name").eq("id", shop.plan_id).maybeSingle();
        planName = plan?.name ?? null;
      }
      const [credits, usage] = await Promise.all([
        sb.from("credits").select("delta").eq("shop_id", shopId),
        sb.from("usage").select("credit_replies").eq("shop_id", shopId),
      ]);
      if (credits.error) fail("Could not read the credits", credits.error);
      if (usage.error) fail("Could not read the usage", usage.error);
      const bought = (credits.data ?? []).reduce((sum: number, row: Record<string, unknown>) => sum + num(row["delta"]), 0);
      const used = (usage.data ?? []).reduce((sum: number, row: Record<string, unknown>) => sum + num(row["credit_replies"]), 0);
      return {
        shopId: str(shop.id),
        shopName: str(shop.name),
        ownerId: str(shop.owner_id),
        planId: shop.plan_id ?? null,
        planName,
        planExpiresAt: shop.plan_expires_at ?? null,
        aiState: str(shop.ai_state),
        extraMessages: Math.max(0, bought - used),
      };
    },

    async listPayments(shopId, limit) {
      const { data, error } = await sb.from("payments").select(PAYMENT_COLUMNS)
        .eq("shop_id", shopId).order("created_at", { ascending: false }).limit(limit);
      if (error) fail("Could not read the payments", error);
      return (data ?? []).map((row: Record<string, unknown>) => toView(toPayment(row)));
    },

    async getPayment(paymentId) {
      const { data, error } = await sb.from("payments").select(PAYMENT_COLUMNS).eq("id", paymentId).maybeSingle();
      if (error) fail("Could not read the payment", error);
      return data ? toPayment(data) : null;
    },

    async submitPayment(args): Promise<SubmitOutcome> {
      const { data, error } = await sb.rpc("billing_submit_payment", {
        p_shop: args.shopId,
        p_kind: args.kind,
        p_product: args.productId,
        p_trx: args.trxId,
        p_sender: args.senderPhone,
      });
      if (error) fail("Could not save the payment", error);
      if (data?.ok === true) {
        const status = data.status === "approved" ? "approved" : "pending";
        return { ok: true, paymentId: str(data.payment_id), status, note: typeof data.note === "string" ? data.note : null };
      }
      const code = SUBMIT_ERRORS.find((e) => e === data?.error);
      return { ok: false, error: code ?? "unknown_product" };
    },

    async receiveSms(args): Promise<ReceiptOutcome> {
      const { data, error } = await sb.rpc("billing_receive_sms", {
        p_trx: args.trxId,
        p_amount: args.amount,
        p_sender: args.senderPhone,
        p_at: args.at,
      });
      if (error) fail("Could not store the bKash message", error);
      return {
        ok: data?.ok === true,
        error: typeof data?.error === "string" ? data.error : undefined,
        duplicate: data?.duplicate === true,
        matched: data?.matched === true,
        paymentId: typeof data?.payment_id === "string" ? data.payment_id : null,
        result: typeof data?.result === "string" ? data.result : null,
      };
    },

    async approvePayment(paymentId, by, via): Promise<DecisionOutcome> {
      const { data, error } = await sb.rpc("billing_approve_payment", { p_payment: paymentId, p_by: by, p_via: via });
      if (error) fail("Could not approve the payment", error);
      return { ok: data?.ok === true, error: typeof data?.error === "string" ? data.error : undefined, already: data?.already === true };
    },

    async rejectPayment(paymentId, by, note): Promise<DecisionOutcome> {
      const { data, error } = await sb.rpc("billing_reject_payment", { p_payment: paymentId, p_by: by, p_note: note });
      if (error) fail("Could not reject the payment", error);
      return { ok: data?.ok === true, error: typeof data?.error === "string" ? data.error : undefined };
    },

    async expirePlans() {
      const { data, error } = await sb.rpc("billing_expire_plans");
      if (error) fail("Could not end the old plans", error);
      return num(data);
    },

    async dueNotices(): Promise<DueNotice[]> {
      const { data, error } = await sb.rpc("billing_due_notices");
      if (error) fail("Could not read the reminders", error);
      return (data ?? []).map((r: Record<string, unknown>): DueNotice => ({
        shopId: str(r["shop_id"]),
        ownerId: str(r["owner_id"]),
        shopName: str(r["shop_name"]),
        kind: r["kind"] === "expired" ? "expired" : "expiring",
        periodEnd: str(r["period_end"]),
        stopsAt: str(r["stops_at"]),
        planName: str(r["plan_name"]),
      }));
    },

    async claimNotice(shopId, kind: NoticeKind, periodEnd) {
      const { data, error } = await sb.rpc("billing_claim_notice", { p_shop: shopId, p_kind: kind, p_period_end: periodEnd });
      if (error) fail("Could not mark the reminder", error);
      return data === true;
    },
  };
}
