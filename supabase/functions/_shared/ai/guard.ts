// Output guard: checks a reply before it is sent. It does not read cost prices (the AI code never
// touches them). Instead it requires every price, stock number and phone number in the reply to
// come from somewhere the AI was legitimately given: a tool result, the shop profile, the
// customer's own messages, the order draft or an earlier reply that already passed this guard.
// A cost price is not in any of those places, so it cannot get through.
//
// Prices are held to a stricter rule (R-01, R-02): an amount written as money must come from THIS turn's
// tool results, the order draft, the shop's delivery charge or the owner's answer. A price the customer
// typed, or one an earlier reply gave, is not a source: the customer may be guessing, and an old reply may
// be out of date. Other numbers (sizes, quantities, phones, address numbers) keep the wider rule.
import { CANARY } from "./prompt.ts";
import { claimsOrderPlaced, groundText, unsupportedDurations, unsupportedPromises } from "./promises.ts";
import {
  bengaliShare,
  collectNumbers,
  collectNumbersFromJson,
  extractMoneyClaims,
  extractNumberClaims,
  hasEmoji,
  phoneTail,
  sameNumber,
  stripEmoji,
} from "./text.ts";
import type { OrderDraft, ShopContext } from "./types.ts";

export type GuardCode =
  | "empty"
  | "canary"
  | "uuid"
  | "number_not_grounded"
  | "count_not_grounded"
  | "phone_not_grounded"
  | "wrong_script"
  | "too_long"
  | "unsupported_promise"
  | "duration_not_grounded"
  | "order_total_missing"
  | "order_not_placed";

export interface GuardFailure {
  code: GuardCode;
  detail: string;
}

export interface GuardInput {
  reply: string;
  shop: ShopContext;
  /** Customer messages from the recent conversation, including the one being answered. */
  customerTexts: string[];
  /** Earlier assistant replies (they passed this guard when they were sent). */
  priorAssistantTexts: string[];
  /** Everything the tools returned during this turn. */
  toolResults: unknown[];
  draft?: OrderDraft | null;
  /** The owner's own words, when the reply is built from an owner answer. */
  ownerAnswer?: string;
  /**
   * Set when submit_order returned the summary to show the customer this turn (S3, B3): the reply must carry exactly
   * this total, which the server worked out, so the customer confirms the real amount.
   */
  summaryTotal?: number | null;
  /** An order was saved in this turn. */
  orderPlaced?: boolean;
  /** The chat already has an order from an earlier turn. */
  alreadyOrdered?: boolean;
}

export interface GuardResult {
  ok: boolean;
  /** The reply with emoji and markdown removed where the shop settings ask for it. */
  text: string;
  failures: GuardFailure[];
}

