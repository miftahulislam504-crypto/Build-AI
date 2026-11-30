import assert from "node:assert/strict";
import { test } from "node:test";
import { createCarrybeeAdapter } from "./carrybee.ts";
import { createPaperflyAdapter } from "./paperfly.ts";
import { createPathaoAdapter, pathaoWeight } from "./pathao.ts";
import { createRedxAdapter } from "./redx.ts";
import { createSteadfastAdapter } from "./steadfast.ts";
import { fakeFetch, type Route } from "./testing/fake_fetch.ts";
import { CourierError, type ParcelRequest, type PathaoTokens } from "./types.ts";

const sleep = () => Promise.resolve();

function parcel(overrides: Partial<ParcelRequest> = {}): ParcelRequest {
  return {
    reference: "BAI-12",
    orderNo: 12,
    recipient: { name: "Karim Rahman", phone: "01811223344", address: "House 5, Road 3, Banani, Dhaka" },
    codAmount: 2500,
    declaredValue: 2400,
    weightGrams: 500,
    itemCount: 2,
    itemDescription: "Cotton Panjabi (M) x2",
    note: null,
    store: { id: "149049", name: "Main store" },
    area: null,
    ...overrides,
  };
}

async function rejects(promise: Promise<unknown>, kind: string, pattern?: RegExp): Promise<CourierError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof CourierError, `expected a CourierError, got ${String(error)}`);
    assert.equal(error.kind, kind, error.message);
    if (pattern) assert.match(error.message, pattern);
    return error;
  }
  assert.fail("expected an error");
}

// ---------------------------------------------------------------------------
// Steadfast
// ---------------------------------------------------------------------------

function steadfast(routes: Route[]) {
  const { fetch, calls } = fakeFetch(routes);
  const adapter = createSteadfastAdapter({
    baseUrl: "https://portal.packzy.com/api/v1",
    fetch,
    sleep,
    credentials: { api_key: "KEY-123", secret_key: "SECRET-456" },
  });
  return { adapter, calls };
}

test("Steadfast: connect checks the balance with the two key headers", async () => {
  const { adapter, calls } = steadfast([{ match: "/get_balance", reply: { body: { status: 200, current_balance: 0 } } }]);
  const result = await adapter.connect();
  assert.equal(result.verified, true);
  assert.equal(calls[0].url, "https://portal.packzy.com/api/v1/get_balance");
  assert.equal(calls[0].headers["Api-Key"], "KEY-123");
  assert.equal(calls[0].headers["Secret-Key"], "SECRET-456");
});

test("Steadfast: a wrong key is an auth error that does not repeat the key", async () => {
  const { adapter } = steadfast([{ match: "/get_balance", reply: { status: 401, body: { message: "Unauthorized" } } }]);
  const error = await rejects(adapter.connect(), "auth");
  assert.ok(!error.message.includes("KEY-123"));
  assert.ok(!error.message.includes("SECRET-456"));
});

test("Steadfast: create_order sends the documented fields and reads the three ids", async () => {
  const { adapter, calls } = steadfast([{
    method: "POST",
    match: "/create_order",
    reply: { body: { status: 200, message: "Consignment has been created successfully.", consignment: { consignment_id: 1424107, invoice: "BAI-12", tracking_code: "15BAEB8A", status: "in_review" } } },
  }]);
  const result = await adapter.createParcel(parcel({ note: "Call before delivery" }));
  assert.deepEqual(calls[0].body, {
    invoice: "BAI-12",
    recipient_name: "Karim Rahman",
    recipient_phone: "01811223344",
    recipient_address: "House 5, Road 3, Banani, Dhaka",
    cod_amount: 2500,
    item_description: "Cotton Panjabi (M) x2",
    note: "Call before delivery",
  });
  assert.equal(result.consignmentId, "1424107");
  assert.equal(result.trackingCode, "15BAEB8A");
  assert.equal(result.statusRaw, "in_review");
});

test("Steadfast: an inner 400 inside HTTP 200 is a refusal with the reason", async () => {
  const { adapter } = steadfast([{ method: "POST", match: "/create_order", reply: { body: { status: 400, errors: { invoice: ["The invoice has already been taken."] } } } }]);
  await rejects(adapter.createParcel(parcel()), "validation", /already been taken/);
});

