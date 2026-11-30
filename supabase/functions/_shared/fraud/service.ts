// The fraud check network as the Edge Function and the AI agent use it.
//
// Nothing here can leak more than numbers: every answer is built from the four fields below, so a
// later change to the database function cannot widen what a shop sees (tested in service.test.ts).
import { normalizeBdPhone } from "../ai/text.ts";
import type { FraudDb, NetworkRisk } from "./types.ts";

export type FraudLevel = "unknown" | "history" | "flagged";

/** What the app is allowed to see about a number. The keys of this object are the whole contract. */
export interface PublicCheck {
  phone: string;
  delivered: number;
  cancelled: number;
  returned: number;
  flagged: boolean;
  level: FraudLevel;
  lookups_left: number;
  lookups_limit: number;
}

export type CheckAnswer = { ok: true; check: PublicCheck } | { ok: false; error: string };
export type AppealAnswer = { ok: true } | { ok: false; error: string };

export const MESSAGE_MAX = 1000;
export const CONTACT_MAX = 200;

const BAD_PHONE = "Enter a valid Bangladesh mobile number, like 01712345678.";
const NOT_READY = "The fraud network is not set up on the server yet.";

export function levelOf(check: { delivered: number; cancelled: number; returned: number; flagged: boolean }): FraudLevel {
  if (check.flagged) return "flagged";
  return check.delivered + check.cancelled + check.returned > 0 ? "history" : "unknown";
}

/** A manual check by the owner. Uses one of the shop's daily lookups (the AI's own checks do not). */
export async function checkPhoneForOwner(db: FraudDb, shopId: string, rawPhone: unknown): Promise<CheckAnswer> {
  if (typeof rawPhone !== "string") return { ok: false, error: BAD_PHONE };
  const phone = normalizeBdPhone(rawPhone);
  if (!phone.ok) return { ok: false, error: BAD_PHONE };

  const found = await db.check(phone.normalized);
  if (!found.ready) return { ok: false, error: NOT_READY };
  if (!found.valid) return { ok: false, error: BAD_PHONE };

  const quota = await db.consumeLookup(shopId);
  if (!quota.allowed) {
    return {
      ok: false,
      error: `You have used all ${quota.limit} lookups for today. They reset at midnight, Dhaka time. Your AI agent still checks every order automatically.`,
    };
  }

  return {
    ok: true,
    check: {
      phone: phone.normalized,
      delivered: found.delivered,
      cancelled: found.cancelled,
      returned: found.returned,
      flagged: found.flagged,
      level: levelOf(found),
      lookups_left: Math.max(quota.limit - quota.used, 0),
      lookups_limit: quota.limit,
    },
  };
}

/** How many manual lookups are left today. */
export async function lookupsLeft(db: FraudDb, shopId: string): Promise<{ left: number; limit: number }> {
  const status = await db.lookupStatus(shopId);
  return { left: Math.max(status.limit - status.used, 0), limit: status.limit };
}

/** A shop reports a wrong flag or passes on a customer's complaint. Only a hash is kept. */
export async function submitAppeal(db: FraudDb, shopId: string, input: { phone: unknown; message: unknown; contact: unknown }): Promise<AppealAnswer> {
  if (typeof input.phone !== "string" || !normalizeBdPhone(input.phone).ok) return { ok: false, error: BAD_PHONE };
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message === "") return { ok: false, error: "Write what is wrong, in a few words." };
  if (message.length > MESSAGE_MAX) return { ok: false, error: `Keep the message under ${MESSAGE_MAX} characters.` };
  const contactText = typeof input.contact === "string" ? input.contact.trim() : "";
  if (contactText.length > CONTACT_MAX) return { ok: false, error: `Keep the contact under ${CONTACT_MAX} characters.` };

  const result = await db.submitAppeal({ shopId, phone: input.phone, message, contact: contactText === "" ? null : contactText });
  if (result.ok) return { ok: true };
  switch (result.reason) {
    case "limit":
      return { ok: false, error: "You have sent several reports today. Try again tomorrow." };
    case "not_ready":
      return { ok: false, error: NOT_READY };
    default:
      return { ok: false, error: BAD_PHONE };
  }
}

/**
 * The network's word on a phone number, for the AI agent's order checks. Never throws and never
 * blocks an order: when the network is off, the number is not valid, or the database fails, the
 * answer is null (the other risk checks still run).
 */
export async function networkRiskFor(db: FraudDb, rawPhone: string): Promise<NetworkRisk | null> {
  try {
    const found = await db.check(rawPhone);
    if (!found.ready || !found.valid) return null;
    return { flagged: found.flagged, delivered: found.delivered, cancelled: found.cancelled, returned: found.returned };
  } catch (error) {
    console.error("fraud: network check failed", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}
