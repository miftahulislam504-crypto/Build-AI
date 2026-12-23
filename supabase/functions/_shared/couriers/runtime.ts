// Wires the courier service to the real world: Supabase, the encryption key, the clock, e-mail.
// Used by the two Edge Functions (couriers, courier-worker).
import { decryptText, encryptText, importTokenKey } from "../channels/crypto.ts";
import { createRuntime } from "../ai/runtime.ts";
import { notifyOwnerAboutParcel, type ParcelNoticeKind } from "../ai/notify.ts";
import type { SupabaseLike } from "../ai/db.ts";
import { loadCourierConfig } from "./config.ts";
import { createSupabaseCourierDb } from "./db.ts";
import type { CourierServiceDeps, ParcelEvent } from "./service.ts";
import type { HttpFetch } from "./types.ts";
import { courierName } from "./validate.ts";

export type RawFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => ReturnType<HttpFetch>;

/** The events that need the owner's attention. A plain delivery is not emailed. */
const NOTICE: Partial<Record<ParcelEvent["kind"], ParcelNoticeKind>> = {
  partly_delivered: "partly_delivered",
  returned: "returned",
  cancelled: "cancelled",
  cancel_requested: "cancel_requested",
  parcel_cancelled: "parcel_cancelled",
};

/** Null when TOKEN_ENCRYPTION_KEY is not set: couriers cannot keep a login safely without it. */
export function createCourierRuntime(
  env: (name: string) => string | undefined,
  sb: SupabaseLike,
  rawFetch: RawFetch,
): CourierServiceDeps | null {
  const keyText = env("TOKEN_ENCRYPTION_KEY");
  if (!keyText) return null;
  const config = loadCourierConfig(env);
  let keyPromise: Promise<CryptoKey> | null = null;
  const key = () => (keyPromise ??= importTokenKey(keyText));

  // Every call to a courier has a time limit, so a slow courier cannot hold the function.
  const fetchWithTimeout: HttpFetch = (url, init) => rawFetch(url, { ...init, signal: AbortSignal.timeout(config.timeoutMs) });

  const ai = createRuntime(env, sb, (url, init) => rawFetch(url, init));

  return {
    db: createSupabaseCourierDb(sb),
    config,
    fetch: fetchWithTimeout,
    async encrypt(plain) {
      return encryptText(await key(), plain);
    },
    async decrypt(stored) {
      return decryptText(await key(), stored);
    },
    now: () => new Date(),
    log: (line) => console.log(line),
    notify: async (event) => {
      const kind = NOTICE[event.kind];
      if (!kind) return;
      const { data } = await sb.from("shops").select("owner_id, name, notify_courier").eq("id", event.shopId).maybeSingle();
      if (!data || data.notify_courier === false) return;
      await notifyOwnerAboutParcel(
        ai.notifyDeps,
        { ownerId: data.owner_id, name: data.name },
        { kind, orderNo: event.orderNo, courier: courierName(event.provider), label: event.label },
      );
    },
  };
}
