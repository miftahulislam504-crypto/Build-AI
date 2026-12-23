// Owner alerts by email. When the Android app is closed there is no push service (the project has no
// Firebase), so important events go to the owner's email. In-app, the Inbox updates live.
import type { FetchLike } from "../embedding.ts";
import type { AiConfig } from "./config.ts";
import type { AiDb, OrderNotice, OwnerQuestionRecord, ShopContext } from "./types.ts";

export interface EmailConfig {
  apiKey: string;
  /** For example: EZ Sales AI <alerts@yourdomain.com>. The domain must be verified with the email provider. */
  from: string;
  /** The web app address, used for the link in the email. */
  appUrl: string;
  baseUrl: string;
}

export function emailConfigFromEnv(get: (name: string) => string | undefined): EmailConfig | null {
  const apiKey = get("RESEND_API_KEY");
  const from = get("NOTIFY_FROM_EMAIL");
  if (!apiKey || !from) return null;
  return {
    apiKey,
    from,
    appUrl: (get("APP_URL") ?? "").replace(/\/+$/, ""),
    baseUrl: (get("EMAIL_API_URL") ?? "https://api.resend.com").replace(/\/+$/, ""),
  };
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Sends one email through the Resend HTTP API. Never throws. */
export async function sendEmail(
  config: EmailConfig | null,
  message: EmailMessage,
  fetchFn: FetchLike,
): Promise<{ sent: boolean; error?: string }> {
  if (!config) return { sent: false, error: "Email is not set up (RESEND_API_KEY and NOTIFY_FROM_EMAIL)." };
  try {
    const response = await fetchFn(`${config.baseUrl}/emails`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ from: config.from, to: [message.to], subject: message.subject, text: message.text }),
    });
    if (!response.ok) {
      return { sent: false, error: `Email provider returned ${response.status}: ${(await response.text()).slice(0, 200)}` };
    }
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error instanceof Error ? error.message : "Email request failed." };
  }
}

const REASON_LABEL: Record<OwnerQuestionRecord["reason"], string> = {
  unknown_info: "Question",
  discount_request: "Discount request",
  complaint: "Complaint",
  order_review: "Order to review",
  other: "Needs your reply",
};

function link(config: EmailConfig | null, path: string): string {
  return config && config.appUrl ? `${config.appUrl}${path}` : "";
}

export function ownerQuestionsEmail(
  shopName: string,
  questions: OwnerQuestionRecord[],
  appLink: string,
): { subject: string; text: string } {
  const count = questions.length;
  const lines: string[] = [`Your AI agent for ${shopName} needs you.`, ""];
  questions.slice(0, 10).forEach((q, i) => {
    lines.push(`${i + 1}. ${REASON_LABEL[q.reason]}: ${q.question}`);
    if (q.customerMessage) lines.push(`   Customer wrote: ${q.customerMessage.slice(0, 300)}`);
  });
  if (count > 10) lines.push(`...and ${count - 10} more.`);
  lines.push("");
  lines.push(appLink ? `Open the Inbox to answer: ${appLink}` : "Open EZ Sales AI and go to Inbox to answer.");
  lines.push("Customers on Messenger and WhatsApp can only be answered within 24 hours of their last message.");
  return {
    subject: count === 1 ? "EZ Sales AI: a customer question needs your answer" : `EZ Sales AI: ${count} customer questions need your answer`,
    text: lines.join("\n"),
  };
}

export function limitReachedEmail(shopName: string, appLink: string): { subject: string; text: string } {
  return {
    subject: "EZ Sales AI: your AI replies for today are used up",
    text: [
      `Your AI agent for ${shopName} has used all of today's replies and has stopped answering customers.`,
      "It starts again after midnight (Bangladesh time), or right away when you add extra messages on the website.",
      appLink ? `Open the app: ${appLink}` : "",
    ].filter(Boolean).join("\n"),
  };
}