test("Steadfast: a bad phone is stopped before anything is sent", async () => {
  const { adapter, calls } = steadfast([]);
  await rejects(adapter.createParcel(parcel({ recipient: { name: "Karim", phone: "123", address: "Banani, Dhaka" } })), "validation", /11 digits/);
  assert.equal(calls.length, 0);
});

test("Steadfast: status by consignment id; cancel is not offered by the API", async () => {
  const { adapter, calls } = steadfast([{ match: "/status_by_cid/1424107", reply: { body: { status: 200, delivery_status: "delivered" } } }]);
  const status = await adapter.getStatus({ consignmentId: "1424107", trackingCode: null, reference: null });
  assert.equal(status.move, "delivered");
  assert.equal(calls[0].method, "GET");
  const cancel = await adapter.cancel({ consignmentId: "1424107", trackingCode: null, reference: null });
  assert.equal(cancel.ok, false);
  assert.match(cancel.message, /panel/);
});

test("Steadfast: a gateway error on a read is tried once more; a booking is never repeated", async () => {
  const read = steadfast([{ match: "/status_by_cid/", reply: [{ status: 502 }, { body: { status: 200, delivery_status: "pending" } }] }]);
  assert.equal((await read.adapter.getStatus({ consignmentId: "1", trackingCode: null, reference: null })).raw, "pending");
  assert.equal(read.calls.length, 2);

  const write = steadfast([{ method: "POST", match: "/create_order", reply: { status: 502 } }]);
  await rejects(write.adapter.createParcel(parcel()), "unavailable");
  assert.equal(write.calls.length, 1);
});

test("Steadfast: a timeout on a booking is marked as not knowing whether it went through", async () => {
  const { adapter } = steadfast([{ method: "POST", match: "/create_order", reply: { throws: true } }]);
  const error = await rejects(adapter.createParcel(parcel()), "unavailable");
  assert.equal(error.ambiguous, true);
});

// ---------------------------------------------------------------------------
// Pathao
// ---------------------------------------------------------------------------

const PATHAO_LOGIN = { client_id: "CID", client_secret: "CSECRET", username: "owner@shop.example", password: "PASS-WORD" };

function pathao(routes: Route[], tokens: PathaoTokens | null = null, now = new Date("2026-11-23T10:00:00Z")) {
  const { fetch, calls } = fakeFetch(routes);
  const saved: PathaoTokens[] = [];
  const adapter = createPathaoAdapter({
    baseUrl: "https://courier-api-sandbox.pathao.com",
    fetch,
    sleep,
    now: () => now,
    credentials: PATHAO_LOGIN,
    tokens,
    onTokens: (t) => void saved.push(t),
  });
  return { adapter, calls, saved };
}

const tokenReply = (access: string) => ({ body: { token_type: "Bearer", expires_in: 432000, access_token: access, refresh_token: `refresh-${access}` } });
const STORES = { body: { data: { data: [{ store_id: 149049, store_name: "Main store", store_address: "Dhaka", is_active: 1 }, { store_id: 5, store_name: "Old", is_active: 0 }] } } };

test("Pathao: connect logs in with the password grant, lists active stores, keeps the tokens", async () => {
  const { adapter, calls, saved } = pathao([
    { method: "POST", match: "/aladdin/api/v1/issue-token", reply: tokenReply("A1") },
    { method: "GET", match: "/aladdin/api/v1/stores", reply: STORES },
  ]);
  const result = await adapter.connect();
  assert.deepEqual(result.stores.map((s) => s.id), ["149049"]);
  assert.deepEqual(calls[0].body, { ...PATHAO_LOGIN, grant_type: "password" });
  assert.equal(calls[1].headers["Authorization"], "Bearer A1");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].accessToken, "A1");
  assert.equal(saved[0].expiresAt, "2026-11-28T10:00:00.000Z");
});

test("Pathao: a wrong login is an auth error", async () => {
  const { adapter } = pathao([{ method: "POST", match: "/issue-token", reply: { status: 401, body: { message: "invalid" } } }]);
  const error = await rejects(adapter.connect(), "auth");
  assert.ok(!error.message.includes("PASS-WORD"));
});

