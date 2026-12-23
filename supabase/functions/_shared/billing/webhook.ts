// The payment-webhook endpoint's logic: a phone app forwards the bKash "You have received" text message here.
// Protected by a shared secret (BILLING_WEBHOOK_SECRET). A message that is not a bKash receipt is ignored.
import { safeEqual } from "../channels/crypto.ts";
import { normalizeSender, normalizeTrxId } from "./rules.ts";
import { parseBkashSms, type ParsedSms } from "./sms.ts";
import type { BillingDb } from "./types.ts";

export interface WebhookRequest {
  /** The secret the caller sent (see pickWebhookSecret). */
  providedSecret: string | null;
  contentType: string;
  bodyText: string;
}

/**
 * Picks the secret the caller sent. The header and the Bearer token are always read. A secret in the URL
 * (?secret=) is read only when BILLING_ALLOW_URL_SECRET is on, because a URL is written to server logs, proxies
 * and the forwarding app's history, which a header is not (R-14).
 */
export function pickWebhookSecret(args: {
  header: string | null;
  authorization: string | null;
  urlSecret: string | null;
  allowUrlSecret: boolean;
}): string | null {
  const bearer = (args.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  return args.header || bearer || (args.allowUrlSecret ? args.urlSecret : null) || null;
}

export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

const TEXT_FIELDS = ["text", "message", "body", "sms", "content", "msg"];
const ADDRESS_FIELDS = ["from", "address", "sender_id", "originating_address"];

export async function handleReceiptWebhook(
  deps: { db: BillingDb; secret: string | null; notify: (paymentId: string) => Promise<unknown> },
  request: WebhookRequest,
): Promise<WebhookResult> {
  if (!deps.secret) return { status: 503, body: { ok: false, error: "not_configured" } };
  if (!request.providedSecret || !safeEqual(request.providedSecret, deps.secret)) {
    return { status: 401, body: { ok: false, error: "unauthorized" } };
  }
  if (request.bodyText.length > 20_000) return { status: 413, body: { ok: false, error: "too_large" } };

  const fields = readFields(request);
  const parsed = fromFields(fields);
  // Not a bKash receipt: answer 200 so the forwarding app does not retry it.
  if (!parsed) return { status: 200, body: { ok: true, ignored: true } };

  const outcome = await deps.db.receiveSms({
    trxId: parsed.trxId,
    amount: parsed.amount,
    senderPhone: parsed.sender,
    at: parsed.at,
  });
  if (!outcome.ok) return { status: 200, body: { ok: true, ignored: true, reason: outcome.error ?? "rejected" } };
  if (outcome.matched && outcome.paymentId) await deps.notify(outcome.paymentId);
  return { status: 200, body: { ok: true, duplicate: outcome.duplicate ?? false, matched: outcome.matched ?? false } };
}

function readFields(request: WebhookRequest): Record<string, string> {
  const out: Record<string, string> = {};
  const type = request.contentType.toLowerCase();
  const body = request.bodyText.trim();
  if (!body) return out;
  if (type.includes("json") || body.startsWith("{")) {
    try {
      const json = JSON.parse(body);
      if (json && typeof json === "object" && !Array.isArray(json)) {
        for (const [key, value] of Object.entries(json as Record<string, unknown>)) {
          if (typeof value === "string" || typeof value === "number") out[key.toLowerCase()] = String(value);
        }
        return out;
      }
    } catch {
      // fall through: treat it as plain text
    }
  }
  if (type.includes("x-www-form-urlencoded")) {
    for (const [key, value] of new URLSearchParams(body)) out[key.toLowerCase()] = value;
    return out;
  }
  out.text = body;
  return out;
}

function fromFields(fields: Record<string, string>): ParsedSms | null {
  // The sender address of the text message, when the forwarding app sends it. bKash messages come from "bKash".
  for (const key of ADDRESS_FIELDS) {
    const value = fields[key];
    if (value && !/bkash/i.test(value)) return null;
  }
  for (const key of TEXT_FIELDS) {
    const text = fields[key];
    if (text) {
      const parsed = parseBkashSms(text);
      if (parsed) return parsed;
    }
  }
  // Ready-made fields, for a forwarding app that can fill a template.
  const trxId = normalizeTrxId(fields.trx_id ?? fields.trxid ?? null);
  const amount = Number((fields.amount ?? "").replace(/,/g, ""));
  if (trxId && Number.isFinite(amount) && amount > 0) {
    const at = fields.at ? new Date(fields.at) : null;
    return {
      trxId,
      amount,
      sender: normalizeSender(fields.sender ?? fields.from_number ?? null),
      at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
    };
  }
  return null;
}