export interface NotifyDeps {
  db: AiDb;
  config: AiConfig;
  email: EmailConfig | null;
  fetchFn: FetchLike;
  now: () => Date;
  /** Finds the owner's email address (from the auth system). */
  getOwnerEmail: (ownerId: string) => Promise<string | null>;
}

/**
 * Emails the owner about open questions, at most once per throttle window per shop. Questions that
 * arrive inside the window are included in the next email because every open question is listed.
 */
export async function notifyOwnerAboutQuestions(
  deps: NotifyDeps,
  shop: ShopContext,
  fresh: OwnerQuestionRecord[],
): Promise<{ sent: boolean; reason?: string }> {
  if (fresh.length === 0) return { sent: false, reason: "nothing_to_send" };
  if (!shop.notifyOwnerQuestions) return { sent: false, reason: "turned_off" };
  const since = new Date(deps.now().getTime() - deps.config.ownerEmailThrottleMinutes * 60_000).toISOString();
  if ((await deps.db.countRecentlyNotified(shop.id, since)) > 0) return { sent: false, reason: "throttled" };

  const to = await deps.getOwnerEmail(shop.ownerId);
  if (!to) return { sent: false, reason: "no_owner_email" };

  const open = await deps.db.listOpenQuestionsForShop(shop.id, 20);
  const merged = [...open];
  for (const q of fresh) if (!merged.some((m) => m.id === q.id)) merged.push(q);

  const content = ownerQuestionsEmail(shop.name, merged, link(deps.email, "/inbox"));
  const result = await sendEmail(deps.email, { to, ...content }, deps.fetchFn);
  if (!result.sent) return { sent: false, reason: result.error };

  const stamp = deps.now().toISOString();
  for (const q of merged) await deps.db.updateOwnerQuestion(q.id, { notifiedAt: stamp });
  return { sent: true };
}

export async function notifyOwnerLimitReached(deps: NotifyDeps, shop: ShopContext): Promise<{ sent: boolean; reason?: string }> {
  if (!shop.notifyLimit) return { sent: false, reason: "turned_off" };
  const to = await deps.getOwnerEmail(shop.ownerId);
  if (!to) return { sent: false, reason: "no_owner_email" };
  const result = await sendEmail(deps.email, { to, ...limitReachedEmail(shop.name, link(deps.email, "/")) }, deps.fetchFn);
  return result.sent ? { sent: true } : { sent: false, reason: result.error };
}

export function channelBrokenEmail(shopName: string, pageName: string, appLink: string): { subject: string; text: string } {
  return {
    subject: "EZ Sales AI: reconnect your Facebook Page",
    text: [
      `Your AI agent for ${shopName} cannot send messages on the Facebook Page "${pageName}" any more.`,
      "Facebook rejected the saved connection (the password may have changed or access was removed).",
      "Customers are not being answered until you connect the Page again: More, Agents, Messenger, Connect.",
      appLink ? `Open the app: ${appLink}` : "",
    ].filter(Boolean).join("\n"),
  };
}

export async function notifyOwnerChannelBroken(
  deps: NotifyDeps,
  shop: ShopContext,
  pageName: string,
): Promise<{ sent: boolean; reason?: string }> {
  const to = await deps.getOwnerEmail(shop.ownerId);
  if (!to) return { sent: false, reason: "no_owner_email" };
  const result = await sendEmail(deps.email, { to, ...channelBrokenEmail(shop.name, pageName, link(deps.email, "/more/agents")) }, deps.fetchFn);
  return result.sent ? { sent: true } : { sent: false, reason: result.error };
}

// ---------------------------------------------------------------------------
// WhatsApp free message allowance (Phase 6)
// ---------------------------------------------------------------------------

export type WhatsAppLimitKind = "near" | "stopped";

