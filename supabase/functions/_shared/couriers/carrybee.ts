// CarryBee Delivery API v2. Login: Client-ID, Client-Secret and Client-Context headers on every call.
// Test server: set with COURIER_CARRYBEE_SANDBOX_URL (the default is sandbox.carrybee.com).
// Calls used: GET /api/v2/stores, POST /api/v2/orders, GET /api/v2/orders/{id}/details,
// POST /api/v2/orders/{id}/cancel. City, zone and area are optional on an order, so they are not used.
import { deepFind, errorMessage, failure, isRecord, pick, requestJson, str } from "./http.ts";
import { carrybeeStatus } from "./status.ts";
import {
  type AdapterOptions,
  type CancelResult,
  type ConnectResult,
  CourierError,
  type CourierAdapter,
  type CourierStore,
  type ParcelRef,
  type ParcelRequest,
  type ParcelResult,
  type ParcelStatus,
} from "./types.ts";
import { validateParcel } from "./validate.ts";

const NAME = "CarryBee";

export function createCarrybeeAdapter(options: AdapterOptions): CourierAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const headers = () => {
    const c = options.credentials;
    const id = c["client_id"] ?? "";
    const secret = c["client_secret"] ?? "";
    const context = c["client_context"] ?? "";
    if (!id || !secret || !context) throw new CourierError("auth", "Enter the CarryBee client id, client secret and client context.");
    return { "Client-ID": id, "Client-Secret": secret, "Client-Context": context };
  };

  async function stores(): Promise<CourierStore[]> {
    const response = await requestJson(options.fetch, `${base}/api/v2/stores`, {
      method: "GET",
      headers: headers(),
      courier: NAME,
      retry: true,
      sleep: options.sleep,
    });
    if (response.status === 401 || response.status === 403) {
      throw new CourierError("auth", "CarryBee did not accept these credentials. Copy the client id, secret and context again.", { status: response.status });
    }
    if (!response.ok) throw failure(response, NAME, "list your stores");
    // The store list sits in data.stores, data.data or data, depending on the version: take the first array.
    const candidates = [pick(response.data, "data", "stores"), pick(response.data, "data", "data"), pick(response.data, "data"), pick(response.data, "stores")];
    const list = candidates.find((c) => Array.isArray(c));
    if (!Array.isArray(list)) return [];
    const result: CourierStore[] = [];
    for (const item of list) {
      if (!isRecord(item)) continue;
      const id = str(item["id"]) ?? str(item["store_id"]);
      if (id === null) continue;
      result.push({ id, name: str(item["name"]) ?? str(item["store_name"]) ?? `Store ${id}`, address: str(item["address"]) ?? str(item["store_address"]) });
    }
    return result;
  }

  return {
    provider: "carrybee",

    listStores: stores,

    async connect(): Promise<ConnectResult> {
      const list = await stores();
      return {
        verified: true,
        accountLabel: null,
        stores: list,
        message: list.length === 0 ? "Your CarryBee account has no pickup store yet. Add one in the CarryBee panel, then connect again." : null,
      };
    },

    async createParcel(request: ParcelRequest): Promise<ParcelResult> {
      validateParcel("carrybee", request);
      if (request.store.id === null) throw new CourierError("validation", "Choose a CarryBee pickup store in the courier settings before booking.");
      const body: Record<string, unknown> = {
        store_id: request.store.id,
        merchant_order_id: request.reference,
        delivery_type: 1,
        product_type: 1,
        recipient_name: request.recipient.name.trim(),
        recipient_phone: request.recipient.phone,
        recipient_address: request.recipient.address.trim(),
        item_weight: request.weightGrams,
        collectable_amount: request.codAmount,
        item_quantity: Math.min(200, Math.max(1, request.itemCount)),
        product_description: request.itemDescription.slice(0, 250),
        is_closed_box: false,
      };
      if (request.note) body["special_instruction"] = request.note.slice(0, 250);
      const response = await requestJson(options.fetch, `${base}/api/v2/orders`, {
        method: "POST",
        headers: headers(),
        body,
        courier: NAME,
      });
      if (!response.ok) throw failure(response, NAME, "book the parcel", { write: true });
      if (isRecord(response.data) && response.data["error"] === true) {
        const reason = errorMessage(response);
        throw new CourierError("rejected", reason ? `CarryBee did not accept the parcel: ${reason}` : "CarryBee did not accept the parcel.");
      }
      const id = str(pick(response.data, "data", "order", "consignment_id")) ?? str(deepFind(response.data, ["consignment_id"]));
      if (id === null) throw new CourierError("unexpected", "CarryBee answered, but did not send a parcel id. Check your CarryBee panel before booking again.", { ambiguous: true });
      return { consignmentId: id, trackingCode: id, statusRaw: "created", statusLabel: carrybeeStatus("created").label, deliveryFee: null };
    },

    async getStatus(ref: ParcelRef): Promise<ParcelStatus> {
      const response = await requestJson(options.fetch, `${base}/api/v2/orders/${encodeURIComponent(ref.consignmentId)}/details`, {
        method: "GET",
        headers: headers(),
        courier: NAME,
        retry: true,
        sleep: options.sleep,
      });
      if (!response.ok) throw failure(response, NAME, "read the parcel status");
      const raw = str(pick(response.data, "data", "transfer_status")) ?? str(deepFind(response.data, ["transfer_status"]));
      if (raw === null) throw new CourierError("unexpected", "CarryBee sent no status for this parcel.");
      return carrybeeStatus(raw);
    },

    async cancel(ref: ParcelRef): Promise<CancelResult> {
      const response = await requestJson(options.fetch, `${base}/api/v2/orders/${encodeURIComponent(ref.consignmentId)}/cancel`, {
        method: "POST",
        headers: headers(),
        body: { cancellation_reason: "Cancelled by the merchant before pickup" },
        courier: NAME,
      });
      if (!response.ok || (isRecord(response.data) && response.data["error"] === true)) {
        const reason = errorMessage(response);
        return { ok: false, confirmed: false, message: reason ? `CarryBee did not cancel the parcel: ${reason}` : "CarryBee did not cancel the parcel. Cancel it in your CarryBee panel." };
      }
      return { ok: true, confirmed: true, message: "CarryBee cancelled the parcel." };
    },
  };
}