test("Pathao: a saved token is reused without logging in again", async () => {
  const tokens: PathaoTokens = { accessToken: "OLD", refreshToken: "R", expiresAt: "2026-11-25T00:00:00.000Z" };
  const { adapter, calls } = pathao([{ match: "/orders/DL1/info", reply: { body: { data: { order_status_slug: "Pending" } } } }], tokens);
  await adapter.getStatus({ consignmentId: "DL1", trackingCode: null, reference: null });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["Authorization"], "Bearer OLD");
});

test("Pathao: a token about to expire is refreshed; a refused refresh falls back to the password", async () => {
  const tokens: PathaoTokens = { accessToken: "OLD", refreshToken: "R", expiresAt: "2026-11-23T10:02:00.000Z" };
  const ok = pathao([
    { method: "POST", match: "/issue-token", reply: tokenReply("NEW") },
    { match: "/orders/DL1/info", reply: { body: { data: { order_status: "Picked" } } } },
  ], tokens);
  await ok.adapter.getStatus({ consignmentId: "DL1", trackingCode: null, reference: null });
  assert.equal((ok.calls[0].body as Record<string, string>).grant_type, "refresh_token");
  assert.equal((ok.calls[0].body as Record<string, string>).refresh_token, "R");
  assert.equal(ok.calls[1].headers["Authorization"], "Bearer NEW");

  const fallback = pathao([
    { method: "POST", match: "/issue-token", reply: (call) => ((call.body as Record<string, string>).grant_type === "refresh_token" ? { status: 401 } : tokenReply("PW")) },
    { match: "/orders/DL1/info", reply: { body: { data: { order_status: "Picked" } } } },
  ], tokens);
  await fallback.adapter.getStatus({ consignmentId: "DL1", trackingCode: null, reference: null });
  assert.deepEqual(fallback.calls.map((c) => (c.body as Record<string, string> | undefined)?.grant_type), ["refresh_token", "password", undefined]);
});

test("Pathao: a 401 on a call logs in again and repeats the call once", async () => {
  const tokens: PathaoTokens = { accessToken: "REVOKED", refreshToken: "R", expiresAt: "2026-11-28T00:00:00.000Z" };
  let answered = 0;
  const { adapter, calls } = pathao([
    { method: "POST", match: "/issue-token", reply: tokenReply("FRESH") },
    { match: "/orders/DL1/info", reply: () => (answered++ === 0 ? { status: 401 } : { body: { data: { order_status: "Delivered" } } }) },
  ], tokens);
  const status = await adapter.getStatus({ consignmentId: "DL1", trackingCode: null, reference: null });
  assert.equal(status.move, "delivered");
  assert.equal(calls.filter((c) => c.url.includes("/info")).length, 2);
});

test("Pathao: weight is kilograms as text, between 0.5 and 10", () => {
  assert.equal(pathaoWeight(100), "0.5");
  assert.equal(pathaoWeight(500), "0.5");
  assert.equal(pathaoWeight(1250), "1.3");
  assert.equal(pathaoWeight(2000), "2");
  assert.equal(pathaoWeight(50000), "10");
});

test("Pathao: create order sends the documented body; city and zone only when chosen", async () => {
  const tokens: PathaoTokens = { accessToken: "T", refreshToken: "R", expiresAt: "2026-11-28T00:00:00.000Z" };
  const reply = { body: { type: "success", code: 200, data: { consignment_id: "DL121224VS8TTJ", order_status: "Pending", delivery_fee: 83.46 } } };
  const plain = pathao([{ method: "POST", match: "/aladdin/api/v1/orders", reply }], tokens);
  const result = await plain.adapter.createParcel(parcel({ note: "Ring the bell" }));
  assert.deepEqual(plain.calls[0].body, {
    store_id: 149049,
    merchant_order_id: "BAI-12",
    recipient_name: "Karim Rahman",
    recipient_phone: "01811223344",
    recipient_address: "House 5, Road 3, Banani, Dhaka",
    delivery_type: 48,
    item_type: 2,
    item_quantity: 2,
    item_weight: "0.5",
    amount_to_collect: 2500,
    item_description: "Cotton Panjabi (M) x2",
    special_instruction: "Ring the bell",
  });
  assert.equal(result.consignmentId, "DL121224VS8TTJ");
  assert.equal(result.deliveryFee, 83.46);

  const placed = pathao([{ method: "POST", match: "/aladdin/api/v1/orders", reply }], tokens);
  await placed.adapter.createParcel(parcel({ area: { cityId: 1, zoneId: 298, areaId: 1234 } }));
  const body = placed.calls[0].body as Record<string, unknown>;
  assert.equal(body["recipient_city"], 1);
  assert.equal(body["recipient_zone"], 298);
  assert.equal(body["recipient_area"], 1234);
});

