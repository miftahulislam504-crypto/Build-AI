import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCourierConfig } from "./config.ts";
import {
  bookParcel,
  cancelParcel,
  connectCourier,
  disconnectCourier,
  type CourierServiceDeps,
  type ParcelEvent,
  referenceFor,
  runCourierSweep,
  syncParcel,
  updateCourierSettings,
} from "./service.ts";
import { MemoryCourierDb } from "./testing/memory_db.ts";
import { fakeFetch, type Route } from "./testing/fake_fetch.ts";
import { CourierError, type CourierProvider } from "./types.ts";

const SHOP = "shop-1";
const NOW = new Date("2026-11-23T10:00:00Z");

function setup(routes: Route[] = [], options: { now?: () => Date } = {}) {
  const db = new MemoryCourierDb();
  const { fetch, calls } = fakeFetch(routes);
  const events: ParcelEvent[] = [];
  const clock = options.now ?? (() => NOW);
  db.now = clock;
  const deps: CourierServiceDeps = {
    db,
    config: loadCourierConfig(() => undefined),
    fetch,
    // A reversible stand-in for AES-GCM: enough to prove the login only ever sits in the store as ciphertext.
    encrypt: async (plain) => `enc:${Buffer.from(plain).toString("base64")}`,
    decrypt: async (stored) => Buffer.from(stored.replace(/^enc:/, ""), "base64").toString(),
    now: clock,
    sleep: () => Promise.resolve(),
    notify: async (event) => void events.push(event),
  };
  return { db, deps, calls, events };
}

const STEADFAST_LOGIN = { api_key: "KEY-123", secret_key: "SECRET-456" };
const STEADFAST_ROUTES: Route[] = [
  { match: "/get_balance", reply: { body: { status: 200, current_balance: 0 } } },
  { method: "POST", match: "/create_order", reply: { body: { status: 200, consignment: { consignment_id: 1424107, tracking_code: "15BAEB8A", status: "in_review" } } } },
  { match: "/status_by_cid/", reply: { body: { status: 200, delivery_status: "pending" } } },
];

async function connectSteadfast(env: ReturnType<typeof setup>) {
  return await connectCourier(env.deps, { shopId: SHOP, provider: "steadfast", sandbox: false, fields: STEADFAST_LOGIN });
}

