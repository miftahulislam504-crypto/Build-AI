// Billing: plans and extra message packs paid by bKash (TrxID), plan end dates, and the reminder emails.
// The rules that change money or plans live in the database functions of migration 20261129000000_billing.sql;
// this folder validates input, talks to those functions and sends the emails.

export type PaymentKind = "plan" | "message_pack";
export type PaymentStatus = "pending" | "approved" | "rejected";
export type BkashKind = "send_money" | "payment";

export interface BillingSettings {
  enabled: boolean;
  bkashNumber: string;
  bkashKind: BkashKind;
  instructions: string;
  periodDays: number;
  graceDays: number;
  remindDays: number;
  submitsPerDay: number;
  maxPending: number;
  receiptMaxAgeDays: number;
  autoApprove: boolean;
}

export interface PlanOffer {
  id: string;
  name: string;
  aiRepliesPerDay: number;
  channels: number;
  contentCreditsPerMonth: number;
  adPlansPerMonth: number;
  priceBdt: number;
}

export interface PackOffer {
  id: string;
  name: string;
  replies: number;
  priceBdt: number;
}

export interface ShopBilling {
  shopId: string;
  shopName: string;
  ownerId: string;
  planId: string | null;
  planName: string | null;
  /** ISO time. Null with a plan means the plan has no end date (given by hand before billing existed). */
  planExpiresAt: string | null;
  aiState: string;
  /** Extra message credits left (bought or granted, minus used). */
  extraMessages: number;
}

export interface PaymentView {
  id: string;
  kind: PaymentKind;
  productName: string;
  amountBdt: number;
  trxId: string;
  status: PaymentStatus;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
}

/** The full row, for the Admin screen and the emails. */
export interface PaymentRecord extends PaymentView {
  shopId: string | null;
  shopName: string;
  productId: string;
  senderPhone: string;
  verifiedBy: "admin" | "sms" | null;
  periodDays: number | null;
  quantity: number | null;
}

export type SubmitError =
  | "disabled"
  | "bad_trx"
  | "bad_sender"
  | "no_shop"
  | "too_many"
  | "too_many_pending"
  | "unknown_product"
  | "plan_needed"
  | "trx_used";

export type SubmitOutcome =
  | { ok: true; paymentId: string; status: PaymentStatus; note: string | null }
  | { ok: false; error: SubmitError };

export interface SubmitArgs {
  shopId: string;
  kind: PaymentKind;
  productId: string;
  trxId: string;
  senderPhone: string;
}

export interface ReceiptArgs {
  trxId: string;
  amount: number;
  senderPhone: string | null;
  at: string | null;
}

export interface ReceiptOutcome {
  ok: boolean;
  error?: string;
  duplicate?: boolean;
  matched?: boolean;
  paymentId?: string | null;
  result?: string | null;
}

export interface DecisionOutcome {
  ok: boolean;
  error?: string;
  already?: boolean;
}

export type NoticeKind = "expiring" | "expired";

export interface DueNotice {
  shopId: string;
  ownerId: string;
  shopName: string;
  kind: NoticeKind;
  periodEnd: string;
  stopsAt: string;
  planName: string;
}

export interface BillingDb {
  getSettings(): Promise<BillingSettings>;
  getOffers(): Promise<{ plans: PlanOffer[]; packs: PackOffer[] }>;
  getShopBilling(shopId: string): Promise<ShopBilling | null>;
  listPayments(shopId: string, limit: number): Promise<PaymentView[]>;
  getPayment(paymentId: string): Promise<PaymentRecord | null>;
  submitPayment(args: SubmitArgs): Promise<SubmitOutcome>;
  receiveSms(args: ReceiptArgs): Promise<ReceiptOutcome>;
  approvePayment(paymentId: string, by: string | null, via: "admin" | "sms"): Promise<DecisionOutcome>;
  rejectPayment(paymentId: string, by: string | null, note: string): Promise<DecisionOutcome>;
  expirePlans(): Promise<number>;
  dueNotices(): Promise<DueNotice[]>;
  claimNotice(shopId: string, kind: NoticeKind, periodEnd: string): Promise<boolean>;
}