test("Pathao: a store must be chosen; a 422 shows the courier's reason", async () => {
  const tokens: PathaoTokens = { accessToken: "T", refreshToken: "R", expiresAt: "2026-11-28T00:00:00.000Z" };
  const noStore = pathao([], tokens);
  await rejects(noStore.adapter.createParcel(parcel({ store: { id: null, name: null } })), "validation", /store/i);
  assert.equal(noStore.calls.length, 0);

  const refused = pathao([{ method: "POST", match: "/aladdin/api/v1/orders", reply: { status: 422, body: { message: "The given data was invalid.", errors: { recipient_phone: ["The recipient phone is invalid."] } } } }], tokens);
  await rejects(refused.adapter.createParcel(parcel()), "validation", /recipient phone is invalid/);
});

test("Pathao: cities, zones and areas; areas without home delivery are left out", async () => {
  const tokens: PathaoTokens = { accessToken: "T", refreshToken: "R", expiresAt: "2026-11-28T00:00:00.000Z" };
  const { adapter, calls } = pathao([
    { match: "/city-list", reply: { body: { data: { data: [{ city_id: 1, city_name: "Dhaka" }, { city_id: 5, city_name: "Cumilla" }] } } } },
    { match: "/cities/1/zone-list", reply: { body: { data: { data: [{ zone_id: 298, zone_name: "Banani" }] } } } },
    { match: "/zones/298/area-list", reply: { body: { data: { data: [{ area_id: 10, area_name: "Road 02", home_delivery_available: true }, { area_id: 11, area_name: "Road 03", home_delivery_available: false }] } } } },
  ], tokens);
  assert.deepEqual((await adapter.listAreas!({ level: "city", search: "dha" })).map((a) => a.name), ["Dhaka"]);
  assert.deepEqual((await adapter.listAreas!({ level: "zone", parentId: 1 })).map((a) => a.id), [298]);
  assert.deepEqual((await adapter.listAreas!({ level: "area", parentId: 298 })).map((a) => a.id), [10]);
  await rejects(adapter.listAreas!({ level: "zone" }), "validation");
  assert.equal(calls.length, 3);
});

test("Pathao: cancel is not offered by the API", async () => {
  const { adapter } = pathao([]);
  const result = await adapter.cancel({ consignmentId: "DL1", trackingCode: null, reference: null });
  assert.equal(result.ok, false);
});

// ---------------------------------------------------------------------------
// RedX
// ---------------------------------------------------------------------------

function redx(routes: Route[], token = "Bearer TOKEN-XYZ") {
  const { fetch, calls } = fakeFetch(routes);
  const adapter = createRedxAdapter({ baseUrl: "https://sandbox.redx.com.bd/v1.0.0-beta", fetch, sleep, credentials: { access_token: token } });
  return { adapter, calls };
}

test("RedX: the token goes in API-ACCESS-TOKEN with Bearer once, whether or not it was pasted with it", async () => {
  for (const token of ["TOKEN-XYZ", "Bearer TOKEN-XYZ", "bearer  TOKEN-XYZ"]) {
    const { adapter, calls } = redx([{ match: "/pickup/stores", reply: { body: { pickup_stores: [{ id: 7, name: "Main", address: "Dhaka" }] } } }], token);
    const result = await adapter.connect();
    assert.equal(calls[0].headers["API-ACCESS-TOKEN"], "Bearer TOKEN-XYZ");
    assert.deepEqual(result.stores, [{ id: "7", name: "Main", address: "Dhaka" }]);
  }
});

