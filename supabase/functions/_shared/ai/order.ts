// Order draft rules. Pure functions: prices and stock always come from the item records the
// server loaded, never from what the model says.
import { normalizeBdPhone } from "./text.ts";
import type { ItemRecord, OrderDraft, OrderLine } from "./types.ts";

export const MAX_QUANTITY = 99;

export interface RequestedLine {
  itemId: string;
  quantity: number;
  variant?: string | null;
}

export interface LineBuildResult {
  lines: OrderLine[];
  errors: string[];
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Turns requested lines into priced order lines using the server's item records. */
export function buildLines(requested: RequestedLine[], items: ItemRecord[]): LineBuildResult {
  const lines: OrderLine[] = [];
  const errors: string[] = [];
  const byId = new Map(items.map((item) => [item.id, item]));

  for (const req of requested) {
    const item = byId.get(req.itemId);
    if (!item) {
      errors.push(`item_id ${req.itemId} was not found. Use an id from search_items.`);
      continue;
    }
    const quantity = Number(req.quantity);
    // A quantity of 2.5 is refused, not cut to 2 (S3, B2: invalid input is rejected).
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      errors.push(`${item.name}: quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
      continue;
    }

    let variantName: string | null = null;
    let price = item.price;
    let stock = item.stock;

    if (item.variants.length > 0) {
      const wanted = (req.variant ?? "").trim();
      if (wanted === "") {
        errors.push(`${item.name}: ask the customer which variant. Options: ${item.variants.map((v) => v.name).join(", ")}.`);
        continue;
      }
      const match = item.variants.find((v) => sameName(v.name, wanted));
      if (!match) {
        errors.push(`${item.name}: "${wanted}" is not an option. Options: ${item.variants.map((v) => v.name).join(", ")}.`);
        continue;
      }
      variantName = match.name;
      if (match.price !== null && match.price !== undefined) price = match.price;
      if (match.stock !== null && match.stock !== undefined) stock = match.stock;
    }

    if (price === null || price === undefined) {
      errors.push(`${item.name}: no price is set, so it cannot be ordered. Use ask_owner.`);
      continue;
    }
    if (stock !== null && stock !== undefined) {
      if (stock <= 0) {
        errors.push(`${item.name}${variantName ? " " + variantName : ""}: out of stock.`);
        continue;
      }
      if (quantity > stock) {
        errors.push(`${item.name}${variantName ? " " + variantName : ""}: only ${stock} available.`);
        continue;
      }
    }

    // Same item and variant twice in one request: merge.
    const existing = lines.find((l) => l.itemId === item.id && l.variant === variantName);
    if (existing) {
      existing.quantity = Math.min(existing.quantity + quantity, MAX_QUANTITY);
    } else {
      lines.push({ itemId: item.id, name: item.name, variant: variantName, quantity, unitPrice: price });
    }
  }
  return { lines, errors };
}

export interface Totals {
  subtotal: number;
  deliveryCharge: number;
  total: number;
}

export function computeTotals(lines: OrderLine[], deliveryCharge: number): Totals {
  const subtotal = Math.round(lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0) * 100) / 100;
  const charge = lines.length === 0 ? 0 : deliveryCharge;
  return { subtotal, deliveryCharge: charge, total: Math.round((subtotal + charge) * 100) / 100 };
}

const FIELD_ALIASES: Record<string, "name" | "phone" | "address"> = {
  name: "name",
  customer_name: "name",
  phone: "phone",
  mobile: "phone",
  address: "address",
};

/** Which of the shop's required fields are still empty. "items" means no product has been added yet. */
export function missingFields(draft: OrderDraft, orderFields: string[]): string[] {
  const missing: string[] = [];
  if ((draft.lines ?? []).length === 0) missing.push("items");

  const fields = orderFields.length > 0 ? orderFields : ["name", "phone", "address"];
  for (const field of fields) {
    const alias = FIELD_ALIASES[field.toLowerCase()];
    if (alias === "name") {
      if (!(draft.customer?.name ?? "").trim()) missing.push("name");
    } else if (alias === "phone") {
      const phone = (draft.customer?.phone ?? "").trim();
      const usable = phone !== "" && (normalizeBdPhone(phone).ok || draft.customer?.phoneInsisted === true);
      if (!usable) missing.push("phone");
    } else if (alias === "address") {
      if ((draft.customer?.address ?? "").trim().length < 6) missing.push("address");
    } else if (!(draft.extra?.[field] ?? "").trim()) {
      missing.push(field);
    }
  }
  return missing;
}

export type RiskCode =
  | "phone_invalid"
  | "repeat_orders"
  | "duplicate_order"
  | "advance_paid_claimed"
  | "caution_marked"
  | "network_flagged";

export interface RiskInput {
  phoneValid: boolean;
  recentOrderCount: number;
  repeatThreshold: number;
  duplicate: boolean;
  advanceClaimed: boolean;
  /** The owner marked this customer with a caution in My Customers. */
  cautionMarked?: boolean;
  /** The shared fraud network flags this number (several cancelled parcels). A warning, never a block. */
  networkFlagged?: boolean;
}

export function assessRisk(input: RiskInput): RiskCode[] {
  const reasons: RiskCode[] = [];
  if (!input.phoneValid) reasons.push("phone_invalid");
  // recentOrderCount excludes the order being placed now.
  if (input.recentOrderCount + 1 >= input.repeatThreshold) reasons.push("repeat_orders");
  if (input.duplicate) reasons.push("duplicate_order");
  if (input.advanceClaimed) reasons.push("advance_paid_claimed");
  if (input.cautionMarked === true) reasons.push("caution_marked");
  if (input.networkFlagged === true) reasons.push("network_flagged");
  return reasons;
}

const REASON_TEXT: Record<RiskCode, string> = {
  phone_invalid: "The phone number looks wrong.",
  repeat_orders: "Several orders from this number in a short time.",
  duplicate_order: "Looks like a duplicate of a recent order.",
  advance_paid_claimed: "The customer says they paid an advance: please verify it.",
  caution_marked: "You marked this customer with a caution.",
  network_flagged: "Other EZ Sales AI shops had cancelled parcels from this number. Check before you ship.",
};

export function reviewReasonText(codes: RiskCode[]): string {
  return codes.map((c) => REASON_TEXT[c]).join(" ");
}

/** The customer details and totals for the confirmation message. Numbers here are safe to quote. */
export function buildSummary(draft: OrderDraft, deliveryCharge: number) {
  const lines = draft.lines ?? [];
  const totals = computeTotals(lines, deliveryCharge);
  return {
    lines: lines.map((l) => ({
      item_id: l.itemId,
      name: l.name,
      variant: l.variant,
      quantity: l.quantity,
      unit_price: l.unitPrice,
      line_total: Math.round(l.quantity * l.unitPrice * 100) / 100,
    })),
    subtotal: totals.subtotal,
    delivery_charge: totals.deliveryCharge,
    total: totals.total,
    customer_name: draft.customer?.name ?? null,
    phone: draft.customer?.phone ?? null,
    address: draft.customer?.address ?? null,
    extra: draft.extra ?? {},
    note: draft.note ?? null,
  };
}
