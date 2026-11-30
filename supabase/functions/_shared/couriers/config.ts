// Courier settings. Every number and address can be changed with a function secret, so a courier
// moving its server or a different polling pace needs no code change.
import type { CourierProvider } from "./types.ts";

export interface CourierBaseUrls {
  live: string;
  /** Null for couriers without a test server (Steadfast, Paperfly). */
  sandbox: string | null;
}

export interface CourierConfig {
  baseUrls: Record<CourierProvider, CourierBaseUrls>;
  /** Weight put on a parcel when the owner did not set one. */
  defaultWeightGrams: number;
  /** A parcel is checked again after this many minutes. */
  pollMinutes: number;
  /** Parcels older than this many days are not followed any more. */
  pollMaxDays: number;
  /** At most this many parcels are checked in one run. */
  pollBatch: number;
  /** A call to a courier that takes longer than this is given up. */
  timeoutMs: number;
  /** A run stops starting new checks after this many seconds (the function has a time limit). */
  runBudgetSeconds: number;
}

// Sources: Steadfast portal docs; Pathao docs (api-hermes live, courier-api-sandbox test); RedX OpenAPI
// (openapi / sandbox hosts); Paperfly docs; CarryBee docs. Two of them are not confirmed by the courier's
// own published page, see docs/phases/PHASE-7.md: Pathao's live host and CarryBee's hosts. They can be
// overridden with COURIER_<NAME>_URL and COURIER_<NAME>_SANDBOX_URL.
export const DEFAULT_BASE_URLS: Record<CourierProvider, CourierBaseUrls> = {
  steadfast: { live: "https://portal.packzy.com/api/v1", sandbox: null },
  pathao: { live: "https://api-hermes.pathao.com", sandbox: "https://courier-api-sandbox.pathao.com" },
  redx: { live: "https://openapi.redx.com.bd/v1.0.0-beta", sandbox: "https://sandbox.redx.com.bd/v1.0.0-beta" },
  paperfly: { live: "https://api.paperfly.com.bd", sandbox: null },
  carrybee: { live: "https://developers.carrybee.com", sandbox: "https://sandbox.carrybee.com" },
};

function num(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/** Only https addresses without a login in them are accepted. Anything else falls back to the default. */
function url(value: string | undefined, fallback: string): string {
  const text = (value ?? "").trim().replace(/\/+$/, "");
  if (text === "") return fallback;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return fallback;
    return text;
  } catch {
    return fallback;
  }
}

export function loadCourierConfig(env: (name: string) => string | undefined): CourierConfig {
  const baseUrls = {} as Record<CourierProvider, CourierBaseUrls>;
  for (const provider of Object.keys(DEFAULT_BASE_URLS) as CourierProvider[]) {
    const name = provider.toUpperCase();
    const defaults = DEFAULT_BASE_URLS[provider];
    baseUrls[provider] = {
      live: url(env(`COURIER_${name}_URL`), defaults.live),
      sandbox: defaults.sandbox === null ? null : url(env(`COURIER_${name}_SANDBOX_URL`), defaults.sandbox),
    };
  }
  return {
    baseUrls,
    defaultWeightGrams: num(env("COURIER_DEFAULT_WEIGHT_GRAMS"), 500, 1, 25000),
    pollMinutes: num(env("COURIER_POLL_MINUTES"), 30, 5, 1440),
    pollMaxDays: num(env("COURIER_POLL_MAX_DAYS"), 30, 1, 120),
    pollBatch: num(env("COURIER_POLL_BATCH"), 40, 1, 200),
    timeoutMs: num(env("COURIER_TIMEOUT_MS"), 15000, 2000, 60000),
    runBudgetSeconds: num(env("COURIER_RUN_BUDGET_SECONDS"), 90, 10, 300),
  };
}

export function baseUrlFor(config: CourierConfig, provider: CourierProvider, sandbox: boolean): string {
  const urls = config.baseUrls[provider];
  if (sandbox && urls.sandbox) return urls.sandbox;
  return urls.live;
}
