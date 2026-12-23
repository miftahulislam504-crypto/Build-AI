// One place for talking to a courier over HTTP: JSON in and out, a short retry for reads, and errors
// that are readable and never contain a password, key or token.
import { CourierError, type HttpFetch } from "./types.ts";

export interface JsonResponse {
  status: number;
  ok: boolean;
  /** The parsed JSON body, or null when the body was empty or not JSON. */
  data: unknown;
  /** The first part of the body as text (for messages only). */
  text: string;
}

export interface RequestOptions {
  method: "GET" | "POST" | "PATCH";
  headers: Record<string, string>;
  body?: unknown;
  /** Name used in messages: "Steadfast". */
  courier: string;
  /** A read may be tried once more after a gateway error. A booking never is: it could book twice. */
  retry?: boolean;
  sleep?: (ms: number) => Promise<void>;
  /**
   * False for a call that changes nothing on the courier's side even though it is a POST (a login). A lost answer
   * to such a call says nothing about a parcel, so it is not "ambiguous". Default: every call but a GET.
   */
  sideEffects?: boolean;
}

const RETRY_STATUS = new Set([502, 503, 504]);

export async function requestJson(fetchFn: HttpFetch, url: string, options: RequestOptions): Promise<JsonResponse> {
  const attempts = options.retry === true ? 2 : 1;
  let last: JsonResponse | null = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response: Awaited<ReturnType<HttpFetch>>;
    try {
      response = await fetchFn(url, {
        method: options.method,
        headers: { Accept: "application/json", ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}), ...options.headers },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
    } catch {
      if (attempt < attempts) {
        await (options.sleep ?? (() => Promise.resolve()))(400);
        continue;
      }
      throw new CourierError("unavailable", `Could not reach ${options.courier}. Check again in a few minutes.`, {
        // A write that got no answer may still have been processed.
        ambiguous: options.sideEffects ?? options.method !== "GET",
      });
    }
    const text = await response.text().catch(() => "");
    let data: unknown = null;
    if (text.trim() !== "") {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    last = { status: response.status, ok: response.ok, data, text: text.slice(0, 500) };
    if (RETRY_STATUS.has(response.status) && attempt < attempts) {
      await (options.sleep ?? (() => Promise.resolve()))(400);
      continue;
    }
    return last;
  }
  return last as JsonResponse;
}

// ---------------------------------------------------------------------------
// Reading loosely typed answers
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** data.a.b.c, or undefined when any step is missing. */
export function pick(value: unknown, ...path: string[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

export function str(value: unknown): string | null {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function numOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Finds the first value stored under any of these keys, anywhere in the answer (depth 4). */
export function deepFind(value: unknown, keys: string[], depth = 4): unknown {
  if (depth < 0) return undefined;
  if (isRecord(value)) {
    for (const key of keys) {
      if (key in value && value[key] !== null && value[key] !== undefined && value[key] !== "") return value[key];
    }
    for (const inner of Object.values(value)) {
      const found = deepFind(inner, keys, depth - 1);
      if (found !== undefined) return found;
    }
  } else if (Array.isArray(value)) {
    for (const inner of value) {
      const found = deepFind(inner, keys, depth - 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * A short readable reason from a courier's error answer: its message, or the first validation text.
 * Cut to 200 characters. Only what the courier wrote about the parcel; the request is never echoed.
 */
export function errorMessage(response: JsonResponse): string | null {
  const data = response.data;
  const parts: string[] = [];
  const message = str(pick(data, "message")) ?? str(pick(data, "error")) ?? str(pick(data, "error_message"));
  if (message) parts.push(message);
  const errors = pick(data, "errors");
  if (isRecord(errors)) {
    for (const value of Object.values(errors)) {
      const first = Array.isArray(value) ? str(value[0]) : str(value);
      if (first) {
        parts.push(first);
        if (parts.length >= 3) break;
      }
    }
  } else if (Array.isArray(errors)) {
    const first = str(errors[0]);
    if (first) parts.push(first);
  }
  if (parts.length === 0) return null;
  return [...new Set(parts)].join(" ").slice(0, 200);
}

/**
 * HTTP codes that do NOT prove a booking was left unprocessed. A gateway that gives up (502, 504) or a server that
 * fails half way (500) may have made the parcel first. 503 and 429 are the courier saying "not now, nothing done".
 */
const MAYBE_PROCESSED = new Set([500, 502, 504]);

export function mayHaveBeenProcessed(status: number): boolean {
  return MAYBE_PROCESSED.has(status) || (status >= 505 && status <= 599);
}

/**
 * Turns a failed answer into a CourierError of the right kind. Pass { write: true } for a booking (a call that
 * makes a parcel): a server error is then "ambiguous", because the parcel may exist even though no good answer came.
 */
export function failure(response: JsonResponse, courier: string, what: string, options: { write?: boolean } = {}): CourierError {
  const reason = errorMessage(response);
  if (response.status === 401 || response.status === 403) {
    return new CourierError("auth", `${courier} did not accept the saved login. Connect ${courier} again.`, { status: response.status });
  }
  if (response.status === 429) {
    return new CourierError("unavailable", `${courier} is busy right now. Try again in a minute.`, { status: response.status });
  }
  if (response.status >= 500) {
    if (options.write === true && mayHaveBeenProcessed(response.status)) {
      return new CourierError(
        "unavailable",
        `${courier} had a problem (error ${response.status}) while booking, so the parcel may or may not exist. Look in your ${courier} panel before you book again.`,
        { status: response.status, ambiguous: true },
      );
    }
    return new CourierError("unavailable", `${courier} is not working right now (error ${response.status}). Try again later.`, { status: response.status });
  }
  if (response.status === 400 || response.status === 422) {
    return new CourierError("validation", reason ? `${courier} did not accept the parcel: ${reason}` : `${courier} did not accept the parcel data.`, { status: response.status });
  }
  return new CourierError("rejected", reason ? `${courier} could not ${what}: ${reason}` : `${courier} could not ${what} (error ${response.status}).`, { status: response.status });
}