export function whatsAppLimitEmail(
  shopName: string,
  channelName: string,
  kind: WhatsAppLimitKind,
  used: number,
  appLink: string,
): { subject: string; text: string } {
  const open = appLink ? `Open the app: ${appLink}` : "Open EZ Sales AI, More, Agents.";
  if (kind === "near") {
    return {
      subject: "EZ Sales AI: WhatsApp free messages are running low",
      text: [
        `Your AI agent for ${shopName} has used about ${used} of this month's free WhatsApp service messages on "${channelName}".`,
        "Direct chats (customers who message the number without an ad) stop automatically before the free allowance is used up, so Meta does not charge you.",
        "Chats that start from a Click-to-WhatsApp ad stay free.",
        open,
      ].join("\n"),
    };
  }
  return {
    subject: "EZ Sales AI: WhatsApp direct chats were switched off",
    text: [
      `The AI for ${shopName} stopped answering direct WhatsApp chats on "${channelName}" because this month's free message allowance is nearly used up.`,
      "It still answers chats that start from a Click-to-WhatsApp ad, which are free. Direct chats can be turned on again next month in More, Agents.",
      "You can also answer direct chats yourself in the WhatsApp Business app; the AI stays quiet while you write.",
      open,
    ].join("\n"),
  };
}

export async function notifyOwnerWhatsAppLimit(
  deps: NotifyDeps,
  shop: ShopContext,
  channelName: string,
  kind: WhatsAppLimitKind,
  used: number,
): Promise<{ sent: boolean; reason?: string }> {
  const to = await deps.getOwnerEmail(shop.ownerId);
  if (!to) return { sent: false, reason: "no_owner_email" };
  const result = await sendEmail(deps.email, { to, ...whatsAppLimitEmail(shop.name, channelName, kind, used, link(deps.email, "/more/agents")) }, deps.fetchFn);
  return result.sent ? { sent: true } : { sent: false, reason: result.error };
}

// ---------------------------------------------------------------------------
// Courier: a parcel needs the owner's attention (Phase 7)
// ---------------------------------------------------------------------------

/** Plain deliveries are not emailed (the order shows it); only what needs a look. */
export type ParcelNoticeKind = "partly_delivered" | "returned" | "cancelled" | "cancel_requested" | "parcel_cancelled";

export function parcelEmail(
  shopName: string,
  orderNo: number,
  courier: string,
  kind: ParcelNoticeKind,
  label: string,
  appLink: string,
): { subject: string; text: string } {
  const open = appLink ? `\nOpen the order: ${appLink}\n` : "\n";
  switch (kind) {
    case "returned":
      return {
        subject: `Order #${orderNo} came back from ${courier}`,
        text: `${courier} returned the parcel of order #${orderNo} (${shopName}). The order is marked Returned and its stock is back in your inventory.${open}`,
      };
    case "cancelled":
      return {
        subject: `${courier} cancelled the parcel of order #${orderNo}`,
        text: `${courier} reports order #${orderNo} (${shopName}) as: ${label}. The order is marked Cancelled and its stock is back in your inventory.${open}`,
      };
    case "cancel_requested":
      return {
        subject: `${courier} cancelled the parcel of order #${orderNo}, but it is not back yet`,
        text: `${courier} reports order #${orderNo} (${shopName}) as: ${label}. The parcel is still on its way back to you, so the order stays In transit and its stock stays taken. When the parcel arrives, mark the order as Returned and the stock goes back to your inventory.${open}`,
      };
    case "parcel_cancelled":
      return {
        subject: `${courier} dropped the parcel of order #${orderNo}`,
        text: `${courier} reports the parcel of order #${orderNo} (${shopName}) as: ${label}. The parcel is taken off the order and the order is Confirmed again, so you can book it again or cancel the order.${open}`,
      };
    case "partly_delivered":
      return {
        subject: `Order #${orderNo} was only partly delivered`,
        text: `${courier} reports order #${orderNo} (${shopName}) as: ${label}. The order is marked Delivered. Please check the cash and the goods you received.${open}`,
      };
  }
}