test("RedX: a refused token is an auth error; no stores gives a hint", async () => {
  const bad = redx([{ match: "/pickup/stores", reply: { status: 401, body: { message: "Unauthorized", status_code: 401 } } }]);
  await rejects(bad.adapter.connect(), "auth");
  const empty = redx([{ match: "/pickup/stores", reply: { body: { pickup_stores: [] } } }]);
  assert.match((await empty.adapter.connect()).message ?? "", /no pickup store/);
});

test("RedX: areas are filtered by name or post code", async () => {
  const { adapter } = redx([{ match: "/areas", reply: { body: { areas: [{ id: 1, name: "Banani", post_code: 1213, division_name: "Dhaka" }, { id: 2, name: "Gulshan", post_code: 1212, division_name: "Dhaka" }] } } }]);
  assert.deepEqual((await adapter.listAreas!({ level: "area", search: "ban" })).map((a) => a.id), [1]);
  assert.deepEqual((await adapter.listAreas!({ level: "area", search: "1212" })).map((a) => a.id), [2]);
  assert.equal((await adapter.listAreas!({ level: "area" })).length, 2);
});

test("RedX: a parcel needs the area and a store; types follow RedX's curl sample", async () => {
  const { adapter, calls } = redx([{ method: "POST", match: "/parcel", reply: { body: { tracking_id: "21A427TU4N3Q" } } }]);
  await rejects(adapter.createParcel(parcel({ store: { id: "7", name: "Main" }, area: null })), "validation", /area/);
  await rejects(adapter.createParcel(parcel({ store: { id: null, name: null }, area: { areaId: 1, areaName: "Banani" } })), "validation", /pickup store/);
  assert.equal(calls.length, 0);

  const result = await adapter.createParcel(parcel({ store: { id: "7", name: "Main" }, area: { areaId: 1, areaName: "Banani" }, note: "Fragile" }));
  assert.deepEqual(calls[0].body, {
    customer_name: "Karim Rahman",
    customer_phone: "01811223344",
    delivery_area: "Banani",
    delivery_area_id: 1,
    customer_address: "House 5, Road 3, Banani, Dhaka",
    merchant_invoice_id: "BAI-12",
    cash_collection_amount: "2500",
    parcel_weight: 500,
    value: 2400,
    pickup_store_id: 7,
    instruction: "Fragile",
  });
  assert.equal(result.consignmentId, "21A427TU4N3Q");
  assert.equal(result.trackingCode, "21A427TU4N3Q");
});

test("RedX: status from the parcel info", async () => {
  const { adapter, calls } = redx([{ match: "/parcel/info/21A427TU4N3Q", reply: { body: { parcel: { tracking_id: "21A427TU4N3Q", status: "delivery-in-progress" } } } }]);
  const status = await adapter.getStatus({ consignmentId: "21A427TU4N3Q", trackingCode: null, reference: null });
  assert.equal(status.move, "in_transit");
  assert.equal(calls[0].method, "GET");
});

test("RedX: a cancellation is accepted now and applied later, so it is not a confirmation", async () => {
  const accepted = redx([{ method: "PATCH", match: "/parcels", reply: { body: { success: true, message: "Request Accepted" } } }]);
  const result = await accepted.adapter.cancel({ consignmentId: "21A427TU4N3Q", trackingCode: null, reference: null });
  assert.equal(result.ok, true);
  assert.equal(result.confirmed, false);
  assert.deepEqual(accepted.calls[0].body, {
    entity_type: "parcel-tracking-id",
    entity_id: "21A427TU4N3Q",
    update_details: { property_name: "status", new_value: "cancelled", reason: "Cancelled by the merchant" },
  });

  const rejected = redx([{ method: "PATCH", match: "/parcels", reply: { body: { success: false, message: "Parcel already picked" } } }]);
  const no = await rejected.adapter.cancel({ consignmentId: "1", trackingCode: null, reference: null });
  assert.equal(no.ok, false);
  assert.match(no.message, /already picked/);
});

// ---------------------------------------------------------------------------
// Paperfly
// ---------------------------------------------------------------------------

function paperfly(routes: Route[]) {
  const { fetch, calls } = fakeFetch(routes);
  const adapter = createPaperflyAdapter({
    baseUrl: "https://api.paperfly.com.bd",
    fetch,
    sleep,
    credentials: { username: "shopuser", password: "pässword", api_key: "PFKEY" },
  });
  return { adapter, calls };
}

