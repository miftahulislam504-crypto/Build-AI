// Pathao Courier Merchant API. Login: client id, client secret, and the merchant panel email and
// password. The password is exchanged for an access token and a refresh token
// (POST /aladdin/api/v1/issue-token); the token is refreshed before it expires and once more if a call
// is answered with 401. Test server: courier-api-sandbox.pathao.com.
// Calls used: stores, city-list, cities/{id}/zone-list, zones/{id}/area-list, orders, orders/{id}/info.
// The API has no cancel call and no way to look up a parcel but by its consignment id.
import { deepFind, failure, isRecord, numOrNull, pick, requestJson, type JsonResponse, str } from "./http.ts";
import { pathaoStatus } from "./status.ts";
import {
  type AreaOption,
  type AreaQuery,
  type CancelResult,
  type ConnectResult,
  CourierError,
  type CourierAdapter,
  type CourierStore,
  type ParcelRef,
  type ParcelRequest,
  type ParcelResult,
  type ParcelStatus,
  type PathaoAdapterOptions,
  type PathaoTokens,
} from "./types.ts";
import { validateParcel } from "./validate.ts";

const NAME = "Pathao";
const API = "/aladdin/api/v1";
/** The access token is replaced this long before it stops working. */
export const PATHAO_TOKEN_SKEW_MS = 5 * 60_000;

/** True while the access token will work for at least the skew. */
export function pathaoTokensUsable(tokens: PathaoTokens | null | undefined, now: Date): tokens is PathaoTokens {
  return !!tokens && Date.parse(tokens.expiresAt) - now.getTime() > PATHAO_TOKEN_SKEW_MS;
}

/** Weight in kilograms as Pathao wants it: 0.5 to 10, one decimal, as text. */
export function pathaoWeight(grams: number): string {
  const kg = Math.min(10, Math.max(0.5, Math.round(grams / 100) / 10));
  return String(kg);
}