async function rejects(promise: Promise<unknown>, pattern: RegExp): Promise<CourierError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof CourierError, `expected a CourierError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return error;
  }
  assert.fail("expected an error");
}

test("referenceFor: the first parcel is BAI-n, later ones get a suffix so the courier never sees a repeat", () => {
  assert.equal(referenceFor(12, 0), "BAI-12");
  assert.equal(referenceFor(12, 1), "BAI-12-2");
  assert.equal(referenceFor(12, 2), "BAI-12-3");
});

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

test("connect: the login is stored only as ciphertext, and the account row holds no secret", async () => {
  const env = setup(STEADFAST_ROUTES);
  const result = await connectSteadfast(env);
  assert.equal(result.account.provider, "steadfast");
  assert.equal(result.account.verified, true);
  assert.equal(result.needsStore, false);
  const stored = env.db.secrets.get(result.account.id)!;
  assert.ok(stored.startsWith("enc:"));
  assert.ok(!stored.includes("KEY-123"));
  assert.ok(!JSON.stringify(result.account).includes("KEY-123"));
  assert.ok(!JSON.stringify(result.account).includes("SECRET-456"));
});

test("connect: missing or odd fields are refused before any call; a refused login saves nothing", async () => {
  const env = setup([{ match: "/get_balance", reply: { status: 401 } }]);
  await rejects(connectCourier(env.deps, { shopId: SHOP, provider: "steadfast", sandbox: false, fields: { api_key: "x" } }), /secret key/);
  await rejects(connectCourier(env.deps, { shopId: SHOP, provider: "steadfast", sandbox: false, fields: { api_key: "a\nb", secret_key: "s" } }), /does not look right/);
  assert.equal(env.calls.length, 0);
  await rejects(connectCourier(env.deps, { shopId: SHOP, provider: "steadfast", sandbox: false, fields: STEADFAST_LOGIN }), /did not accept/);
  assert.equal(env.db.accounts.length, 0);
  assert.equal(env.db.secrets.size, 0);
});

test("connect: a courier without a test server refuses sandbox", async () => {
  const env = setup(STEADFAST_ROUTES);
  await rejects(connectCourier(env.deps, { shopId: SHOP, provider: "steadfast", sandbox: true, fields: STEADFAST_LOGIN }), /no test server/);
});

test("connect: one store is picked by itself, several wait for the owner, and the choice survives a reconnect", async () => {
  const one = setup([{ match: "/pickup/stores", reply: { body: { pickup_stores: [{ id: 7, name: "Main" }] } } }]);
  const a = await connectCourier(one.deps, { shopId: SHOP, provider: "redx", sandbox: false, fields: { access_token: "T" } });
  assert.equal(a.account.storeId, "7");
  assert.equal(a.account.storeName, "Main");
  assert.equal(a.needsStore, false);

  const many = setup([{ match: "/pickup/stores", reply: { body: { pickup_stores: [{ id: 7, name: "Main" }, { id: 8, name: "Branch" }] } } }]);
  const b = await connectCourier(many.deps, { shopId: SHOP, provider: "redx", sandbox: false, fields: { access_token: "T" } });
  assert.equal(b.account.storeId, null);
  assert.equal(b.needsStore, true);
  const chosen = await updateCourierSettings(many.deps, { shopId: SHOP, provider: "redx", storeId: "8" });
  assert.equal(chosen.storeName, "Branch");
  const again = await connectCourier(many.deps, { shopId: SHOP, provider: "redx", sandbox: false, fields: { access_token: "T2" } });
  assert.equal(again.account.storeId, "8");
  await rejects(updateCourierSettings(many.deps, { shopId: SHOP, provider: "redx", storeId: "999" }), /not in your courier account/);
});

test("connect: Paperfly keeps its store name open, its login secret, and says it is not verified", async () => {
  const env = setup([{ method: "POST", match: "/API-Order-Tracking", reply: { body: {} } }]);
  const result = await connectCourier(env.deps, {
    shopId: SHOP,
    provider: "paperfly",
    sandbox: false,
    fields: { username: "u", password: "p", api_key: "k", store_name: "Ovi Store" },
  });
  assert.equal(result.account.verified, false);
  assert.equal(result.account.storeName, "Ovi Store");
  assert.ok(!env.db.secrets.get(result.account.id)!.includes("Ovi"));
  const renamed = await updateCourierSettings(env.deps, { shopId: SHOP, provider: "paperfly", storeName: "New Name" });
  assert.equal(renamed.storeName, "New Name");
});

test("connect: Pathao's tokens are kept (encrypted) so the next call does not log in again", async () => {
  const env = setup([
    { method: "POST", match: "/issue-token", reply: { body: { access_token: "A1", refresh_token: "R1", expires_in: 432000 } } },
    { match: "/aladdin/api/v1/stores", reply: { body: { data: { data: [{ store_id: 149049, store_name: "Main", is_active: 1 }] } } } },
  ]);
  const result = await connectCourier(env.deps, {
    shopId: SHOP,
    provider: "pathao",
    sandbox: true,
    fields: { client_id: "c", client_secret: "s", username: "u@x.com", password: "p" },
  });
  assert.equal(result.account.sandbox, true);
  const blob = JSON.parse(Buffer.from(env.db.secrets.get(result.account.id)!.replace("enc:", ""), "base64").toString());
  assert.equal(blob.pathao.accessToken, "A1");
  assert.equal(blob.fields.password, "p");
  assert.ok(env.calls[0].url.startsWith("https://courier-api-sandbox.pathao.com"));
});

test("disconnect removes the account and its login", async () => {
  const env = setup(STEADFAST_ROUTES);
  const { account } = await connectSteadfast(env);
  assert.equal(await disconnectCourier(env.deps, { shopId: SHOP, provider: "steadfast" }), true);
  assert.equal(env.db.accounts.length, 0);
  assert.equal(env.db.secrets.has(account.id), false);
  assert.equal(await disconnectCourier(env.deps, { shopId: SHOP, provider: "steadfast" }), false);
});

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

test("book: a confirmed order is booked, moves to booked, COD defaults to the total", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  const { order, parcel } = await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  assert.equal(parcel.trackingCode, "15BAEB8A");
  assert.equal(order.status, "booked");
  assert.equal(order.consignmentId, "1424107");
  assert.equal(order.courierProvider, "steadfast");
  assert.equal(order.courierCod, 2500);
  assert.equal(order.courierWeightGrams, 500);
  assert.equal(order.attempts, 1);
  const sent = env.calls.find((c) => c.url.endsWith("/create_order"))!.body as Record<string, unknown>;
  assert.equal(sent["invoice"], "BAI-12");
  assert.equal(sent["recipient_phone"], "01811223344");
  assert.equal(sent["cod_amount"], 2500);
  assert.equal(sent["item_description"], "Cotton Panjabi (M) x2");
  assert.ok(env.db.events.some((e) => e.kind === "courier"));
  assert.ok(env.db.events.some((e) => e.kind === "status" && e.to === "booked"));
});

test("book: the owner can set the cash to collect (0 = already paid), the weight and a note", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast", codAmount: 0, weightGrams: 1200, note: "Handle with care" });
  const sent = env.calls.find((c) => c.url.endsWith("/create_order"))!.body as Record<string, unknown>;
  assert.equal(sent["cod_amount"], 0);
  assert.equal(sent["note"], "Handle with care");
  assert.equal(env.db.order("o1").courierWeightGrams, 1200);
  assert.equal(env.db.order("o1").courierCod, 0);
});

test("book: the second tap cannot book twice, whatever state the first one is in", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /Only a confirmed order/);
  assert.equal(env.calls.filter((c) => c.url.endsWith("/create_order")).length, 1);
});

test("book: two bookings started at once make one parcel", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  const results = await Promise.allSettled([
    bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }),
    bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(env.calls.filter((c) => c.url.endsWith("/create_order")).length, 1);
});

test("book: only a confirmed order of this shop; a test chat order is refused", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "pending", shopId: SHOP, status: "pending" });
  env.db.addOrder({ id: "other", shopId: "shop-2" });
  env.db.addOrder({ id: "test", shopId: SHOP, source: "playground" });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "pending", provider: "steadfast" }), /Only a confirmed order/);
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "other", provider: "steadfast" }), /not found/i);
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "test", provider: "steadfast" }), /test chat/);
  assert.equal(env.calls.filter((c) => c.url.endsWith("/create_order")).length, 0);
});

test("book: a courier that is not connected, or whose login stopped working, is explained", async () => {
  const env = setup(STEADFAST_ROUTES);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /Connect Steadfast first/);
  const { account } = await connectSteadfast(env);
  await env.db.updateAccount(account.id, { status: "needs_reconnect" });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /connected again/);
  assert.equal(env.db.order("o1").status, "confirmed");
});

test("book: a bad phone or address is stopped before the courier and the order is free again", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP, customerPhone: "12345" });
  env.db.addOrder({ id: "o2", shopId: SHOP, customerAddress: "  " });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /phone is missing or not/);
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o2", provider: "steadfast" }), /no delivery address/);
  assert.equal(env.calls.filter((c) => c.url.endsWith("/create_order")).length, 0);
  assert.equal(env.db.order("o1").courierStatus, null);
  assert.equal(env.db.order("o2").courierProvider, null);
});

test("book: a clear no from the courier frees the order so it can be fixed and tried again", async () => {
  const env = setup([
    STEADFAST_ROUTES[0],
    { method: "POST", match: "/create_order", reply: { body: { status: 400, errors: { recipient_address: ["The address is too vague."] } } } },
  ]);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /too vague/);
  assert.equal(env.db.order("o1").courierStatus, null);
  assert.equal(env.db.order("o1").status, "confirmed");
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /too vague/);
});

test("book: no answer from the courier keeps the order locked and says to look in the courier panel", async () => {
  const env = setup([STEADFAST_ROUTES[0], { method: "POST", match: "/create_order", reply: { throws: true } }]);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  const error = await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /Could not reach Steadfast/);
  assert.equal(error.ambiguous, true);
  assert.equal(env.db.order("o1").courierStatus, "booking");
  // Right away a second try is told one is running: no second parcel at the courier.
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /already running/);
  assert.equal(env.calls.filter((c) => c.url.endsWith("/create_order")).length, 1);
});

test("book: a lock left by a crashed booking can be taken over after 5 minutes", async () => {
  let current = NOW;
  const env = setup([STEADFAST_ROUTES[0], { method: "POST", match: "/create_order", reply: [{ throws: true }, STEADFAST_ROUTES[1].reply as never] }], { now: () => current });
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /Could not reach/);
  current = new Date(NOW.getTime() + 6 * 60_000);
  const { order } = await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  assert.equal(order.status, "booked");
});

test("book: a parcel that the courier made but we could not save gives the owner the tracking code", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  env.db.failNextAttach = true;
  const error = await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /15BAEB8A/);
  assert.match(error.message, /do not book it again/);
  assert.equal(error.ambiguous, true);
  assert.equal(env.db.order("o1").courierStatus, "booking");
});

test("book: a login the courier refuses marks the account for reconnecting", async () => {
  const env = setup([STEADFAST_ROUTES[0], { method: "POST", match: "/create_order", reply: { status: 401 } }]);
  const { account } = await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" }), /did not accept the saved login/);
  const after = await env.db.getAccount(SHOP, "steadfast");
  assert.equal(after?.status, "needs_reconnect");
  assert.equal(after?.id, account.id);
  assert.equal(env.db.order("o1").courierStatus, null);
});

test("book: RedX needs the area and the store; with both it is sent", async () => {
  const env = setup([
    { match: "/pickup/stores", reply: { body: { pickup_stores: [{ id: 7, name: "Main" }] } } },
    { method: "POST", match: "/parcel", reply: { body: { tracking_id: "21A427TU4N3Q" } } },
  ]);
  await connectCourier(env.deps, { shopId: SHOP, provider: "redx", sandbox: true, fields: { access_token: "T" } });
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await rejects(bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "redx" }), /delivery area/);
  assert.equal(env.db.order("o1").courierStatus, null);
  const { order } = await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "redx", area: { areaId: 1, areaName: "Banani" } });
  assert.equal(order.trackingCode, "21A427TU4N3Q");
  assert.ok(env.calls.find((c) => c.method === "POST" && c.url.endsWith("/parcel"))!.url.startsWith("https://sandbox.redx.com.bd"));
});

// ---------------------------------------------------------------------------
// Cancelling
// ---------------------------------------------------------------------------

const CARRYBEE_LOGIN = { client_id: "c", client_secret: "s", client_context: "x" };
const CARRYBEE_ROUTES: Route[] = [
  { match: "/api/v2/stores", reply: { body: { data: { stores: [{ id: "str_1", name: "Main" }] } } } },
  { method: "POST", match: "/api/v2/orders/", reply: { status: 202, body: { error: false, message: "Cancellation confirmed" } } },
  { method: "POST", match: "/api/v2/orders", reply: { status: 201, body: { error: false, data: { order: { consignment_id: "FX1" } } } } },
  { match: "/details", reply: { body: { data: { transfer_status: "created" } } } },
];

test("cancel: a confirmed cancellation frees the order, which can be booked again with a new reference", async () => {
  const env = setup(CARRYBEE_ROUTES);
  await connectCourier(env.deps, { shopId: SHOP, provider: "carrybee", sandbox: true, fields: CARRYBEE_LOGIN });
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "carrybee" });
  const result = await cancelParcel(env.deps, { shopId: SHOP, orderId: "o1" });
  assert.equal(result.cleared, true);
  const order = env.db.order("o1");
  assert.equal(order.status, "confirmed");
  assert.equal(order.consignmentId, null);
  assert.equal(order.attempts, 1);
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "carrybee" });
  const bodies = env.calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/v2/orders")).map((c) => (c.body as Record<string, string>).merchant_order_id);
  assert.deepEqual(bodies, ["BAI-12", "BAI-12-2"]);
});

test("cancel: RedX only accepts the request, so the parcel stays until RedX confirms", async () => {
  const env = setup([
    { match: "/pickup/stores", reply: { body: { pickup_stores: [{ id: 7, name: "Main" }] } } },
    { method: "POST", match: "/parcel", reply: { body: { tracking_id: "T1" } } },
    { method: "PATCH", match: "/parcels", reply: { body: { success: true } } },
  ]);
  await connectCourier(env.deps, { shopId: SHOP, provider: "redx", sandbox: false, fields: { access_token: "T" } });
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "redx", area: { areaId: 1, areaName: "Banani" } });
  const result = await cancelParcel(env.deps, { shopId: SHOP, orderId: "o1" });
  assert.equal(result.ok, true);
  assert.equal(result.cleared, false);
  assert.equal(env.db.order("o1").status, "booked");
  assert.equal(env.db.order("o1").courierStatusLabel, "Cancellation requested");
});

test("cancel: a courier without a cancel call leaves the parcel alone and says what to do", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  const result = await cancelParcel(env.deps, { shopId: SHOP, orderId: "o1" });
  assert.equal(result.ok, false);
  assert.match(result.message, /Steadfast panel/);
  assert.equal(env.db.order("o1").status, "booked");
});

test("cancel: no parcel, or a parcel that already left, is refused", async () => {
  const env = setup(STEADFAST_ROUTES);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await rejects(cancelParcel(env.deps, { shopId: SHOP, orderId: "o1" }), /no parcel/);
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  env.db.order("o1").status = "in_transit";
  await rejects(cancelParcel(env.deps, { shopId: SHOP, orderId: "o1" }), /before it is picked up/);
});

// ---------------------------------------------------------------------------
// Following a parcel
// ---------------------------------------------------------------------------

async function bookedSteadfast(statusBody: unknown) {
  const env = setup([
    STEADFAST_ROUTES[0],
    STEADFAST_ROUTES[1],
    { match: "/status_by_cid/", reply: { body: statusBody } },
  ]);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  return env;
}

test("sync: delivered moves the order and tells the owner", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "delivered" });
  const outcome = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(outcome.changed, true);
  assert.equal(env.db.order("o1").status, "delivered");
  assert.equal(env.db.order("o1").courierStatus, "delivered");
  assert.deepEqual(env.events.map((e) => e.kind), ["delivered"]);
  assert.equal(env.events[0].orderNo, 12);
});

test("sync: a partial delivery is delivered with a warning and its own email", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "partial_delivered" });
  await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(env.db.order("o1").status, "delivered");
  assert.deepEqual(env.events.map((e) => e.kind), ["partly_delivered"]);
  assert.ok(env.db.events.some((e) => e.kind === "status" && /Check the cash/.test(e.note)));
});

test("sync: still pending changes nothing, and the same word twice leaves one history line", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "pending" });
  const before = env.db.events.length;
  await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(env.db.order("o1").status, "booked");
  assert.equal(env.events.length, 0);
  // The word is the one the booking already saved ("in_review" -> "pending" is a change, then no more).
  assert.equal(env.db.events.length - before, 1);
});

test("sync: a courier that drops a parcel before pickup frees the order instead of cancelling it", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "cancelled" });
  await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  const order = env.db.order("o1");
  assert.equal(order.status, "confirmed");
  assert.equal(order.consignmentId, null);
  assert.deepEqual(env.events.map((e) => e.kind), ["parcel_cancelled"]);
  assert.deepEqual(env.db.stockReturned, []);
});

test("sync: R-18 cancelled on a parcel already in transit is only a request; the stock stays out until it comes back", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "cancelled" });
  env.db.order("o1").status = "in_transit";
  const first = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(first.changed, true);
  assert.equal(env.db.order("o1").status, "in_transit");
  assert.deepEqual(env.db.stockReturned, []);
  assert.deepEqual(env.events.map((e) => e.kind), ["cancel_requested"]);
  // The courier repeats itself: no second line in the history, no second email.
  const second = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(second.changed, false);
  assert.deepEqual(env.events.map((e) => e.kind), ["cancel_requested"]);
  assert.equal(env.db.events.filter((e) => e.kind === "status" && e.from === "in_transit" && e.to === "in_transit").length, 1);
});

test("sync: R-18 the parcel then comes back: the order is returned and the stock goes back once", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "cancelled" });
  env.db.order("o1").status = "in_transit";
  await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.deepEqual(env.db.stockReturned, []);
  const result = await env.db.applyStatus("o1", "returned", "Steadfast: Returned to you");
  assert.equal(result, "moved");
  assert.equal(env.db.order("o1").status, "returned");
  assert.deepEqual(env.db.stockReturned, ["o1"]);
});

test("sync: a repeat or a late word never moves an order backwards", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "pending" });
  env.db.order("o1").status = "delivered";
  const outcome = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(outcome.changed, false);
  assert.equal(env.db.order("o1").status, "delivered");
  // A manual "delivered" then "returned" from the courier still works.
  const returned = await bookedSteadfast({ status: 200, delivery_status: "delivered" });
  returned.db.order("o1").status = "in_transit";
  await syncParcel(returned.deps, (await returned.db.getOrder(SHOP, "o1"))!);
  assert.equal(returned.db.order("o1").status, "delivered");
});

test("sync: a failed check is noted, so the parcel does not block the queue, and the answer is readable", async () => {
  const env = setup([STEADFAST_ROUTES[0], STEADFAST_ROUTES[1], { match: "/status_by_cid/", reply: { status: 503 } }]);
  await connectSteadfast(env);
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "steadfast" });
  env.db.order("o1").syncedAt = "2026-11-20T00:00:00.000Z";
  const outcome = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.match(outcome.error ?? "", /not working right now/);
  assert.equal(env.db.order("o1").syncedAt, NOW.toISOString());
  assert.equal(env.db.order("o1").status, "booked");
});

test("sync: a courier that was disconnected cannot be followed, and says so", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "delivered" });
  await disconnectCourier(env.deps, { shopId: SHOP, provider: "steadfast" });
  const outcome = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.match(outcome.error ?? "", /no longer connected/);
  assert.equal(env.db.order("o1").status, "booked");
});

test("sync: a refused login stops the checks for that courier until it is connected again", async () => {
  const env = setup([STEADFAST_ROUTES[0], STEADFAST_ROUTES[1], { match: "/status_by_cid/", reply: { status: 401 } }]);
  await connectSteadfast(env);
  env.db.addOrder({ id: "a", shopId: SHOP, orderNo: 1 });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "a", provider: "steadfast" });
  const accounts = new Map();
  const first = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "a"))!, accounts);
  assert.match(first.error ?? "", /did not accept/);
  assert.equal((await env.db.getAccount(SHOP, "steadfast"))?.status, "needs_reconnect");
  const statusCalls = env.calls.filter((c) => c.url.includes("/status_by_cid/")).length;
  const second = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "a"))!, accounts);
  assert.match(second.error ?? "", /connected again/);
  assert.equal(env.calls.filter((c) => c.url.includes("/status_by_cid/")).length, statusCalls);
});

test("sync: an email that cannot be sent never breaks the check", async () => {
  const env = await bookedSteadfast({ status: 200, delivery_status: "delivered" });
  env.deps.notify = async () => {
    throw new Error("email service down");
  };
  const outcome = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(outcome.changed, true);
  assert.equal(env.db.order("o1").status, "delivered");
});

// ---------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------

test("sweep: checks parcels not looked at for 30 minutes, oldest first, and leaves recent ones", async () => {
  let current = NOW;
  const env = setup([STEADFAST_ROUTES[0], STEADFAST_ROUTES[1], { match: "/status_by_cid/", reply: { body: { status: 200, delivery_status: "delivered" } } }], { now: () => current });
  await connectSteadfast(env);
  for (const [id, no] of [["a", 1], ["b", 2], ["c", 3]] as const) {
    env.db.addOrder({ id, shopId: SHOP, orderNo: no });
    await bookParcel(env.deps, { shopId: SHOP, orderId: id, provider: "steadfast" });
  }
  // Booking set "last checked" to now. Nothing is due yet.
  assert.equal((await runCourierSweep(env.deps)).checked, 0);
  current = new Date(NOW.getTime() + 31 * 60_000);
  env.db.order("b").syncedAt = new Date(NOW.getTime() - 3600_000).toISOString();
  const result = await runCourierSweep(env.deps);
  assert.equal(result.checked, 3);
  assert.equal(result.changed, 3);
  assert.equal(result.stoppedEarly, false);
  assert.equal(env.events.length, 3);
  // Delivered orders drop out of the next run.
  assert.equal((await runCourierSweep(env.deps)).checked, 0);
});

test("sweep: parcels older than the follow limit, and orders without a parcel, are ignored", async () => {
  let current = NOW;
  const env = setup(STEADFAST_ROUTES, { now: () => current });
  await connectSteadfast(env);
  env.db.addOrder({ id: "old", shopId: SHOP, orderNo: 1 });
  env.db.addOrder({ id: "plain", shopId: SHOP, orderNo: 2 });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "old", provider: "steadfast" });
  current = new Date(NOW.getTime() + 31 * 86_400_000);
  assert.equal((await runCourierSweep(env.deps)).checked, 0);
});

test("sweep: one failing parcel does not stop the others, and the run stops at its time budget", async () => {
  let current = NOW;
  let calls = 0;
  const env = setup([
    STEADFAST_ROUTES[0],
    STEADFAST_ROUTES[1],
    // A read is tried twice on a gateway error, so the first parcel fails on both tries.
        { match: "/status_by_cid/", reply: () => (calls++ < 2 ? { status: 503 } : { body: { status: 200, delivery_status: "delivered" } }) },
  ], { now: () => current });
  await connectSteadfast(env);
  for (const [id, no] of [["a", 1], ["b", 2]] as const) {
    env.db.addOrder({ id, shopId: SHOP, orderNo: no });
    await bookParcel(env.deps, { shopId: SHOP, orderId: id, provider: "steadfast" });
  }
  current = new Date(NOW.getTime() + 31 * 60_000);
  const result = await runCourierSweep(env.deps);
  assert.equal(result.checked, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.changed, 1);

  // Budget: the clock jumps past the limit after the first parcel.
  const slow = setup([STEADFAST_ROUTES[0], STEADFAST_ROUTES[1], { match: "/status_by_cid/", reply: { body: { status: 200, delivery_status: "pending" } } }], { now: () => current });
  await connectSteadfast(slow);
  for (const [id, no] of [["a", 1], ["b", 2]] as const) {
    slow.db.addOrder({ id, shopId: SHOP, orderNo: no });
    await bookParcel(slow.deps, { shopId: SHOP, orderId: id, provider: "steadfast" });
  }
  current = new Date(current.getTime() + 31 * 60_000);
  const originalFetch = slow.deps.fetch;
  slow.deps.fetch = async (url, init) => {
    current = new Date(current.getTime() + 120_000);
    return await originalFetch(url, init);
  };
  const budgeted = await runCourierSweep(slow.deps);
  assert.equal(budgeted.checked, 1);
  assert.equal(budgeted.stoppedEarly, true);
});

test("sweep: every courier is followed with its own adapter, Pathao refreshing its token on the way", async () => {
  const env = setup([
    { method: "POST", match: "/issue-token", reply: { body: { access_token: "A", refresh_token: "R", expires_in: 432000 } } },
    { match: "/aladdin/api/v1/stores", reply: { body: { data: { data: [{ store_id: 1, store_name: "Main", is_active: 1 }] } } } },
    { method: "POST", match: "/aladdin/api/v1/orders", reply: { body: { data: { consignment_id: "DL1", order_status: "Pending" } } } },
    { match: "/orders/DL1/info", reply: { body: { data: { order_status_slug: "Delivered" } } } },
  ]);
  await connectCourier(env.deps, {
    shopId: SHOP,
    provider: "pathao",
    sandbox: false,
    fields: { client_id: "c", client_secret: "s", username: "u@x.com", password: "p" },
  });
  env.db.addOrder({ id: "o1", shopId: SHOP });
  await bookParcel(env.deps, { shopId: SHOP, orderId: "o1", provider: "pathao" });
  const provider: CourierProvider = "pathao";
  assert.equal(env.db.order("o1").courierProvider, provider);
  const outcome = await syncParcel(env.deps, (await env.db.getOrder(SHOP, "o1"))!);
  assert.equal(outcome.changed, true);
  assert.equal(env.db.order("o1").status, "delivered");
  // The login was done once, at connect; the later calls reused the saved token.
  assert.equal(env.calls.filter((c) => c.url.includes("/issue-token")).length, 1);
});
