// Paperfly merchant API. Login: the merchant panel username and password (HTTP Basic) plus the
// "paperflykey" header from the panel's API Docs page. There is no test server and no call that only
// checks a login, so a connection is "saved, checked at the first booking".
// Calls used: POST /merchant/api/service/new_order_v2.php, POST /API-Order-Tracking,
// POST /api/v1/cancel-order. Parcels are identified by OUR reference, not by a courier id.
import { deepFind, errorMessage, failure, numOrNull, requestJson, str } from "./http.ts";
import { paperflyStatus } from "./status.ts";
import {
  type AdapterOptions,
  type CancelResult,
  type ConnectResult,
  CourierError,
  type CourierAdapter,
  type ParcelRef,
  type ParcelRequest,
  type ParcelResult,
  type ParcelStatus,
} from "./types.ts";
import { validateParcel } from "./validate.ts";

const NAME = "Paperfly";

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Weight in kilograms as text ("0.5"), as Paperfly wants it. */
export function paperflyWeight(grams: number): string {
  return String(Math.max(0.1, Math.round(grams / 100) / 10));
}

export function createPaperflyAdapter(options: AdapterOptions): CourierAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const headers = () => {
    const user = options.credentials["username"] ?? "";
    const password = options.credentials["password"] ?? "";
    const key = options.credentials["api_key"] ?? "";
    if (!user || !password || !key) throw new CourierError("auth", "Enter the Paperfly username, password and the paperflykey from the API Docs page.");
    return { Authorization: `Basic ${base64Utf8(`${user}:${password}`)}`, paperflykey: key };
  };

  /** HTTP 200 can still carry a failure in response_code. */
  function codeFailed(data: unknown): boolean {
    const code = numOrNull(deepFind(data, ["response_code", "responseCode"], 1));
    return code !== null && code >= 400;
  }

  return {
    provider: "paperfly",

    async connect(): Promise<ConnectResult> {
      // The only way to touch the API without creating a parcel is to ask about one that does not exist.
      const response = await requestJson(options.fetch, `${base}/API-Order-Tracking`, {
        method: "POST",
        headers: headers(),
        body: { ReferenceNumber: "BUILDAI-LOGIN-CHECK" },
        courier: NAME,
        // Tracking is a POST but only reads.
        sideEffects: false,
        retry: true,
        sleep: options.sleep,
      });
      if (response.status === 401 || response.status === 403) {
        throw new CourierError("auth", "Paperfly did not accept this username and password.", { status: response.status });
      }
      if (response.status >= 500) throw failure(response, NAME, "check the login");
      return {
        verified: false,
        accountLabel: null,
        stores: [],
        message: "Saved. Paperfly has no way to test a login, so it is checked when you book the first parcel.",
      };
    },

    async createParcel(request: ParcelRequest): Promise<ParcelResult> {
      validateParcel("paperfly", request);
      const storeName = request.store.name?.trim() ?? "";
      if (storeName === "") throw new CourierError("validation", "Enter your Paperfly store name in the courier settings before booking.");
      const body = {
        merchantOrderReference: request.reference,
        storeName,
        productBrief: request.itemDescription.slice(0, 200) || `Order ${request.orderNo}`,
        packagePrice: String(request.codAmount),
        max_weight: paperflyWeight(request.weightGrams),
        customerName: request.recipient.name.trim(),
        customerAddress: request.recipient.address.trim(),
        customerPhone: request.recipient.phone,
      };
      const response = await requestJson(options.fetch, `${base}/merchant/api/service/new_order_v2.php`, {
        method: "POST",
        headers: headers(),
        body,
        courier: NAME,
      });
      if (!response.ok) throw failure(response, NAME, "book the parcel", { write: true });
      const tracking = str(deepFind(response.data, ["tracking_number", "trackingNumber", "tracking_no"]));
      if (codeFailed(response.data) || tracking === null) {
        const reason = errorMessage(response) ?? str(deepFind(response.data, ["message"])) ?? str(deepFind(response.data, ["error"]));
        throw new CourierError(
          "rejected",
          reason ? `Paperfly did not accept the parcel: ${reason.slice(0, 200)}` : "Paperfly did not confirm the parcel. Check your Paperfly panel before booking again.",
          { ambiguous: tracking === null && !codeFailed(response.data) },
        );
      }
      return {
        // Tracking and cancelling are keyed by our own reference.
        consignmentId: request.reference,
        trackingCode: tracking,
        statusRaw: "booked",
        statusLabel: "Booked, waiting for pickup",
        deliveryFee: null,
      };
    },

    async getStatus(ref: ParcelRef): Promise<ParcelStatus> {
      const response = await requestJson(options.fetch, `${base}/API-Order-Tracking`, {
        method: "POST",
        headers: headers(),
        body: { ReferenceNumber: ref.reference ?? ref.consignmentId },
        courier: NAME,
        // Tracking is a POST but only reads: a lost answer says nothing about a parcel.
        sideEffects: false,
        retry: true,
        sleep: options.sleep,
      });
      if (!response.ok) throw failure(response, NAME, "read the parcel status");
      // S4/E3: an answer that carries an error code is not a status. Without this it read as "Booked" and could show
      // a delivered parcel as waiting for pickup.
      if (codeFailed(response.data)) {
        throw new CourierError("unexpected", "Paperfly gave no status for this parcel. Look in your Paperfly panel.");
      }
      return paperflyStatus(response.data);
    },

    async cancel(ref: ParcelRef): Promise<CancelResult> {
      const response = await requestJson(options.fetch, `${base}/api/v1/cancel-order`, {
        method: "POST",
        headers: headers(),
        body: { order_id: ref.reference ?? ref.consignmentId },
        courier: NAME,
      });
      if (!response.ok || codeFailed(response.data)) {
        // Paperfly's documented cancel path answered 404 when it was tried, so this may fail for every parcel.
        return {
          ok: false,
          confirmed: false,
          message: "Paperfly did not cancel the parcel. Cancel it in your Paperfly panel.",
        };
      }
      return { ok: true, confirmed: true, message: "Paperfly cancelled the parcel." };
    },
  };
}