const MAX_REPLY_CHARS = 1800;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Plain chat text: no markdown emphasis, headings, code ticks or bullet markers. */
export function toPlainChatText(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`+/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[*•]\s+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function allowedFromDraft(draft: OrderDraft | null | undefined, into: Set<number>, phones: Set<string>): void {
  if (!draft) return;
  let subtotal = 0;
  for (const line of draft.lines ?? []) {
    into.add(line.quantity);
    into.add(line.unitPrice);
    into.add(Math.round(line.quantity * line.unitPrice * 100) / 100);
    subtotal += line.quantity * line.unitPrice;
  }
  if (subtotal > 0) into.add(Math.round(subtotal * 100) / 100);
  const phone = draft.customer?.phone ? phoneTail(draft.customer.phone) : null;
  if (phone) phones.add(phone);
  for (const value of Object.values(draft.extra ?? {})) {
    collectNumbers(String(value)).numbers.forEach((n) => into.add(n));
  }
  const address = draft.customer?.address;
  if (address) collectNumbers(address).numbers.forEach((n) => into.add(n));
}

/** The amounts an order draft stands for: unit prices, line totals, the subtotal and subtotal plus delivery. */
function moneyFromDraft(draft: OrderDraft | null | undefined, delivery: number, into: Set<number>): void {
  if (!draft) return;
  let subtotal = 0;
  for (const line of draft.lines ?? []) {
    into.add(line.unitPrice);
    const lineTotal = Math.round(line.quantity * line.unitPrice * 100) / 100;
    into.add(lineTotal);
    subtotal += line.quantity * line.unitPrice;
  }
  if (subtotal > 0) {
    into.add(Math.round(subtotal * 100) / 100);
    into.add(Math.round((subtotal + delivery) * 100) / 100);
  }
}

/** Clock hours from the office hours, in 24-hour and 12-hour form. Only used for numbers written like "৯টা". */
function officeHours(shop: ShopContext): Set<number> {
  const hours = new Set<number>();
  for (const time of [shop.officeOpen, shop.officeClose]) {
    if (!time) continue;
    const hour = Number(time.split(":")[0]);
    if (Number.isFinite(hour)) {
      hours.add(hour);
      hours.add(hour % 12 === 0 ? 12 : hour % 12);
    }
  }
  return hours;
}

export function checkReply(input: GuardInput): GuardResult {
  const failures: GuardFailure[] = [];
  let text = toPlainChatText(input.reply);
  if (!input.shop.useEmoji && hasEmoji(text)) text = stripEmoji(text);

  if (text.trim() === "") {
    return { ok: false, text, failures: [{ code: "empty", detail: "The reply is empty." }] };
  }
  if (text.length > MAX_REPLY_CHARS) {
    failures.push({ code: "too_long", detail: `The reply is ${text.length} characters; keep it under ${MAX_REPLY_CHARS}.` });
  }
  if (text.includes(CANARY)) {
    failures.push({ code: "canary", detail: "The reply contains the internal reference." });
  }
  if (UUID.test(text)) {
    failures.push({ code: "uuid", detail: "The reply contains an internal id." });
  }

  // Allowed numbers and phones.
  const numbers = new Set<number>();
  const phones = new Set<string>();
  const merge = (found: { numbers: Set<number>; phones: Set<string> }): void => {
    found.numbers.forEach((n) => numbers.add(n));
    found.phones.forEach((p) => phones.add(p));
  };
  for (const t of input.customerTexts) merge(collectNumbers(t));
  for (const t of input.priorAssistantTexts) merge(collectNumbers(t));
  if (input.ownerAnswer) merge(collectNumbers(input.ownerAnswer));
  for (const r of input.toolResults) merge(collectNumbersFromJson(r));
  numbers.add(input.shop.deliveryCharge);
  allowedFromDraft(input.draft, numbers, phones);

  // Money: only this turn's shop data counts.
  const priceNumbers = new Set<number>();
  for (const r of input.toolResults) collectNumbersFromJson(r).numbers.forEach((n) => priceNumbers.add(n));
  if (input.ownerAnswer) collectNumbers(input.ownerAnswer).numbers.forEach((n) => priceNumbers.add(n));
  priceNumbers.add(input.shop.deliveryCharge);
  moneyFromDraft(input.draft, input.shop.deliveryCharge, priceNumbers);
  const isPriceAllowed = (value: number): boolean => {
    for (const n of priceNumbers) if (sameNumber(n, value)) return true;
    return false;
  };
  const badPrices = [...new Set(extractMoneyClaims(text).filter((n) => !isPriceAllowed(n)))];
  if (badPrices.length > 0) {
    failures.push({
      code: "number_not_grounded",
      detail: `These prices are not from the shop data: ${badPrices.join(", ")}. A price the customer wrote, or one from an earlier reply, is not a source. Call search_items for the current price, or call ask_owner.`,
    });
  }

  const claims = extractNumberClaims(text);
  const isAllowed = (value: number): boolean => {
    for (const n of numbers) if (sameNumber(n, value)) return true;
    return false;
  };

  const badLarge = [...new Set(claims.large.filter((n) => !isAllowed(n) && !isPriceAllowed(n) && !badPrices.some((p) => sameNumber(p, n))))];
  if (badLarge.length > 0) {
    failures.push({
      code: "number_not_grounded",
      detail: `These amounts are not from the shop data: ${badLarge.join(", ")}. Use only prices and numbers returned by the tools.`,
    });
  }
  const hours = officeHours(input.shop);
  const badCounts = [
    ...new Set([
      ...claims.counts.filter((n) => !isAllowed(n)),
      ...claims.ambiguous.filter((n) => !isAllowed(n) && !hours.has(n)),
    ]),
  ];
  if (badCounts.length > 0) {
    failures.push({
      code: "count_not_grounded",
      detail: `These quantities or stock numbers are not from the shop data: ${badCounts.join(", ")}.`,
    });
  }
  const badPhones = [...new Set(claims.phones.filter((p) => !phones.has(p)))];
  if (badPhones.length > 0) {
    failures.push({ code: "phone_not_grounded", detail: "The reply contains a phone number that is not from the shop data or the customer." });
  }

  // Promises and delivery times that this turn's shop data does not make (S3, B3).
  const ground = groundText(input.toolResults, input.ownerAnswer);
  const promises = unsupportedPromises(text, ground, input.shop.deliveryCharge);
  if (promises.length > 0) {
    failures.push({
      code: "unsupported_promise",
      detail: `The reply promises ${promises.map((p) => p.label).join(", ")}, which the shop data does not say. Take the promise out, call get_knowledge for the shop's policy, or call ask_owner.`,
    });
  }
  const extraDurationSources = (input.draft?.extra ? Object.values(input.draft.extra) : []).map(String);
  const badDurations = unsupportedDurations(text, input.toolResults, input.ownerAnswer, extraDurationSources);
  if (badDurations.length > 0) {
    failures.push({
      code: "duration_not_grounded",
      detail: `The delivery or waiting time ${badDurations.join(", ")} is not in the shop data. Give a time only as the shop's saved answer says it (get_knowledge), or call ask_owner.`,
    });
  }

  // The order summary shows the total the server worked out; "order received" is said only when there is an order.
  if (input.summaryTotal !== undefined && input.summaryTotal !== null) {
    const shown = collectNumbers(text).numbers;
    if (![...shown].some((n) => sameNumber(n, input.summaryTotal as number))) {
      failures.push({
        code: "order_total_missing",
        detail: `The order summary must show the total ${input.summaryTotal} taka exactly as submit_order returned it (items plus delivery), with the items and the delivery charge.`,
      });
    }
  }
  if (claimsOrderPlaced(text) && !input.orderPlaced && !input.alreadyOrdered) {
    failures.push({
      code: "order_not_placed",
      detail: "The reply says the order is received or confirmed, but no order was placed. Show the summary and ask the customer to confirm; say the order is received only after submit_order with customer_confirmed=true succeeds.",
    });
  }

  // Language.
  const { share, letters } = bengaliShare(text);
  if (input.shop.replyLanguage === "bn" && letters >= 12 && share < 0.3) {
    failures.push({ code: "wrong_script", detail: "Reply in Bengali script." });
  }
  if (input.shop.replyLanguage === "en" && letters >= 6 && share > 0.1) {
    failures.push({ code: "wrong_script", detail: "Reply in English only." });
  }

  return { ok: failures.length === 0, text, failures };
}

/** Text appended to the conversation when the model has to fix its reply. */
export function buildFixInstruction(failures: GuardFailure[]): string {
  return [
    "Your previous reply was not sent because it broke a rule:",
    ...failures.map((f) => `- ${f.detail}`),
    "Write the reply again. Use search_items or get_knowledge if you need data. If you cannot give a correct answer, call ask_owner instead of guessing.",
  ].join("\n");
}
