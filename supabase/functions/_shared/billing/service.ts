// What the billing page asks for: the overview of one shop and the submission of a bKash payment.
import {
  type BillingDb,
  type BkashKind,
  type PackOffer,
  type PaymentKind,
  type PaymentStatus,
  type PaymentView,
  type PlanOffer,
  type SubmitError,
} from "./types.ts";
import { normalizeSender, normalizeTrxId, planState, type PlanState, stopsAt } from "./rules.ts";

export interface BillingOverview {
  enabled: boolean;
  /** Where to send the money. Hidden while billing is switched off. */
  bkash: { number: string; kind: BkashKind; instructions: string } | null;
  periodDays: number;
  graceDays: number;
  shop: {
    name: string;
    plan: { id: string; name: string } | null;
    expiresAt: string | null;
    stopsAt: string | null;
    state: PlanState;
    aiState: string;
    extraMessages: number;
  };
  plans: PlanOffer[];
  packs: PackOffer[];
  payments: PaymentView[];
}

export async function getOverview(db: BillingDb, shopId: string, now: Date): Promise<BillingOverview | null> {
  const [settings, offers, shop, payments] = await Promise.all([
    db.getSettings(),
    db.getOffers(),
    db.getShopBilling(shopId),
    db.listPayments(shopId, 20),
  ]);
  if (!shop) return null;
  const stop = stopsAt(shop.planExpiresAt, settings.graceDays);
  return {
    enabled: settings.enabled,
    bkash: settings.enabled
      ? { number: settings.bkashNumber, kind: settings.bkashKind, instructions: settings.instructions }
      : null,
    periodDays: settings.periodDays,
    graceDays: settings.graceDays,
    shop: {
      name: shop.shopName,
      plan: shop.planId ? { id: shop.planId, name: shop.planName ?? shop.planId } : null,
      expiresAt: shop.planExpiresAt,
      stopsAt: stop ? stop.toISOString() : null,
      state: planState(shop, settings, now),
      aiState: shop.aiState,
      extraMessages: shop.extraMessages,
    },
    plans: offers.plans,
    packs: offers.packs,
    payments,
  };
}

export interface SubmitInput {
  kind: unknown;
  productId: unknown;
  trxId: unknown;
  senderPhone: unknown;
}

export type SubmitResult =
  | { ok: true; paymentId: string; status: PaymentStatus; note: string | null; message: string }
  | { ok: false; error: SubmitError | "bad_request"; message: string };

const ERROR_MESSAGES: Record<SubmitError | "bad_request", string> = {
  bad_request: "Choose a plan or pack, then type the TrxID and the bKash number you sent from.",
  disabled: "Payments are not open yet. Please try again later.",
  bad_trx: "That TrxID does not look right. It is 8 to 12 letters and digits, from the bKash message.",
  bad_sender: "Type the bKash number you sent the money from, for example 01XXXXXXXXX.",
  no_shop: "Your shop was not found.",
  too_many: "You have submitted too many payments today. Please try again tomorrow.",
  too_many_pending: "You already have payments waiting to be checked. Please wait for them first.",
  unknown_product: "That plan or pack is not available.",
  plan_needed: "Extra messages top up a plan. Choose a plan first.",
  trx_used: "This TrxID was already submitted.",
};

export function messageForError(error: SubmitError | "bad_request"): string {
  return ERROR_MESSAGES[error];
}

export async function submitPayment(db: BillingDb, shopId: string, input: SubmitInput): Promise<SubmitResult> {
  const kind = input.kind === "plan" || input.kind === "message_pack" ? (input.kind as PaymentKind) : null;
  const productId = typeof input.productId === "string" ? input.productId.trim() : "";
  if (!kind || !/^[a-z0-9][a-z0-9_-]{1,40}$/.test(productId)) return fail("bad_request");
  const trxId = normalizeTrxId(typeof input.trxId === "string" ? input.trxId : null);
  if (!trxId) return fail("bad_trx");
  const sender = normalizeSender(typeof input.senderPhone === "string" ? input.senderPhone : null);
  if (!sender) return fail("bad_sender");

  const outcome = await db.submitPayment({ shopId, kind, productId, trxId, senderPhone: sender });
  if (!outcome.ok) return fail(outcome.error);

  const message = outcome.status === "approved"
    ? "Payment confirmed. It is applied to your shop now."
    : "Payment received. It will be checked and applied shortly.";
  return { ok: true, paymentId: outcome.paymentId, status: outcome.status, note: outcome.note, message };
}

function fail(error: SubmitError | "bad_request"): SubmitResult {
  return { ok: false, error, message: ERROR_MESSAGES[error] };
}
