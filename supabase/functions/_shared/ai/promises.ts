// Promises and claims in a chat reply that the shop's own data must support (S3, workstream B3). The number check in
// guard.ts covers prices and counts; these cover what a customer may rely on without a number: free delivery, a
// guarantee or warranty, a refund, a return, an offer, a delivery day, and a delivery time ("3 days").
//
// The rule is the one for prices (R-01, R-02): a promise is allowed only when this turn's shop data says it: a saved
// answer, an item description, the owner's answer, or (for free delivery) a delivery charge of zero. A sentence that
// declines, hedges or hands over to the owner ("I will ask whether there is a guarantee") makes no promise and passes.
import { PROMISES } from "../content/guard.ts";
import { collectNumbers, collectNumbersFromJson, extractDurationClaims, sameNumber } from "./text.ts";

/** Promise kinds of the content guard, plus two that only matter in a chat. */
const CHAT_PROMISES: Array<{ label: string; pattern: RegExp }> = [
  ...PROMISES,
  { label: "a return or exchange", pattern: /রিটার্ন|এক্সচেঞ্জ|পণ্য ফেরত|পণ্য বদল|\breturn policy\b|\bexchange policy\b|\bcan be (?:returned|exchanged)\b|\bwe (?:accept|allow) returns?\b/iu },
];

/**
 * Words that make a sentence a refusal, a question or a hand-over to the owner: no promise is made in it.
 * Deliberately NOT here: "নেই", "no", "if" and "মালিক". They also appear in promises ("কোনো চার্জ নেই", "no delivery charge",
 * "if you order above 5000, delivery is free"). A wrong block costs one more model call; a wrong pass costs a customer
 * who was promised something the shop never offered.
 */
const NO_PROMISE = /হয় না|যাবে না|পারব না|পারি না|সম্ভব না|সম্ভব নয়|দিতে পারছি না|জিজ্ঞেস|জিজ্ঞাসা|জানিয়ে|জানাব|জানাচ্ছি|জেনে|কি না|কিনা|\bnot\b|n't|\bcannot\b|\bunable\b|\bask\b|\bcheck\b|\bconfirm\b|\bwhether\b/iu;

const SENTENCE_END = /[।.!?\n]+/u;

const DELIVERY_CONTEXT = /ডেলিভারি|পাঠ|পৌঁছ|পাবেন|হাতে|\bdeliver|\bship|\barrive|\breach|\breceive/iu;
const DELIVERY_DAY = /আগামীকাল|কালকেই|কালই|পরশু|আজকেই|আজই|\bsame.?day\b|\bnext.?day\b|\btomorrow\b/iu;

export interface PromiseProblem {
  kind: "promise" | "delivery_day";
  label: string;
}

/** What this turn's shop data says, as one string: tool results (saved answers, item descriptions) and the owner's answer. */
export function groundText(toolResults: unknown[], ownerAnswer?: string): string {
  const parts = toolResults.map((r) => {
    try {
      return JSON.stringify(r);
    } catch {
      return "";
    }
  });
  if (ownerAnswer) parts.push(ownerAnswer);
  return parts.join("\n");
}

/** Promises in the reply that the shop data does not make. Empty means the reply is fine. */
export function unsupportedPromises(reply: string, ground: string, deliveryCharge: number): PromiseProblem[] {
  const sentences = reply.split(SENTENCE_END).filter((s) => s.trim() !== "");
  const problems: PromiseProblem[] = [];

  for (const promise of CHAT_PROMISES) {
    const said = sentences.some((s) => promise.pattern.test(s) && !NO_PROMISE.test(s));
    if (!said || promise.pattern.test(ground)) continue;
    if (promise.label === "free delivery" && deliveryCharge === 0) continue;
    problems.push({ kind: "promise", label: promise.label });
  }

  const saidDay = sentences.some((s) => DELIVERY_DAY.test(s) && DELIVERY_CONTEXT.test(s) && !NO_PROMISE.test(s));
  if (saidDay && !DELIVERY_DAY.test(ground)) problems.push({ kind: "delivery_day", label: "a delivery day" });
  return problems;
}

/**
 * Delivery times (a number with a unit of time) in the reply that are not in this turn's shop data. A sentence that
 * declines or hands over to the owner is not a promise, so a refusal may repeat the customer's own number
 * ("2 hours is not possible").
 */
export function unsupportedDurations(reply: string, toolResults: unknown[], ownerAnswer: string | undefined, extra: string[] = []): number[] {
  const promising = reply.split(SENTENCE_END).filter((s) => s.trim() !== "" && !NO_PROMISE.test(s));
  const claims = promising.flatMap((s) => extractDurationClaims(s));
  if (claims.length === 0) return [];
  const allowed = new Set<number>();
  for (const r of toolResults) collectNumbersFromJson(r).numbers.forEach((n) => allowed.add(n));
  if (ownerAnswer) collectNumbers(ownerAnswer).numbers.forEach((n) => allowed.add(n));
  for (const text of extra) collectNumbers(text).numbers.forEach((n) => allowed.add(n));
  return [...new Set(claims.filter((c) => ![...allowed].some((a) => sameNumber(a, c))))];
}

// "Your order is received / confirmed" is true only when an order exists. Past-tense phrases only: "please confirm the
// order" is a request, not a claim.
const ORDER_PLACED_BN = /অর্ডার\S*\s+(?:কনফার্ম|গ্রহণ|রিসিভ|সম্পন্ন|প্লেস|নিশ্চিত)(?:\s+করা)?\s+হয়েছে|অর্ডার\S*\s+পেয়েছি/u;
const ORDER_PLACED_EN = /\border\s+(?:has\s+been|is|was)\s+(?:placed|received|confirmed)\b|\bwe(?:'ve|\s+have)\s+received\s+your\s+order\b|\byour\s+order\s+(?:is\s+)?(?:placed|confirmed|received)\b/iu;

export function claimsOrderPlaced(reply: string): boolean {
  return reply.split(SENTENCE_END).some((s) => (ORDER_PLACED_BN.test(s) || ORDER_PLACED_EN.test(s)) && !NO_PROMISE.test(s));
}
