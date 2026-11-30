// Reads the bKash "You have received Tk ..." text message that the operator's phone forwards.
//
// The format below comes from public examples of bKash messages, not from a bKash document, so it is
// deliberately lenient and strict about only one thing: the text must say the money was RECEIVED and carry a
// TrxID and a Tk amount. Test it with a real message from your own phone before relying on it.
//
//   You have received Tk 800.00 from 01XXXXXXXXX. Fee Tk 0.00. Balance Tk 1,234.00. TrxID 9G4HAB12CD at 27/11/2026 14:32
import { normalizeBdPhone } from "../ai/text.ts";
import { normalizeTrxId } from "./rules.ts";

export interface ParsedSms {
  trxId: string;
  amount: number;
  /** +8801XXXXXXXXX, or null when the message shows no usable number. */
  sender: string | null;
  /** ISO time (the SMS shows Bangladesh time, UTC+6), or null. */
  at: string | null;
}

export function parseBkashSms(text: string): ParsedSms | null {
  if (typeof text !== "string" || text.length > 2000) return null;
  const body = text.replace(/\s+/g, " ").trim();
  if (!/\byou have received\b/i.test(body)) return null;

  const trx = /\bTrx\s?ID\s*[:.]?\s*([A-Za-z0-9]{8,12})\b/i.exec(body);
  if (!trx) return null;
  const trxId = normalizeTrxId(trx[1]);
  if (!trxId) return null;

  // The first amount is the money that arrived; the fee and the balance come after it.
  const amountMatch = /\bTk\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(body);
  if (!amountMatch) return null;
  const amount = Number(amountMatch[1].replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  let sender: string | null = null;
  const from = /\bfrom\s+(\+?[0-9][0-9\s-]{9,15})/i.exec(body);
  if (from) {
    const check = normalizeBdPhone(from[1].replace(/[^0-9+]/g, ""));
    if (check.ok) sender = check.normalized;
  }

  let at: string | null = null;
  const when = /\bat\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/i.exec(body);
  if (when) {
    const [, d, m, y, hh, mm] = when;
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T${hh.padStart(2, "0")}:${mm}:00+06:00`;
    const time = new Date(iso);
    if (!Number.isNaN(time.getTime())) at = time.toISOString();
  }

  return { trxId, amount, sender, at };
}