test("Paperfly: Basic login plus the paperflykey header on every call", async () => {
  const { adapter, calls } = paperfly([{ method: "POST", match: "/API-Order-Tracking", reply: { body: { trackingStatus: [] } } }]);
  await adapter.getStatus({ consignmentId: "BAI-12", trackingCode: null, reference: null });
  const expected = Buffer.from("shopuser:pässword", "utf8").toString("base64");
  assert.equal(calls[0].headers["Authorization"], `Basic ${expected}`);
  assert.equal(calls[0].headers["paperflykey"], "PFKEY");
  assert.deepEqual(calls[0].body, { ReferenceNumber: "BAI-12" });
});

test("Paperfly: a login cannot be tested, so connect says so; a refusal is still caught", async () => {
  const ok = paperfly([{ method: "POST", match: "/API-Order-Tracking", reply: { body: {} } }]);
  const result = await ok.adapter.connect();
  assert.equal(result.verified, false);
  assert.match(result.message ?? "", /first parcel/);
  const bad = paperfly([{ method: "POST", match: "/API-Order-Tracking", reply: { status: 401 } }]);
  await rejects(bad.adapter.connect(), "auth");
});

test("Paperfly: create order sends text numbers; the parcel is known by our reference", async () => {
  const { adapter, calls } = paperfly([{
    method: "POST",
    match: "/merchant/api/service/new_order_v2.php",
    reply: { body: { response_code: 200, success: { message: "Order Created", tracking_number: "Z-051125-63821-A3-A1", tracking_barcode: "751820115459" } } },
  }]);
  const result = await adapter.createParcel(parcel({ store: { id: null, name: "Ovi Store" }, weightGrams: 300 }));
  assert.deepEqual(calls[0].body, {
    merchantOrderReference: "BAI-12",
    storeName: "Ovi Store",
    productBrief: "Cotton Panjabi (M) x2",
    packagePrice: "2500",
    max_weight: "0.3",
    customerName: "Karim Rahman",
    customerAddress: "House 5, Road 3, Banani, Dhaka",
    customerPhone: "01811223344",
  });
  assert.equal(result.consignmentId, "BAI-12");
  assert.equal(result.trackingCode, "Z-051125-63821-A3-A1");
});

test("Paperfly: no store name, a failed code, or no tracking number is not a booking", async () => {
  const noStore = paperfly([]);
  await rejects(noStore.adapter.createParcel(parcel({ store: { id: null, name: null } })), "validation", /store name/);

  const failed = paperfly([{ method: "POST", match: "/new_order_v2.php", reply: { body: { response_code: 400, error: { message: "Invalid district" } } } }]);
  const error = await rejects(failed.adapter.createParcel(parcel({ store: { id: null, name: "Ovi" } })), "rejected", /Invalid district/);
  assert.equal(error.ambiguous, false);

  const silent = paperfly([{ method: "POST", match: "/new_order_v2.php", reply: { body: { ok: true } } }]);
  const unknown = await rejects(silent.adapter.createParcel(parcel({ store: { id: null, name: "Ovi" } })), "rejected");
  assert.equal(unknown.ambiguous, true);
});

test("Paperfly: tracking reads the milestone row; cancel failing leaves it to the owner", async () => {
  const { adapter } = paperfly([
    { match: "/API-Order-Tracking", reply: { body: { trackingStatus: [{ Pick: "Y", PickTime: "2026-11-20 10:00:00", DeliveredTime: "2026-11-22 12:00:00" }] } } },
    { match: "/api/v1/cancel-order", reply: { status: 404 } },
  ]);
  assert.equal((await adapter.getStatus({ consignmentId: "BAI-12", trackingCode: null, reference: null })).move, "delivered");
  const cancel = await adapter.cancel({ consignmentId: "BAI-12", trackingCode: null, reference: null });
  assert.equal(cancel.ok, false);
  assert.match(cancel.message, /Paperfly panel/);
});

// ---------------------------------------------------------------------------
// CarryBee
// ---------------------------------------------------------------------------

