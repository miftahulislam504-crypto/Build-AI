// Turns each courier's own status words into one small set the order screen understands.
//
// The courier's word is always kept (orders.courier_status) and shown. What is decided here is only
// "does the order move?": booked, in transit, delivered, returned or cancelled. A word that is not
// known never moves an order; it is shown as it came.
import { isRecord, str } from "./http.ts";
import type { OrderMove, ParcelStatus } from "./types.ts";

export function slug(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/** "Pickup_Requested" -> "Pickup requested". */
export function prettify(raw: string): string {
  const text = raw.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return text === "" ? "Unknown" : text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

function status(raw: string, label: string, move: OrderMove | null, partial = false): ParcelStatus {
  return { raw, label, move, partial };
}

interface Entry {
  label: string;
  move: OrderMove | null;
  partial?: boolean;
}

function fromTable(table: Record<string, Entry>, raw: string): ParcelStatus {
  const key = slug(raw);
  const entry = table[key];
  if (entry) return status(raw, entry.label, entry.move, entry.partial === true);
  // Any cancel word is a cancellation, even one this table does not list yet.
  if (key.includes("cancel")) return status(raw, prettify(raw), "cancelled");
  return status(raw, prettify(raw), null);
}

// ---------------------------------------------------------------------------
// Steadfast. Its "pending" covers everything until delivery, so a Steadfast parcel stays "booked"
// until it is delivered or cancelled.
// ---------------------------------------------------------------------------

const STEADFAST: Record<string, Entry> = {
  in_review: { label: "In review at Steadfast", move: "booked" },
  pending: { label: "With Steadfast", move: "booked" },
  hold: { label: "On hold", move: null },
  delivered: { label: "Delivered", move: "delivered" },
  partial_delivered: { label: "Partly delivered", move: "delivered", partial: true },
  cancelled: { label: "Cancelled", move: "cancelled" },
  delivered_approval_pending: { label: "Delivered, waiting for Steadfast approval", move: null },
  partial_delivered_approval_pending: { label: "Partly delivered, waiting for Steadfast approval", move: null },
  cancelled_approval_pending: { label: "Cancelled, waiting for Steadfast approval", move: null },
  unknown_approval_pending: { label: "Waiting for Steadfast approval", move: null },
  unknown: { label: "Unknown. Ask Steadfast", move: null },
};

export function steadfastStatus(raw: string): ParcelStatus {
  return fromTable(STEADFAST, raw);
}

// ---------------------------------------------------------------------------
// Pathao. Its status words are written in several styles ("Pickup_Requested", "At the Sorting Hub",
// "Delivery Failed"), so the words are matched by their parts, in this order.
// ---------------------------------------------------------------------------

export function pathaoStatus(raw: string): ParcelStatus {
  const key = slug(raw);
  const label = prettify(raw);
  const has = (...parts: string[]) => parts.some((p) => key.includes(p));

  if (has("cancel")) return status(raw, label, "cancelled");
  if (key === "delivered") return status(raw, "Delivered", "delivered");
  if (has("partial")) return status(raw, "Partly delivered", "delivered", true);
  if (key === "returned" || key === "return" || has("returned_to_merchant")) return status(raw, "Returned to you", "returned");
  if (has("return")) return status(raw, "Coming back to you", null);
  if (has("hold")) return status(raw, "On hold", null);
  if (has("fail")) return status(raw, "Delivery failed", null);
  if (has("exchange")) return status(raw, label, null);
  if (has("paid", "invoice")) return status(raw, "Payment settled", null);
  if (has("assigned_for_delivery", "out_for_delivery")) return status(raw, "Out for delivery", "in_transit");
  if (has("picked", "transit", "sorting", "hub", "warehouse")) return status(raw, label, "in_transit");
  if (has("pickup") || ["pending", "created", "new", "order_created", "updated"].includes(key)) {
    return status(raw, key === "pending" ? "Waiting for pickup" : label, "booked");
  }
  return status(raw, label, null);
}

// ---------------------------------------------------------------------------
// RedX
// ---------------------------------------------------------------------------

const REDX: Record<string, Entry> = {
  pickup_pending: { label: "Waiting for pickup", move: "booked" },
  ready_for_delivery: { label: "At a RedX hub", move: "in_transit" },
  delivery_in_progress: { label: "Out for delivery", move: "in_transit" },
  delivered: { label: "Delivered", move: "delivered" },
  agent_hold: { label: "On hold with the rider", move: null },
  agent_returning: { label: "Coming back to you", move: null },
  returned: { label: "Returned to you", move: "returned" },
  agent_area_change: { label: "Delivery area is being changed", move: null },
  // The money was paid out, so the parcel was delivered even if "delivered" was never seen between checks.
  paid: { label: "Delivered, paid out", move: "delivered" },
  cancelled: { label: "Cancelled", move: "cancelled" },
};

export function redxStatus(raw: string): ParcelStatus {
  return fromTable(REDX, raw);
}

// ---------------------------------------------------------------------------
// CarryBee
// ---------------------------------------------------------------------------

const CARRYBEE: Record<string, Entry> = {
  created: { label: "Booked", move: "booked" },
  pickup_requested: { label: "Waiting for pickup", move: "booked" },
  assigned_for_pickup: { label: "Rider on the way to pick up", move: "booked" },
  picked: { label: "Picked up", move: "in_transit" },
  pickup_failed: { label: "Pickup failed", move: null },
  pickup_cancelled: { label: "Pickup cancelled", move: "cancelled" },
  at_sorting_hub: { label: "At the sorting hub", move: "in_transit" },
  in_transit: { label: "In transit", move: "in_transit" },
  at_central_warehouse: { label: "At the central warehouse", move: "in_transit" },
  received_at_last_mile_hub: { label: "At the delivery hub", move: "in_transit" },
  assigned_for_delivery: { label: "Out for delivery", move: "in_transit" },
  delivery_on_hold: { label: "Delivery on hold", move: null },
  delivered: { label: "Delivered", move: "delivered" },
  partial_delivery: { label: "Partly delivered", move: "delivered", partial: true },
  delivery_failed: { label: "Delivery failed", move: null },
  returned_at_sorting: { label: "Coming back to you", move: null },
  returned_to_merchant: { label: "Returned to you", move: "returned" },
  exchange_initiated: { label: "Exchange started", move: null },
  exchange_completed: { label: "Exchange completed", move: null },
  paid: { label: "Cash paid out", move: null },
};

export function carrybeeStatus(raw: string): ParcelStatus {
  return fromTable(CARRYBEE, raw);
}

// ---------------------------------------------------------------------------
// Paperfly. Tracking is not a status list but one row of milestone columns (a value and a time for
// Pick, inTransit, ReceivedAtPoint, PickedForDelivery, Delivered, Returned, Partial, onHoldSchedule,
// close). A milestone that did not happen is null or "". The newest reached one decides.
// ---------------------------------------------------------------------------

function reached(row: Record<string, unknown>, name: string): boolean {
  for (const key of [name, `${name}time`]) {
    const value = str(row[key]);
    if (value !== null && value !== "0" && value.toLowerCase() !== "null") return true;
  }
  return false;
}

/** Finds the milestone row in Paperfly's answer: trackingStatus[0], or the answer itself. */
export function paperflyRow(data: unknown): Record<string, unknown> | null {
  let row: unknown = null;
  if (isRecord(data)) {
    const list = data["trackingStatus"] ?? data["trackingstatus"] ?? data["tracking_status"];
    if (Array.isArray(list)) row = list[0];
    else if (isRecord(list)) row = list;
    else row = data;
  } else if (Array.isArray(data)) {
    row = data[0];
  }
  if (!isRecord(row)) return null;
  const lower: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) lower[key.toLowerCase().replace(/[^a-z]/g, "")] = value;
  return lower;
}

export function paperflyStatus(data: unknown): ParcelStatus {
  const row = paperflyRow(data);
  if (row === null) return status("booked", "Booked, waiting for pickup", "booked");
  if (reached(row, "returned")) return status("returned", "Returned to you", "returned");
  if (reached(row, "delivered")) return status("delivered", "Delivered", "delivered");
  if (reached(row, "partial")) return status("partial", "Partly delivered", "delivered", true);
  if (reached(row, "onholdschedule")) return status("on_hold", "On hold", null);
  if (reached(row, "pickedfordelivery")) return status("picked_for_delivery", "Out for delivery", "in_transit");
  if (reached(row, "receivedatpoint")) return status("received_at_point", "At a Paperfly point", "in_transit");
  if (reached(row, "intransit")) return status("in_transit", "In transit", "in_transit");
  if (reached(row, "pick")) return status("picked", "Picked up", "in_transit");
  return status("booked", "Booked, waiting for pickup", "booked");
}