export function createPathaoAdapter(options: PathaoAdapterOptions): CourierAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const now = options.now ?? (() => new Date());
  let tokens: PathaoTokens | null = options.tokens ?? null;

  function login(): { client_id: string; client_secret: string; username: string; password: string } {
    const c = options.credentials;
    const out = { client_id: c["client_id"] ?? "", client_secret: c["client_secret"] ?? "", username: c["username"] ?? "", password: c["password"] ?? "" };
    if (!out.client_id || !out.client_secret || !out.username || !out.password) {
      throw new CourierError("auth", "Enter the Pathao client id, client secret, email and password.");
    }
    return out;
  }

  async function saveTokens(data: unknown): Promise<PathaoTokens> {
    const source = isRecord(pick(data, "data")) && str(pick(data, "access_token")) === null ? pick(data, "data") : data;
    const access = str(pick(source, "access_token"));
    const refresh = str(pick(source, "refresh_token"));
    if (access === null || refresh === null) throw new CourierError("unexpected", "Pathao did not send a login token.");
    const seconds = numOrNull(pick(source, "expires_in")) ?? 3600;
    tokens = { accessToken: access, refreshToken: refresh, expiresAt: new Date(now().getTime() + seconds * 1000).toISOString() };
    try {
      await options.onTokens?.(tokens);
    } catch {
      // Saving is a convenience: the new tokens still work for this call, and a later call logs in again if needed.
    }
    return tokens;
  }

  async function issue(body: Record<string, string>): Promise<PathaoTokens | null> {
    const response = await requestJson(options.fetch, `${base}${API}/issue-token`, {
      method: "POST",
      headers: {},
      body,
      courier: NAME,
      // A login makes no parcel: a lost answer here says nothing about a booking.
      sideEffects: false,
    });
    if (response.ok) return await saveTokens(response.data);
    if (response.status >= 500 || response.status === 429) throw failure(response, NAME, "log in");
    return null;
  }

  /** Gets a new token pair: with the refresh token first, with the password when that is refused. */
  async function renew(): Promise<PathaoTokens> {
    const credentials = login();
    if (tokens?.refreshToken) {
      const refreshed = await issue({
        client_id: credentials.client_id,
        client_secret: credentials.client_secret,
        refresh_token: tokens.refreshToken,
        grant_type: "refresh_token",
      });
      if (refreshed) return refreshed;
    }
    const issued = await issue({ ...credentials, grant_type: "password" });
    if (issued) return issued;
    throw new CourierError(
      "auth",
      "Pathao did not accept this login. Use the client id and secret from your Pathao developer page and your merchant panel email and password.",
    );
  }

  async function accessToken(force: boolean): Promise<string> {
    if (!force && pathaoTokensUsable(tokens, now())) return tokens.accessToken;
    // S4/E4: with a gate, one request at a time renews, and the others use what it saved.
    if (!options.refreshGate) return (await renew()).accessToken;
    const next = await options.refreshGate({ stale: tokens }, renew);
    tokens = next;
    return next.accessToken;
  }

  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<JsonResponse> {
    const send = async (force: boolean) =>
      await requestJson(options.fetch, `${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${await accessToken(force)}` },
        body,
        courier: NAME,
        retry: method === "GET",
        sleep: options.sleep,
      });
    const first = await send(false);
    // An expired or revoked token: log in again once and repeat the call. Nothing was processed on a 401.
    if (first.status === 401) return await send(true);
    return first;
  }

  function rows(response: JsonResponse): Record<string, unknown>[] {
    const list = pick(response.data, "data", "data") ?? pick(response.data, "data");
    return Array.isArray(list) ? list.filter(isRecord) : [];
  }

  async function stores(): Promise<CourierStore[]> {
    const response = await call("GET", `${API}/stores`);
    if (!response.ok) throw failure(response, NAME, "list your stores");
    const result: CourierStore[] = [];
    for (const row of rows(response)) {
      const id = str(row["store_id"]);
      if (id === null || row["is_active"] === 0 || row["is_active"] === false) continue;
      result.push({ id, name: str(row["store_name"]) ?? `Store ${id}`, address: str(row["store_address"]) });
    }
    return result;
  }

  return {
    provider: "pathao",

    listStores: stores,

    async connect(): Promise<ConnectResult> {
      await accessToken(true);
      const list = await stores();
      return {
        verified: true,
        accountLabel: null,
        stores: list,
        message: list.length === 0 ? "Your Pathao account has no active store yet. Add one in the Pathao panel (it needs about an hour of approval), then connect again." : null,
      };
    },

    async listAreas(query: AreaQuery): Promise<AreaOption[]> {
      let path: string;
      if (query.level === "city") path = `${API}/city-list`;
      else if (query.parentId === undefined) throw new CourierError("validation", "Choose the city first.");
      else if (query.level === "zone") path = `${API}/cities/${query.parentId}/zone-list`;
      else path = `${API}/zones/${query.parentId}/area-list`;
      const response = await call("GET", path);
      if (!response.ok) throw failure(response, NAME, "list the delivery places");
      const idKey = `${query.level}_id`;
      const nameKey = `${query.level}_name`;
      const word = (query.search ?? "").trim().toLowerCase();
      const result: AreaOption[] = [];
      for (const row of rows(response)) {
        const id = numOrNull(row[idKey]);
        const name = str(row[nameKey]);
        if (id === null || name === null) continue;
        if (query.level === "area" && row["home_delivery_available"] === false) continue;
        if (word !== "" && !name.toLowerCase().includes(word)) continue;
        result.push({ id, name: name.trim(), level: query.level });
      }
      return result;
    },

    async createParcel(request: ParcelRequest): Promise<ParcelResult> {
      validateParcel("pathao", request);
      const storeId = request.store.id === null ? null : numOrNull(request.store.id);
      if (storeId === null) throw new CourierError("validation", "Choose a Pathao store in the courier settings before booking.");
      const body: Record<string, unknown> = {
        store_id: storeId,
        merchant_order_id: request.reference,
        recipient_name: request.recipient.name.trim(),
        recipient_phone: request.recipient.phone,
        recipient_address: request.recipient.address.trim(),
        delivery_type: 48,
        item_type: 2,
        item_quantity: Math.max(1, request.itemCount),
        item_weight: pathaoWeight(request.weightGrams),
        amount_to_collect: request.codAmount,
        item_description: request.itemDescription.slice(0, 200),
      };
      if (request.note) body["special_instruction"] = request.note.slice(0, 200);
      // City and zone are optional: Pathao works them out from the address when they are left out.
      if (request.area?.cityId !== undefined) body["recipient_city"] = request.area.cityId;
      if (request.area?.zoneId !== undefined) body["recipient_zone"] = request.area.zoneId;
      if (request.area?.areaId !== undefined) body["recipient_area"] = request.area.areaId;

      const response = await call("POST", `${API}/orders`, body);
      if (!response.ok) throw failure(response, NAME, "book the parcel", { write: true });
      const id = str(pick(response.data, "data", "consignment_id")) ?? str(deepFind(response.data, ["consignment_id"]));
      if (id === null) throw new CourierError("unexpected", "Pathao answered, but did not send a parcel id. Check your Pathao panel before booking again.", { ambiguous: true });
      const raw = str(pick(response.data, "data", "order_status")) ?? "Pending";
      return {
        consignmentId: id,
        trackingCode: id,
        statusRaw: raw,
        statusLabel: pathaoStatus(raw).label,
        deliveryFee: numOrNull(pick(response.data, "data", "delivery_fee")),
      };
    },

    async getStatus(ref: ParcelRef): Promise<ParcelStatus> {
      const response = await call("GET", `${API}/orders/${encodeURIComponent(ref.consignmentId)}/info`);
      if (!response.ok) throw failure(response, NAME, "read the parcel status");
      const raw = str(pick(response.data, "data", "order_status_slug")) ?? str(pick(response.data, "data", "order_status"));
      if (raw === null) throw new CourierError("unexpected", "Pathao sent no status for this parcel.");
      return pathaoStatus(raw);
    },

    cancel(): Promise<CancelResult> {
      return Promise.resolve({
        ok: false,
        confirmed: false,
        message: "Pathao cannot cancel a parcel through its API. Cancel it in your Pathao merchant panel. The order follows once Pathao shows it as cancelled.",
      });
    },
  };
}
