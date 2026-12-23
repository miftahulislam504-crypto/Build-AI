// The owner's courier controls. Needs a signed-in owner; every action is checked against the owner's
// own shop, and the courier logins never leave the server.
//
// POST {action: "list"}                                         -> {ok, providers[], accounts[]}
// POST {action: "connect", provider, fields: {...}, sandbox?}   -> {ok, account, stores[], message, needs_store}
// POST {action: "settings", provider, store_id?, store_name?, default_weight_grams?} -> {ok, account}
// POST {action: "stores", provider}                             -> {ok, stores[]}
// POST {action: "areas", provider, level, parent_id?, search?}  -> {ok, areas[]}
// POST {action: "disconnect", provider}                         -> {ok}
// POST {action: "book", order_id, provider, area?, weight_grams?, cod_amount?, note?} -> {ok, order, tracking_code}
// POST {action: "cancel", order_id}                             -> {ok, cleared, message}
// POST {action: "sync", order_id}                               -> {ok, status, changed}
//
// A refusal is {ok: false, error: "text for the owner"}. The courier's own login fields are only ever
// sent TO this function (connect) and are stored encrypted.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  bookParcel,
  cancelParcel,
  connectCourier,
  disconnectCourier,
  listCourierAreas,
  listCourierStores,
  syncParcel,
  updateCourierSettings,
} from "../_shared/couriers/service.ts";
import { allProviderInfo } from "../_shared/couriers/registry.ts";
import { createCourierRuntime } from "../_shared/couriers/runtime.ts";
import type { CourierAccount } from "../_shared/couriers/store.ts";
import { CourierError, isCourierProvider, type ParcelArea } from "../_shared/couriers/types.ts";
import { authenticateOwner, CORS, json, UUID } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

/** What the app may see of an account: settings and state, never a login. */
function publicAccount(a: CourierAccount) {
  return {
    provider: a.provider,
    status: a.status,
    sandbox: a.sandbox,
    verified: a.verified,
    label: a.label,
    store_id: a.storeId,
    store_name: a.storeName,
    default_weight_grams: a.defaultWeightGrams,
    last_error: a.lastError,
    connected_at: a.connectedAt,
  };
}

function wholeNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function readArea(value: unknown): ParcelArea | null | "invalid" {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") return "invalid";
  const raw = value as Record<string, unknown>;
  const area: ParcelArea = {};
  for (const [from, to] of [["city_id", "cityId"], ["zone_id", "zoneId"], ["area_id", "areaId"]] as const) {
    if (raw[from] === undefined || raw[from] === null) continue;
    const n = wholeNumber(raw[from], 0, 1_000_000_000);
    if (n === null) return "invalid";
    area[to] = n;
  }
  if (raw["area_name"] !== undefined && raw["area_name"] !== null) {
    if (typeof raw["area_name"] !== "string" || raw["area_name"].length > 120) return "invalid";
    area.areaName = raw["area_name"].trim();
  }
  return area;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const auth = await authenticateOwner(sb, req);
  if (!auth.ok) return auth.response;
  const { shopId } = auth;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Send a JSON body." });
  }

  const deps = createCourierRuntime(env, sb, (url, init) => fetch(url, init));
  if (!deps) {
    console.error("couriers: TOKEN_ENCRYPTION_KEY is not set");
    return json(200, { ok: false, error: "Couriers are not set up on the server yet (TOKEN_ENCRYPTION_KEY)." });
  }

  const action = typeof body["action"] === "string" ? (body["action"] as string) : "";
  const providerValue = body["provider"];
  const provider = isCourierProvider(providerValue) ? providerValue : null;
  const orderId = typeof body["order_id"] === "string" && UUID.test(body["order_id"] as string) ? (body["order_id"] as string) : null;

  try {
    switch (action) {
      case "list": {
        const accounts = await deps.db.listAccounts(shopId);
        return json(200, { ok: true, providers: allProviderInfo(deps.config), accounts: accounts.map(publicAccount) });
      }

      case "connect": {
        if (!provider) return json(400, { error: "Choose a courier." });
        const result = await connectCourier(deps, { shopId, provider, sandbox: body["sandbox"] === true, fields: body["fields"] });
        return json(200, {
          ok: true,
          account: publicAccount(result.account),
          stores: result.stores,
          message: result.message,
          needs_store: result.needsStore,
        });
      }

      case "settings": {
        if (!provider) return json(400, { error: "Choose a courier." });
        const weight = body["default_weight_grams"] === undefined ? undefined : wholeNumber(body["default_weight_grams"], 1, 25000);
        if (weight === null) return json(200, { ok: false, error: "The weight must be between 1 gram and 25 kg." });
        const account = await updateCourierSettings(deps, {
          shopId,
          provider,
          storeId: typeof body["store_id"] === "string" ? (body["store_id"] as string) : undefined,
          storeName: typeof body["store_name"] === "string" ? (body["store_name"] as string) : undefined,
          defaultWeightGrams: weight,
        });
        return json(200, { ok: true, account: publicAccount(account) });
      }

      case "stores": {
        if (!provider) return json(400, { error: "Choose a courier." });
        return json(200, { ok: true, stores: await listCourierStores(deps, { shopId, provider }) });
      }

      case "areas": {
        if (!provider) return json(400, { error: "Choose a courier." });
        const level = body["level"];
        if (level !== "city" && level !== "zone" && level !== "area") return json(400, { error: "Choose city, zone or area." });
        const parentId = body["parent_id"] === undefined || body["parent_id"] === null ? undefined : wholeNumber(body["parent_id"], 0, 1_000_000_000);
        if (parentId === null) return json(400, { error: "parent_id must be a whole number." });
        const search = typeof body["search"] === "string" ? (body["search"] as string).slice(0, 60) : undefined;
        const areas = await listCourierAreas(deps, { shopId, provider, query: { level, parentId, search } });
        return json(200, { ok: true, areas });
      }

      case "disconnect": {
        if (!provider) return json(400, { error: "Choose a courier." });
        return json(200, { ok: true, removed: await disconnectCourier(deps, { shopId, provider }) });
      }

      case "book": {
        if (!provider) return json(400, { error: "Choose a courier." });
        if (!orderId) return json(400, { error: "order_id is missing or not valid." });
        const area = readArea(body["area"]);
        if (area === "invalid") return json(400, { error: "The delivery area is not valid." });
        const weight = body["weight_grams"] === undefined ? undefined : wholeNumber(body["weight_grams"], 1, 25000);
        if (weight === null) return json(200, { ok: false, error: "The weight must be between 1 gram and 25 kg." });
        const cod = body["cod_amount"] === undefined ? undefined : wholeNumber(body["cod_amount"], 0, 10_000_000);
        if (cod === null) return json(200, { ok: false, error: "The cash to collect must be a whole number of taka, 0 or more." });
        const note = typeof body["note"] === "string" ? (body["note"] as string).slice(0, 200) : null;
        const result = await bookParcel(deps, { shopId, orderId, provider, area, weightGrams: weight, codAmount: cod, note });
        return json(200, { ok: true, tracking_code: result.parcel.trackingCode, status: result.parcel.statusLabel });
      }

      case "cancel": {
        if (!orderId) return json(400, { error: "order_id is missing or not valid." });
        const result = await cancelParcel(deps, { shopId, orderId });
        return json(200, { ok: result.ok, cleared: result.cleared, message: result.message, ...(result.ok ? {} : { error: result.message }) });
      }

      case "sync": {
        if (!orderId) return json(400, { error: "order_id is missing or not valid." });
        const order = await deps.db.getOrder(shopId, orderId);
        if (!order || !order.consignmentId) return json(200, { ok: false, error: "There is no parcel on this order." });
        // The owner can refresh by hand, but not more than every 20 seconds per parcel.
        if (order.syncedAt && deps.now().getTime() - Date.parse(order.syncedAt) < 20_000) {
          return json(200, { ok: true, status: order.courierStatusLabel, changed: false });
        }
        const outcome = await syncParcel(deps, order);
        if (outcome.error) return json(200, { ok: false, error: outcome.error });
        return json(200, { ok: true, status: outcome.label, changed: outcome.changed });
      }

      default:
        return json(400, { error: "Unknown action." });
    }
  } catch (error) {
    if (error instanceof CourierError) {
      return json(200, { ok: false, error: error.message, kind: error.kind, ambiguous: error.ambiguous });
    }
    // Never echo an unexpected error: it may come from a library and hold more than the owner should see.
    console.error("couriers failed", action, safeError(error));
    return json(500, { error: "Something went wrong. Try again." });
  }
});