export async function notifyOwnerAboutParcel(
  deps: NotifyDeps,
  shop: { ownerId: string; name: string },
  notice: { kind: ParcelNoticeKind; orderNo: number; courier: string; label: string },
): Promise<{ sent: boolean; reason?: string }> {
  const to = await deps.getOwnerEmail(shop.ownerId);
  if (!to) return { sent: false, reason: "no_owner_email" };
  const mail = parcelEmail(shop.name, notice.orderNo, notice.courier, notice.kind, notice.label, link(deps.email, "/orders"));
  const result = await sendEmail(deps.email, { to, ...mail }, deps.fetchFn);
  return result.sent ? { sent: true } : { sent: false, reason: result.error };
}

// ---------------------------------------------------------------------------
// New orders
// ---------------------------------------------------------------------------

const SOURCE_LABEL: Record<OrderNotice["source"], string> = {
  messenger: "Messenger",
  whatsapp: "WhatsApp",
  manual: "Manual",
  playground: "Test chat",
};

function money(value: number): string {
  return `Tk ${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

export function newOrdersEmail(
  shopName: string,
  orders: OrderNotice[],
  appLink: string,
): { subject: string; text: string } {
  const review = orders.filter((o) => o.status === "needs_review");
  const lines: string[] = [`Your AI agent for ${shopName} took ${orders.length === 1 ? "an order" : `${orders.length} orders`}.`, ""];
  orders.slice(0, 10).forEach((o) => {
    const who = o.customerName ? `, ${o.customerName}` : "";
    lines.push(`#${o.orderNo} (${SOURCE_LABEL[o.source]}${who}): ${o.itemCount} item(s), ${money(o.total)}${o.status === "needs_review" ? " - NEEDS YOUR REVIEW" : ""}`);
    if (o.status === "needs_review" && o.reviewReason) lines.push(`   Why: ${o.reviewReason}`);
  });
  if (orders.length > 10) lines.push(`...and ${orders.length - 10} more.`);
  lines.push("");
  lines.push(appLink ? `Open the orders: ${appLink}` : "Open EZ Sales AI and go to Orders.");
  const subject =
    orders.length === 1
      ? review.length === 1
        ? `EZ Sales AI: order #${orders[0].orderNo} needs your review`
        : `EZ Sales AI: new order #${orders[0].orderNo}`
      : review.length > 0
      ? `EZ Sales AI: ${orders.length} new orders, ${review.length} to review`
      : `EZ Sales AI: ${orders.length} new orders`;
  return { subject, text: lines.join("\n") };
}

/**
 * Emails the owner about new orders, at most once per throttle window per shop. Orders that arrive
 * inside the window wait and go out in the next email, because every order not yet announced is
 * listed. With the alert turned off the order is marked as announced, so turning it on later does
 * not send a pile of old orders.
 */
export async function notifyOwnerAboutOrders(
  deps: NotifyDeps,
  shop: ShopContext,
  fresh: OrderNotice[],
): Promise<{ sent: boolean; reason?: string }> {
  if (fresh.length === 0) return { sent: false, reason: "nothing_to_send" };
  const stamp = deps.now().toISOString();
  if (!shop.notifyNewOrders) {
    await deps.db.markOrdersNotified(fresh.map((o) => o.id), stamp);
    return { sent: false, reason: "turned_off" };
  }
  const since = new Date(deps.now().getTime() - deps.config.ownerEmailThrottleMinutes * 60_000).toISOString();
  if ((await deps.db.countRecentlyNotifiedOrders(shop.id, since)) > 0) return { sent: false, reason: "throttled" };

  const to = await deps.getOwnerEmail(shop.ownerId);
  if (!to) return { sent: false, reason: "no_owner_email" };

  const waiting = await deps.db.listUnnotifiedOrders(shop.id, 20);
  const merged = [...waiting];
  for (const o of fresh) if (!merged.some((m) => m.id === o.id)) merged.push(o);

  const content = newOrdersEmail(shop.name, merged, link(deps.email, "/orders"));
  const result = await sendEmail(deps.email, { to, ...content }, deps.fetchFn);
  if (!result.sent) return { sent: false, reason: result.error };

  await deps.db.markOrdersNotified(merged.map((o) => o.id), stamp);
  return { sent: true };
}
