// A customer appeals against the network's record of their own phone number (Phase 8 follow-up).
//
// Two steps, no sign-in. The customer proves the number is theirs with a six-digit SMS code:
//   1. startCustomerAppeal: a code is made and stored only as a keyed hash, and sent by SMS - but only
//      for a number the network has something on. The answer is identical either way, so the page
//      cannot be used to find out which numbers are in the network.
//   2. submitCustomerAppeal: the code, a message and an optional contact. The appeal is saved as
//      verified, with only the hash of the number.
// The number is held in memory for the length of the request and never logged or stored.
import { normalizeBdPhone, toAsciiDigits } from "../ai/text.ts";
import { CONTACT_MAX, MESSAGE_MAX } from "./service.ts";
import type { SmsSender } from "./sms.ts";
import type { FraudDb } from "./types.ts";
import { safeError } from "../log.ts";

export type AppealCode = "invalid_phone" | "not_available" | "busy" | "bad_code" | "limit" | "message" | "error";

export type StartAnswer = { ok: true } | { ok: false; code: AppealCode; error: string };
export type SubmitAnswer = { ok: true } | { ok: false; code: AppealCode; error: string };

const TEXT: Record<AppealCode, string> = {
  invalid_phone: "Enter a valid Bangladesh mobile number, like 01712345678.",
  not_available: "Reporting by SMS is not available right now. Please contact the shop you ordered from.",
  busy: "Too many requests today. Please try again tomorrow.",
  bad_code: "That code is wrong or has expired. Ask for a new code.",
  limit: "You have already sent appeals today. Please try again tomorrow.",
  message: "Write what is wrong, in a few words.",
  error: "That did not work. Try again in a moment.",
};

/** An error text safe to log: any run of six or more digits (a number, a code) is hidden. */
export function safeMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : "unknown error";
  return text.replace(/[+0-9\u09E6-\u09EF][0-9\u09E6-\u09EF\s\-]{4,}[0-9\u09E6-\u09EF]/g, "[digits]").slice(0, 200);
}

function refuse(code: AppealCode, error?: string): { ok: false; code: AppealCode; error: string } {
  return { ok: false, code, error: error ?? TEXT[code] };
}

/** Six random digits, uniform (no modulo bias). */
export function makeCode(): string {
  const limit = 4_294_000_000; // largest multiple of 1,000,000 below 2^32
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while ((buffer[0] as number) >= limit);
  return String((buffer[0] as number) % 1_000_000).padStart(6, "0");
}

export function smsText(code: string, minutes: number): string {
  return `EZ Sales AI code: ${code}. Valid ${minutes} min. Use it to report a wrong parcel record for your number. Do not share it.`;
}

export interface StartResult {
  answer: StartAnswer;
  /** Sends the SMS. Run it after the answer is returned, so the answer takes the same time either way. */
  deliver: (() => Promise<void>) | null;
}

export async function startCustomerAppeal(
  deps: { db: FraudDb; sms: SmsSender | null; makeCode?: () => string; codeMinutes?: number },
  rawPhone: unknown,
): Promise<StartResult> {
  if (deps.sms === null) return { answer: refuse("not_available"), deliver: null };
  const phone = typeof rawPhone === "string" ? normalizeBdPhone(rawPhone) : null;
  if (!phone || !phone.ok) return { answer: refuse("invalid_phone"), deliver: null };

  const code = (deps.makeCode ?? makeCode)();
  const minutes = deps.codeMinutes ?? 10;
  try {
    const started = await deps.db.appealStart(phone.normalized, code);
    if (!started.ok) {
      const map = { invalid: "invalid_phone", not_ready: "not_available", busy: "busy" } as const;
      return { answer: refuse(map[started.reason]), deliver: null };
    }
    if (!started.send) return { answer: { ok: true }, deliver: null };
    const sms = deps.sms;
    return {
      answer: { ok: true },
      deliver: async () => {
        await sms.send(phone.normalized, smsText(code, minutes));
      },
    };
  } catch (error) {
    console.error("fraud appeal:", safeError(error));
    return { answer: refuse("error"), deliver: null };
  }
}

export async function submitCustomerAppeal(
  db: FraudDb,
  input: { phone: unknown; code: unknown; message: unknown; contact: unknown },
): Promise<SubmitAnswer> {
  const phone = typeof input.phone === "string" ? normalizeBdPhone(input.phone) : null;
  if (!phone || !phone.ok) return refuse("invalid_phone");
  const code = typeof input.code === "string" ? toAsciiDigits(input.code).replace(/\s/g, "") : "";
  if (!/^[0-9]{6}$/.test(code)) return refuse("bad_code");
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message === "") return refuse("message");
  if (message.length > MESSAGE_MAX) return refuse("message", `Keep the message under ${MESSAGE_MAX} characters.`);
  const contact = typeof input.contact === "string" ? input.contact.trim() : "";
  if (contact.length > CONTACT_MAX) return refuse("message", `Keep the contact under ${CONTACT_MAX} characters.`);

  try {
    const result = await db.appealVerify({ phone: phone.normalized, code, message, contact: contact === "" ? null : contact });
    if (result.ok) return { ok: true };
    const map = { invalid: "invalid_phone", not_ready: "not_available", code: "bad_code", limit: "limit" } as const;
    return refuse(map[result.reason]);
  } catch (error) {
    console.error("fraud appeal:", safeError(error));
    return refuse("error");
  }
}
