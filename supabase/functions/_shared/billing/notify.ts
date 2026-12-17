// Emails about payments and plan end dates. They never throw and never block the payment itself.
import type { FetchLike } from "../embedding.ts";
import { type EmailConfig, type EmailMessage, sendEmail } from "../ai/notify.ts";
import type { BillingDb, DueNotice, PaymentRecord } from "./types.ts";

export interface NotifyDeps {
  db: BillingDb;
  email: EmailConfig | null;
  fetchFn: FetchLike;
  getOwnerEmail: (ownerId: string) => Promise<string | null>;
  /** The billing page address, for the link in the email. Empty: no link. */
  billingUrl: string;
}

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatDate(iso: string): string {
  return DATE_FORMAT.format(new Date(iso));
}

function footer(billingUrl: string): string {
  return billingUrl ? `\n\nBilling page: ${billingUrl}` : "";
}

export function paymentEmail(
  payment: PaymentRecord,
  planEndsAt: string | null,
  billingUrl: string,
): EmailMessage | null {
  const base = `${payment.productName}, Tk ${payment.amountBdt}, bKash TrxID ${payment.trxId}`;
  if (payment.status === "approved") {
    const detail = payment.kind === "plan"
      ? planEndsAt ? `Your plan is active until ${formatDate(planEndsAt)}.` : "Your plan is active."
      : `${payment.quantity ?? 0} extra messages were added to your shop.`;
    return {
      to: "",
      subject: payment.kind === "plan" ? "Your EZ Sales AI plan is active" : "Your extra messages were added",
      text: `Your payment is confirmed (${base}).\n${detail}${footer(billingUrl)}`,
    };
  }
  if (payment.status === "rejected") {
    const reason = payment.note ? `Reason: ${payment.note}\n` : "";
    return {
      to: "",
      subject: "We could not confirm your payment",
      text: `We could not confirm this payment (${base}).\n${reason}Check the TrxID and the amount, then submit it again on the billing page.${footer(billingUrl)}`,
    };
  }
  return null;
}

export function noticeEmail(notice: DueNotice, billingUrl: string): EmailMessage {
  if (notice.kind === "expiring") {
    return {
      to: "",
      subject: "Your EZ Sales AI plan ends soon",
      text: `Your ${notice.planName} plan for ${notice.shopName} is valid until ${formatDate(notice.periodEnd)}.\n` +
        `If it is not renewed, the AI agent stops answering customers on ${formatDate(notice.stopsAt)}.${footer(billingUrl)}`,
    };
  }
  return {
    to: "",
    subject: "Your EZ Sales AI plan has ended",
    text: `The ${notice.planName} plan for ${notice.shopName} has ended, so the AI agent no longer answers customers.\n` +
      `Renew on the billing page and it turns on again right away.${footer(billingUrl)}`,
  };
}

/** Tells the owner a payment was approved or rejected. Returns whether an email was sent. */
export async function notifyPaymentDecision(deps: NotifyDeps, paymentId: string): Promise<boolean> {
  try {
    const payment = await deps.db.getPayment(paymentId);
    if (!payment || !payment.shopId) return false;
    const shop = await deps.db.getShopBilling(payment.shopId);
    if (!shop) return false;
    const message = paymentEmail(payment, shop.planExpiresAt, deps.billingUrl);
    if (!message) return false;
    const to = await deps.getOwnerEmail(shop.ownerId);
    if (!to) return false;
    const result = await sendEmail(deps.email, { ...message, to }, deps.fetchFn);
    return result.sent;
  } catch {
    return false;
  }
}
