// Pure request validation for the public API. No Deno or network calls, so it runs under Node tests too.

export const MAX_ROWS = 200;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface ValidationOk<T> {
  ok: true;
  value: T;
}
export interface ValidationError {
  ok: false;
  error: string;
}
export type Validation<T> = ValidationOk<T> | ValidationError;

const ITEM_FIELDS = [
  "external_id",
  "name",
  "type",
  "category",
  "description",
  "price",
  "cost_price",
  "stock",
  "is_active",
  "attributes",
  "variants",
] as const;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNumberLike(v: unknown): boolean {
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.trim() !== "" && Number.isFinite(Number(v));
  return false;
}

/** Validates the body of PUT /v1/items and returns only the fields the database function knows. */
export function validateUpsertBody(body: unknown): Validation<Record<string, unknown>[]> {
  if (!isObject(body) || !Array.isArray(body.items)) {
    return { ok: false, error: 'Body must be {"items": [ ... ]}.' };
  }
  if (body.items.length === 0) return { ok: false, error: "items must not be empty." };
  if (body.items.length > MAX_ROWS) {
    return { ok: false, error: `At most ${MAX_ROWS} items per call.` };
  }

  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < body.items.length; i++) {
    const raw = body.items[i];
    const at = `items[${i}]`;
    if (!isObject(raw)) return { ok: false, error: `${at} must be an object.` };

    if (typeof raw.external_id !== "string" || raw.external_id.trim() === "") {
      return { ok: false, error: `${at}.external_id is required (text).` };
    }
    if (typeof raw.name !== "string" || raw.name.trim() === "") {
      return { ok: false, error: `${at}.name is required (text).` };
    }
    if ("type" in raw && raw.type !== "product" && raw.type !== "service") {
      return { ok: false, error: `${at}.type must be "product" or "service".` };
    }
    for (const key of ["price", "cost_price"]) {
      if (key in raw && raw[key] !== null && (!isNumberLike(raw[key]) || Number(raw[key]) < 0)) {
        return { ok: false, error: `${at}.${key} must be a number, 0 or more.` };
      }
    }
    if ("stock" in raw && raw.stock !== null) {
      if (!isNumberLike(raw.stock) || !Number.isInteger(Number(raw.stock)) || Number(raw.stock) < 0) {
        return { ok: false, error: `${at}.stock must be a whole number, 0 or more, or null.` };
      }
    }
    if ("is_active" in raw && typeof raw.is_active !== "boolean") {
      return { ok: false, error: `${at}.is_active must be true or false.` };
    }
    if ("attributes" in raw && !isObject(raw.attributes)) {
      return { ok: false, error: `${at}.attributes must be an object.` };
    }
    if ("variants" in raw && (!Array.isArray(raw.variants) || raw.variants.length > 50)) {
      return { ok: false, error: `${at}.variants must be a list of at most 50 entries.` };
    }

    const row: Record<string, unknown> = {};
    for (const key of ITEM_FIELDS) {
      if (key in raw) row[key] = raw[key];
    }
    row.external_id = String(raw.external_id).trim();
    row.name = String(raw.name).trim();
    rows.push(row);
  }
  return { ok: true, value: rows };
}

/**
 * Validates a stock update. Accepts {"updates":[...]} or a single {"external_id":..., "stock":...}.
 * Each update needs an external_id and at least one of stock or price.
 */
export function validateStockBody(body: unknown): Validation<Record<string, unknown>[]> {
  let list: unknown[];
  if (isObject(body) && Array.isArray(body.updates)) {
    list = body.updates;
  } else if (isObject(body) && "external_id" in body) {
    list = [body];
  } else {
    return { ok: false, error: 'Body must be {"updates": [ ... ]} or a single update.' };
  }
  if (list.length === 0) return { ok: false, error: "updates must not be empty." };
  if (list.length > MAX_ROWS) return { ok: false, error: `At most ${MAX_ROWS} updates per call.` };

  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    const at = `updates[${i}]`;
    if (!isObject(raw)) return { ok: false, error: `${at} must be an object.` };
    if (typeof raw.external_id !== "string" || raw.external_id.trim() === "") {
      return { ok: false, error: `${at}.external_id is required (text).` };
    }
    const hasStock = "stock" in raw;
    const hasPrice = "price" in raw;
    if (!hasStock && !hasPrice) {
      return { ok: false, error: `${at} needs stock, price or both.` };
    }
    if (hasStock) {
      if (!isNumberLike(raw.stock) || !Number.isInteger(Number(raw.stock)) || Number(raw.stock) < 0) {
        return { ok: false, error: `${at}.stock must be a whole number, 0 or more.` };
      }
    }
    if (hasPrice && (!isNumberLike(raw.price) || Number(raw.price) < 0)) {
      return { ok: false, error: `${at}.price must be a number, 0 or more.` };
    }
    const row: Record<string, unknown> = { external_id: raw.external_id.trim() };
    if (hasStock) row.stock = raw.stock;
    if (hasPrice) row.price = raw.price;
    rows.push(row);
  }
  return { ok: true, value: rows };
}
