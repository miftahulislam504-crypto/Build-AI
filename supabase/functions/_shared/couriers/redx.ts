// RedX Open API v1.0.0-beta. Login: one token in the API-ACCESS-TOKEN header ("Bearer <token>").
// Test server: sandbox.redx.com.bd. Calls used: GET /pickup/stores (login check and stores),
// GET /areas, POST /parcel, GET /parcel/info/{id}, PATCH /parcels (cancel, applied by RedX afterwards).
import { deepFind, errorMessage, failure, isRecord, numOrNull, pick, requestJson, str } from "./http.ts";
import { redxStatus } from "./status.ts";
import {
  type AdapterOptions,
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
} from "./types.ts";
import { validateParcel } from "./validate.ts";

const NAME = "RedX";

export function createRedxAdapter(options: AdapterOptions): CourierAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const headers = () => {
    // The panel shows the token with or without the word Bearer; the header needs it once.
    const token = (options.credentials["access_token"] ?? "").trim().replace(/^bearer\s+/i, "");
    if (token === "") throw new CourierError("auth", "Enter the RedX access token.");
    return { "API-ACCESS-TOKEN": `Bearer ${token}` };
  };

  async function stores(): Promise<CourierStore[]> {
    const response = await requestJson(options.fetch, `${base}/pickup/stores`, {
      method: "GET",
      headers: headers(),
      courier: NAME,
      retry: true,
      sleep: options.sleep,
    });
    if (response.status === 401 || response.status === 403) {
      throw new CourierError("auth", "RedX did not accept this access token. Copy it again from your RedX panel.", { status: response.status });
    }
    if (!response.ok) throw failure(response, NAME, "list your pickup stores");
    const list = pick(response.data, "pickup_stores");
    if (!Array.isArray(list)) return [];
    const result: CourierStore[] = [];
    for (const item of list) {
      if (!isRecord(item)) continue;
      const id = str(item["id"]);
      if (id === null) continue;
      result.push({ id, name: str(item["name"]) ?? `Store ${id}`, address: str(item["address"]) });
    }
    return result;
  }

  return {
    provider: "redx",

    listStores: stores,

    async connect(): Promise<ConnectResult> {
      const list = await stores();
      return {
        verified: true,
        accountLabel: null,
        stores: list,
        message: list.length === 0 ? "Your RedX account has no pickup store yet. Add one in the RedX panel, then connect again." : null,
      };
    },

    async listAreas(query: AreaQuery): Promise<AreaOption[]> {
      const response = await requestJson(options.fetch, `${base}/areas`, {
        method: "GET",
        headers: headers(),
        courier: NAME,
        retry: true,
        sleep: options.sleep,
      });
      if (!response.ok) throw failure(response, NAME, "list the delivery areas");
      const list = pick(response.data, "areas");
      if (!Array.isArray(list)) return [];
      const word = (query.search ?? "").trim().toLowerCase();
      const result: AreaOption[] = [];
      for (const item of list) {
        if (!isRecord(item)) continue;
        const id = numOrNull(item["id"]);
        const name = str(item["name"]);
        if (id === null || name === null) continue;
        const code = str(item["post_code"]);
        const division = str(item["division_name"]);
        if (word !== "" && !name.toLowerCase().includes(word) && !(code ?? "").includes(word)) continue;
        result.push({ id, name, level: "area", detail: [code, division].filter(Boolean).join(", ") || null });
        if (result.length >= 40) break;
      }
      return result;
    },

    async createParcel(request: ParcelRequest): Promise<ParcelResult> {
      validateParcel("redx", request);
      const area = request.area;
      if (!area || area.areaId === undefined || !area.areaName) {
        throw new CourierError("validation", "Choose the delivery area for RedX before booking.");
      }
      const storeId = request.store.id === null ? null : numOrNull(request.store.id);
      if (storeId === null) throw new CourierError("validation", "Choose a RedX pickup store in the courier settings before booking.");
      // Field types follow RedX's own curl sample: the cash amount is a string, the rest are numbers.
      const body: Record<string, unknown> = {
        customer_name: request.recipient.name.trim(),
        customer_phone: request.recipient.phone,
        delivery_area: area.areaName,
        delivery_area_id: area.areaId,
        customer_address: request.recipient.address.trim(),
        merchant_invoice_id: request.reference,
        cash_collection_amount: String(request.codAmount),
        parcel_weight: request.weightGrams,
        value: Math.max(1, request.declaredValue),
        pickup_store_id: storeId,
      };
      if (request.note) body["instruction"] = request.note.slice(0, 200);
      const response = await requestJson(options.fetch, `${base}/parcel`, {
        method: "POST",
        headers: headers(),
        body,
        courier: NAME,
      });
      if (!response.ok) throw failure(response, NAME, "book the parcel", { write: true });
      const id = str(pick(response.data, "tracking_id")) ?? str(deepFind(response.data, ["tracking_id"]));
      if (id === null) throw new CourierError("unexpected", "RedX answered, but did not send a tracking id. Check your RedX panel before booking again.", { ambiguous: true });
      return { consignmentId: id, trackingCode: id, statusRaw: "pickup-pending", statusLabel: redxStatus("pickup-pending").label, deliveryFee: null };
    },

    async getStatus(ref: ParcelRef): Promise<ParcelStatus> {
      const response = await requestJson(options.fetch, `${base}/parcel/info/${encodeURIComponent(ref.consignmentId)}`, {
        method: "GET",
        headers: headers(),
        courier: NAME,
        retry: true,
        sleep: options.sleep,
      });
      if (!response.ok) throw failure(response, NAME, "read the parcel status");
      const raw = str(pick(response.data, "parcel", "status")) ?? str(deepFind(response.data, ["status"]));
      if (raw === null) throw new CourierError("unexpected", "RedX sent no status for this parcel.");
      return redxStatus(raw);
    },

    async cancel(ref: ParcelRef): Promise<CancelResult> {
      const response = await requestJson(options.fetch, `${base}/parcels`, {
        method: "PATCH",
        headers: headers(),
        body: {
          entity_type: "parcel-tracking-id",
          entity_id: ref.consignmentId,
          update_details: { property_name: "status", new_value: "cancelled", reason: "Cancelled by the merchant" },
        },
        courier: NAME,
      });
      if (!response.ok) {
        const reason = errorMessage(response);
        return { ok: false, confirmed: false, message: reason ? `RedX did not cancel the parcel: ${reason}` : "RedX did not cancel the parcel. Cancel it in your RedX panel." };
      }
      const accepted = isRecord(response.data) && response.data["success"] === true;
      if (!accepted) {
        const reason = errorMessage(response);
        return { ok: false, confirmed: false, message: reason ? `RedX did not cancel the parcel: ${reason}` : "RedX did not accept the cancellation. Cancel it in your RedX panel." };
      }
      // RedX applies the change afterwards ("Request Accepted"), so this is not yet a confirmation.
      return { ok: true, confirmed: false, message: "RedX accepted the cancellation. The order goes back to confirmed once RedX has applied it." };
    },
  };
}
