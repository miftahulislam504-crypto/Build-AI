// Small rules shared by the billing code. The database functions apply the same rules; these exist so the
// input is checked before it is sent, and so the tests can say in one place what the rules are.
import { normalizeBdPhone } from "../ai/text.ts";

const TRX_PATTERN = /^[A-Z0-9]{8,12}$/;

/** bKash TrxIDs are letters and digits (10 characters in practice). Spaces are removed, letters made capital. */
export function normalizeTrxId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\s-]/g, "").toUpperCase();
  return TRX_PATTERN.test(cleaned) ? cleaned : null;
}

/** The number the money was sent from, as +8801XXXXXXXXX. Null when it is not a Bangladesh mobile number. */
export function normalizeSender(raw: string | null | undefined): string | null {
  const check = normalizeBdPhone(raw);
  return check.ok ? check.normalized : null;
}

/** A bKash receiving number: 01XXXXXXXXX, as typed in the settings. Null when invalid. */
export function normalizeBkashNumber(raw: string | null | undefined): string | null {
  const check = normalizeBdPhone(raw);
  return check.ok ? check.normalized.slice(3) : null;
}

/**
 * When the plan will end after a grant of `days` days. The same plan that is still running adds the days to
 * its end date; anything else starts now. (The database function does exactly this.)
 */
export function nextPlanEnd(
  now: Date,
  current: { planId: string | null; expiresAt: string | null },
  newPlanId: string,
  days: number,
): Date {
  let start = now;
  if (current.planId === newPlanId && current.expiresAt) {
    const end = new Date(current.expiresAt);
    if (end.getTime() > now.getTime()) start = end;
  }
  return new Date(start.getTime() + days * 86_400_000);
}

/** The moment the AI stops for a plan that ends at `expiresAt` (end date plus grace days). Null: never. */
export function stopsAt(expiresAt: string | null, graceDays: number): Date | null {
  if (!expiresAt) return null;
  return new Date(new Date(expiresAt).getTime() + graceDays * 86_400_000);
}

export type PlanState = "none" | "active" | "ending_soon" | "grace";

/** What the owner should be told about the plan. */
export function planState(
  shop: { planId: string | null; planExpiresAt: string | null },
  settings: { graceDays: number; remindDays: number },
  now: Date,
): PlanState {
  if (!shop.planId) return "none";
  if (!shop.planExpiresAt) return "active";
  const end = new Date(shop.planExpiresAt).getTime();
  if (now.getTime() > end) return "grace";
  if (end - now.getTime() <= settings.remindDays * 86_400_000) return "ending_soon";
  return "active";
}
