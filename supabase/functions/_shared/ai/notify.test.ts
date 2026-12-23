import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { newOrdersEmail, notifyOwnerAboutOrders, parcelEmail, type NotifyDeps } from "./notify.ts";
import { makeDb, PANJABI_ID, TEST_SHOP } from "./testing/fixtures.ts";
import type { MemoryDb } from "./testing/memory_db.ts";
import type { NewOrder, OrderNotice, ShopContext } from "./types.ts";

const NOW = new Date("2026-11-20T08:00:00Z");

function newOrder(over: Partial<NewOrder> = {}): NewOrder {
  return {
    shopId: TEST_SHOP.id,
    conversationId: "c1",
    source: "messenger",
    customerName: "Rahim",
    customerPhone: "+8801712345678",
    customerAddress: "Mirpur, Dhaka",
    extra: {},
    lines: [{ itemId: PANJABI_ID, name: "Cotton Panjabi", variant: "M", quantity: 1, unitPrice: 1450 }],
    subtotal: 1450,
    deliveryCharge: 60,
    total: 1510,
    status: "pending",
    reviewReason: null,
    note: null,
    ...over,
  };
}

async function place(db: MemoryDb, over: Partial<NewOrder> = {}): Promise<OrderNotice> {
  const { id, orderNo } = await db.createOrder(newOrder(over));
  return {
    id,
    orderNo,
    status: (over.status ?? "pending") as OrderNotice["status"],
    total: 1510,
    itemCount: 1,
    customerName: "Rahim",
    source: "messenger",
    reviewReason: over.reviewReason ?? null,
    createdAt: NOW.toISOString(),
  };
}

function setup(shopOver: Partial<ShopContext> = {}) {
  const db = makeDb({ shop: shopOver });
  const sent: Array<{ subject: string; text: string; to: string }> = [];
  const deps: NotifyDeps = {
    db,
    config: DEFAULT_AI_CONFIG,
    email: { apiKey: "k", from: "EZ Sales AI <a@b.c>", appUrl: "https://app.example.com", baseUrl: "https://mail.example.com" },
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      sent.push({ subject: body.subject, text: body.text, to: body.to[0] });
      return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
    },
    now: () => NOW,
    getOwnerEmail: async () => "owner@example.com",
  };
  return { db, deps, sent };
}

test("order email: subject and lines for one order, several orders and reviews", () => {
  const one: OrderNotice = { id: "a", orderNo: 12, status: "pending", total: 1510, itemCount: 2, customerName: "Rahim", source: "messenger", reviewReason: null, createdAt: "" };
  const review: OrderNotice = { ...one, id: "b", orderNo: 13, status: "needs_review", reviewReason: "The phone number looks wrong." };

  const single = newOrdersEmail("Shop", [one], "https://x/orders");
  assert.equal(single.subject, "EZ Sales AI: new order #12");
  assert.match(single.text, /#12 \(Messenger, Rahim\): 2 item\(s\), Tk 1510/);

  const flagged = newOrdersEmail("Shop", [review], "");
  assert.equal(flagged.subject, "EZ Sales AI: order #13 needs your review");
  assert.match(flagged.text, /NEEDS YOUR REVIEW/);
  assert.match(flagged.text, /Why: The phone number looks wrong\./);
  assert.match(flagged.text, /Open EZ Sales AI and go to Orders\./);

  const many = newOrdersEmail("Shop", [one, review], "https://x/orders");
  assert.equal(many.subject, "EZ Sales AI: 2 new orders, 1 to review");
});

test("order alert: emails the owner once and marks the order as announced", async () => {
  const { db, deps, sent } = setup();
  const notice = await place(db);
  const result = await notifyOwnerAboutOrders(deps, db.shop, [notice]);
  assert.deepEqual(result, { sent: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "owner@example.com");
  assert.match(sent[0].text, /https:\/\/app\.example\.com\/orders/);
  assert.equal(db.orders[0].ownerNotifiedAt, NOW.toISOString());
});

test("order alert: a second order inside the throttle window waits, then goes out with the next email", async () => {
  const { db, deps, sent } = setup();
  const first = await place(db);
  await notifyOwnerAboutOrders(deps, db.shop, [first]);

  const second = await place(db);
  const throttled = await notifyOwnerAboutOrders(deps, db.shop, [second]);
  assert.deepEqual(throttled, { sent: false, reason: "throttled" });
  assert.equal(sent.length, 1);
  assert.equal(db.orders[1].ownerNotifiedAt, null);

  // Later, outside the window, the next order's email also lists the one that waited.
  const later = new Date(NOW.getTime() + (DEFAULT_AI_CONFIG.ownerEmailThrottleMinutes + 1) * 60_000);
  const third = await place(db);
  const result = await notifyOwnerAboutOrders({ ...deps, now: () => later }, db.shop, [third]);
  assert.deepEqual(result, { sent: true });
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /2 new orders|3 new orders/);
  assert.equal(db.orders.every((o) => o.ownerNotifiedAt !== null), true);
});

test("order alert: with the alert turned off nothing is sent and the order is marked so it never piles up", async () => {
  const { db, deps, sent } = setup({ notifyNewOrders: false });
  const notice = await place(db);
  const result = await notifyOwnerAboutOrders(deps, db.shop, [notice]);
  assert.deepEqual(result, { sent: false, reason: "turned_off" });
  assert.equal(sent.length, 0);
  assert.notEqual(db.orders[0].ownerNotifiedAt, null);
});

test("order alert: no owner email address means nothing is sent and the order stays unannounced", async () => {
  const { db, deps, sent } = setup();
  const notice = await place(db);
  const result = await notifyOwnerAboutOrders({ ...deps, getOwnerEmail: async () => null }, db.shop, [notice]);
  assert.deepEqual(result, { sent: false, reason: "no_owner_email" });
  assert.equal(sent.length, 0);
  assert.equal(db.orders[0].ownerNotifiedAt, null);
});

test("parcel email: a cancel for a parcel that is out never says the stock is back (R-18)", () => {
  const requested = parcelEmail("Rahim Store", 12, "Steadfast", "cancel_requested", "Cancelled", "");
  assert.match(requested.subject, /not back yet/);
  assert.match(requested.text, /stays In transit/);
  assert.match(requested.text, /mark the order as Returned/);
  assert.doesNotMatch(requested.text, /stock is back in your inventory/);
});

test("parcel email: a parcel that really came back, or a cancel before pickup, still says the stock is back", () => {
  const returned = parcelEmail("Rahim Store", 12, "Steadfast", "returned", "Returned to you", "");
  assert.match(returned.text, /stock is back in your inventory/);
  const cancelled = parcelEmail("Rahim Store", 12, "Steadfast", "cancelled", "Cancelled", "");
  assert.match(cancelled.text, /stock is back in your inventory/);
});
