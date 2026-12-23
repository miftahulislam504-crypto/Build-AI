// Steadfast Courier, API v1. Login: Api-Key and Secret-Key headers on every call, no tokens.
// There is no test server. Calls used: GET /get_balance (login check), POST /create_order,
// GET /status_by_cid/{id}. The API has no cancel call.
import { deepFind, errorMessage, failure, isRecord, numOrNull, pick, requestJson, str } from "./http.ts";
import { steadfastStatus } from "./status.ts";
import {
  type AdapterOptions,
  type CancelResult,
  type ConnectResult,
  CourierError,
  type CourierAdapter,
  type ParcelLookup,
  type ParcelRef,
  type ParcelRequest,
  type ParcelResult,
  type ParcelStatus,
} from "./types.ts";
import { validateParcel } from "./validate.ts";

const NAME = "Steadfast";

export function createSteadfastAdapter(options: AdapterOptions): CourierAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const headers = () => {
    const key = options.credentials["api_key"] ?? "";
    const secret = options.credentials["secret_key"] ?? "";
    if (!key || !secret) throw new CourierError("auth", "Enter the Steadfast API key and secret key.");
    return { "Api-Key": key, "Secret-Key": secret };
  };

  // Steadfast sometimes answers HTTP 200 with {status: 400, ...} inside.
  function innerFailure(data: unknown): boolean {
    const code = numOrNull(pick(data, "status"));
    return code !== null && code >= 400;
  }

  return {
    provider: "steadfast",

    async connect(): Promise<ConnectResult> {
      const response = await requestJson(options.fetch, `${base}/get_balance`, {
        method: "GET",
        headers: headers(),
        courier: NAME,
        retry: true,
        sleep: options.sleep,
      });
      if (!response.ok || innerFailure(response.data)) {
        if (response.status === 401 || response.status === 403 || innerFailure(response.data)) {
          throw new CourierError("auth", "Steadfast did not accept this API key and secret key. Copy them again from your Steadfast panel.", { status: response.status });
        }
        throw failure(response, NAME, "check the login");
      }
      return { verified: true, accountLabel: null, stores: [], message: null };
    },

    async createParcel(request: ParcelRequest): Promise<ParcelResult> {
      validateParcel("steadfast", request);
      const body: Record<string, unknown> = {
        invoice: request.reference,
        recipient_name: request.recipient.name.trim(),
        recipient_phone: request.recipient.phone,
        recipient_address: request.recipient.address.trim(),
        cod_amount: request.codAmount,
        item_description: request.itemDescription.slice(0, 200),
      };
      if (request.note) body["note"] = request.note.slice(0, 200);
      const response = await requestJson(options.fetch, `${base}/create_order`, {
        method: "POST",
        headers: headers(),
        body,
        courier: NAME,
      });
      if (!response.ok || innerFailure(response.data)) {
        if (innerFailure(response.data) && response.ok) {
          const reason = errorMessage(response);
          throw new CourierError("validation", reason ? `Steadfast did not accept the parcel: ${reason}` : "Steadfast did not accept the parcel data.");
        }
        throw failure(response, NAME, "book the parcel", { write: true });
      }
      const consignment = pick(response.data, "consignment");
      const id = str(pick(consignment, "consignment_id")) ?? str(deepFind(response.data, ["consignment_id"]));
      if (id === null) throw new CourierError("unexpected", "Steadfast answered, but did not send a parcel id. Check your Steadfast panel before booking again.", { ambiguous: true });
      const tracking = str(pick(consignment, "tracking_code")) ?? id;
      const raw = str(pick(consignment, "status")) ?? "in_review";
      const mapped = steadfastStatus(raw);
      return { consignmentId: id, trackingCode: tracking, statusRaw: raw, statusLabel: mapped.label, deliveryFee: null };
    },

    /**
     * Steadfast documents a status look-up by the invoice we sent (our reference). The answer holds the delivery
     * status only, no consignment id, so a parcel found this way is saved with the reference as its id and later
     * checks use the same look-up (see getStatus). { found: false } only for a clear 404.
     */
    async findByReference(reference: string): Promise<ParcelLookup> {
      const response = await requestJson(options.fetch, `${base}/status_by_invoice/${encodeURIComponent(reference)}`, {
        method: "GET",
        headers: headers(),
        courier: NAME,
        retry: true,
        sleep: options.sleep,
      });
      const inner = numOrNull(pick(response.data, "status"));
      // "No such parcel" counts only when it is a JSON answer of the API itself: a 404 page of a gateway proves nothing.
      if (isRecord(response.data) && (response.status === 404 || (response.ok && inner === 404))) return { found: false };
      if (!response.ok) throw failure(response, NAME, "look up the parcel");
      const raw = str(pick(response.data, "delivery_status"));
      if (raw === null || (inner !== null && inner >= 400)) {
        throw new CourierError("unexpected", `Steadfast gave no clear answer about ${reference}. Look in your Steadfast panel.`);
      }
      const mapped = steadfastStatus(raw);
      return { found: true, parcel: { consignmentId: reference, trackingCode: reference, statusRaw: raw, statusLabel: mapped.label, deliveryFee: null } };
    },

    async getStatus(ref: ParcelRef): Promise<ParcelStatus> {
      // A parcel found by reference has no numeric consignment id: ask by the invoice then.
      const byInvoice = !/^\d+$/.test(ref.consignmentId);
      const path = byInvoice ? `status_by_invoice/${encodeURIComponent(ref.consignmentId)}` : `status_by_cid/${encodeURIComponent(ref.consignmentId)}`;
      const response = await requestJson(options.fetch, `${base}/${path}`, {
        method: "GET",
        headers: headers(),
        courier: NAME,
        retry: true,
        sleep: options.sleep,
      });
      if (!response.ok) throw failure(response, NAME, "read the parcel status");
      const raw = str(pick(response.data, "delivery_status"));
      if (raw === null) {
        const code = isRecord(response.data) ? numOrNull(response.data["status"]) : null;
        throw new CourierError("unexpected", `Steadfast sent no delivery status${code !== null ? ` (code ${code})` : ""}.`);
      }
      return steadfastStatus(raw);
    },

    cancel(): Promise<CancelResult> {
      return Promise.resolve({
        ok: false,
        confirmed: false,
        message: "Steadfast cannot cancel a parcel through its API. Cancel it in your Steadfast panel or ask Steadfast support.",
      });
    },
  };
}
