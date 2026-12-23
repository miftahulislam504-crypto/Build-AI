// Limits for the public API (R-13): how many requests an API key or an address may make in a minute, and how
// large a request body may be. The counting is done by the database function api_rate_hit.

export interface RateClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ApiLimits {
  /** Requests per minute for one API key. */
  perKeyPerMinute: number;
  /** Requests per minute for one network address, counted before the key is looked up. */
  perAddressPerMinute: number;
  /** Largest request body in bytes. 200 items at about 2 KB each is 400 KB, so 1 MB is generous. */
  maxBodyBytes: number;
}

export const DEFAULT_API_LIMITS: ApiLimits = { perKeyPerMinute: 120, perAddressPerMinute: 300, maxBodyBytes: 1_000_000 };

export function apiLimitsFromEnv(get: (name: string) => string | undefined): ApiLimits {
  const read = (name: string, fallback: number, min: number, max: number): number => {
    const value = Number(get(name));
    return Number.isFinite(value) && value >= min && value <= max ? Math.floor(value) : fallback;
  };
  return {
    perKeyPerMinute: read("API_RATE_PER_KEY_PER_MINUTE", DEFAULT_API_LIMITS.perKeyPerMinute, 1, 100_000),
    perAddressPerMinute: read("API_RATE_PER_ADDRESS_PER_MINUTE", DEFAULT_API_LIMITS.perAddressPerMinute, 1, 100_000),
    maxBodyBytes: read("API_MAX_BODY_BYTES", DEFAULT_API_LIMITS.maxBodyBytes, 1_000, 10_000_000),
  };
}

/** The caller's address as the platform reports it. Only used to count requests, never stored with a name. */
export function clientAddress(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const raw = headers.get("cf-connecting-ip") || forwarded || headers.get("x-real-ip") || "unknown";
  return raw.slice(0, 64);
}

export interface RateVerdict {
  allowed: boolean;
  retryAfter: number;
}

/**
 * Counts one request in `bucket`. If the counter cannot be reached the request is allowed: a broken counter
 * must not take the whole API down. The failure is logged so it shows up in the function logs.
 */
export async function rateHit(sb: RateClient, bucket: string, limit: number, windowSeconds = 60): Promise<RateVerdict> {
  try {
    const { data, error } = await sb.rpc("api_rate_hit", { p_bucket: bucket, p_limit: limit, p_window_seconds: windowSeconds });
    if (error || !data || typeof data !== "object") {
      console.error("rate limit check failed");
      return { allowed: true, retryAfter: 0 };
    }
    const row = data as { allowed?: unknown; retry_after?: unknown };
    return { allowed: row.allowed !== false, retryAfter: Number(row.retry_after) > 0 ? Number(row.retry_after) : windowSeconds };
  } catch {
    console.error("rate limit check failed");
    return { allowed: true, retryAfter: 0 };
  }
}

export type BodyResult = { ok: true; value: unknown } | { ok: false; status: number; error: string };

/** Reads a JSON body, refusing one that is larger than `maxBytes` (by its header, then by its real length). */
export async function readJsonBody(req: { headers: { get(name: string): string | null }; text(): Promise<string> }, maxBytes: number): Promise<BodyResult> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413, error: `The request is larger than ${maxBytes} bytes.` };
  const text = await req.text();
  if (new TextEncoder().encode(text).length > maxBytes) return { ok: false, status: 413, error: `The request is larger than ${maxBytes} bytes.` };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "The body is not valid JSON." };
  }
}