function carrybee(routes: Route[]) {
  const { fetch, calls } = fakeFetch(routes);
  const adapter = createCarrybeeAdapter({
    baseUrl: "https://sandbox.carrybee.com",
    fetch,
    sleep,
    credentials: { client_id: "CID", client_secret: "CSEC", client_context: "CCTX" },
  });
  return { adapter, calls };
}

test("CarryBee: three headers on every call; the store list is found wherever it sits", async () => {
  const shapes = [
    { data: { stores: [{ id: "str_1", name: "Main" }] } },
    { data: { data: [{ store_id: "str_1", store_name: "Main" }] } },
    { data: [{ id: "str_1", name: "Main" }] },
  ];
  for (const body of shapes) {
    const { adapter, calls } = carrybee([{ match: "/api/v2/stores", reply: { body } }]);
    const result = await adapter.connect();
    assert.deepEqual(result.stores.map((s) => [s.id, s.name]), [["str_1", "Main"]]);
    assert.equal(calls[0].headers["Client-ID"], "CID");
    assert.equal(calls[0].headers["Client-Secret"], "CSEC");
    assert.equal(calls[0].headers["Client-Context"], "CCTX");
  }
  const bad = carrybee([{ match: "/api/v2/stores", reply: { status: 401 } }]);
  await rejects(bad.adapter.connect(), "auth");
});

test("CarryBee: create order uses grams and whole taka and reads the consignment id", async () => {
  const { adapter, calls } = carrybee([{ method: "POST", match: "/api/v2/orders", reply: { status: 201, body: { error: false, message: "Order created successfully", data: { order: { consignment_id: "FX1212124433", collectable_amount: "2500", delivery_fee: "83.46" } } } } }]);
  const result = await adapter.createParcel(parcel({ store: { id: "str_1", name: "Main" } }));
  assert.deepEqual(calls[0].body, {
    store_id: "str_1",
    merchant_order_id: "BAI-12",
    delivery_type: 1,
    product_type: 1,
    recipient_name: "Karim Rahman",
    recipient_phone: "01811223344",
    recipient_address: "House 5, Road 3, Banani, Dhaka",
    item_weight: 500,
    collectable_amount: 2500,
    item_quantity: 2,
    product_description: "Cotton Panjabi (M) x2",
    is_closed_box: false,
  });
  assert.equal(result.consignmentId, "FX1212124433");
});

test("CarryBee: over Tk 100,000 and a short address are stopped before sending; 422 shows its reason", async () => {
  const { adapter, calls } = carrybee([{ method: "POST", match: "/api/v2/orders", reply: { status: 422, body: { success: false, message: "Validation failed", errors: { item_weight: ["The item weight must be between 1 and 25000 grams."] } } } }]);
  await rejects(adapter.createParcel(parcel({ store: { id: "s", name: "M" }, codAmount: 100001 })), "validation", /100000/);
  await rejects(adapter.createParcel(parcel({ store: { id: "s", name: "M" }, recipient: { name: "Karim", phone: "01811223344", address: "Banani" } })), "validation", /address/);
  assert.equal(calls.length, 0);
  await rejects(adapter.createParcel(parcel({ store: { id: "s", name: "M" } })), "validation", /between 1 and 25000/);
  await rejects(carrybee([]).adapter.createParcel(parcel({ store: { id: null, name: null } })), "validation", /store/i);
});

test("CarryBee: status from transfer_status; cancel is confirmed", async () => {
  const { adapter, calls } = carrybee([
    { match: "/api/v2/orders/FX1/details", reply: { body: { error: false, data: { transfer_status: "assigned_for_delivery" } } } },
    { method: "POST", match: "/api/v2/orders/FX1/cancel", reply: { status: 202, body: { error: false, message: "Cancellation confirmed", data: null } } },
  ]);
  assert.equal((await adapter.getStatus({ consignmentId: "FX1", trackingCode: null, reference: null })).label, "Out for delivery");
  const cancel = await adapter.cancel({ consignmentId: "FX1", trackingCode: null, reference: null });
  assert.equal(cancel.ok, true);
  assert.equal(cancel.confirmed, true);
  assert.ok(typeof (calls[1].body as Record<string, string>).cancellation_reason === "string");
});
