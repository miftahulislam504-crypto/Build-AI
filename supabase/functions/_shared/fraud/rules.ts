// Which order moves are reported to the network. The database trigger
// (supabase/migrations/20261124000000_fraud_network.sql, fraud_orders_after_update) applies the same
// table; tools/check_fraud_privacy.py compares the two so they cannot drift apart.
//
//   delivered  <- an order that was confirmed, booked or in transit
//   cancelled  <- an order cancelled or rejected at any step before delivery: needs review, pending,
//                 confirmed, booked or in transit. Decided 25 Nov 2026: an order the owner cancels before
//                 booking counts as a customer cancellation too.
//   returned   <- an order that was booked, in transit or delivered
//
// Orders from the test chat never count.
import type { FraudOutcome } from "./types.ts";

export const COUNTED_FROM: Readonly<Record<FraudOutcome, readonly string[]>> = {
  delivered: ["confirmed", "booked", "in_transit"],
  cancelled: ["needs_review", "pending", "confirmed", "booked", "in_transit"],
  returned: ["booked", "in_transit", "delivered"],
};

/** The outcome to report for this move, or null when the move is not reported. */
export function reportedOutcome(from: string, to: string, source: string): FraudOutcome | null {
  if (source === "playground") return null;
  if (to !== "delivered" && to !== "cancelled" && to !== "returned") return null;
  return COUNTED_FROM[to].includes(from) ? to : null;
}
