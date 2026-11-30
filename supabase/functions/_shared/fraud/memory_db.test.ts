// The network rules, run on the in-memory copy of the SQL (see testing/memory_db.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryFraudDb, plainDb } from "./testing/memory_db.ts";

const PHONE = "01712345678";
const SHOP_A = "11111111-1111-4111-8111-111111111111";
const SHOP_B = "22222222-2222-4222-8222-222222222222";
const SHOP_C = "33333333-3333-4333-8333-333333333333";

let orderCounter = 0;
function orderId(): string {
  orderCounter += 1;
  return `00000000-0000-4000-8000-${String(orderCounter).padStart(12, "0")}`;
}

test("a delivered parcel is counted once, however often it is reported", async () => {
  const db = plainDb();
  const id = orderId();
  assert.equal(await db.applyEvent(SHOP_A, id, PHONE, "delivered"), "counted");
  assert.equal(await db.applyEvent(SHOP_A, id, PHONE, "delivered"), "duplicate");
  assert.equal(await db.applyEvent(SHOP_A, id, PHONE, "delivered"), "duplicate");
  const found = await db.check(PHONE);
  assert.equal(found.delivered, 1);
});

test("numbers written in different styles are the same number", async () => {
  const db = plainDb();
  await db.applyEvent(SHOP_A, orderId(), "01712345678", "delivered");
  await db.applyEvent(SHOP_B, orderId(), "+880 1712-345678", "delivered");
  await db.applyEvent(SHOP_C, orderId(), "8801712345678", "delivered");
  assert.equal((await db.check("০১৭১২৩৪৫৬৭৮")).delivered, 3);
});

test("a delivered order that comes back moves from delivered to returned", async () => {
  const db = plainDb();
  const id = orderId();
  await db.applyEvent(SHOP_A, id, PHONE, "delivered");
  assert.equal(await db.applyEvent(SHOP_A, id, PHONE, "returned"), "counted");
  const found = await db.check(PHONE);
  assert.equal(found.delivered, 0);
  assert.equal(found.returned, 1);
});

test("two cancelled parcels flag a number; one does not", async () => {
  const db = plainDb();
  await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled");
  assert.equal((await db.check(PHONE)).flagged, false);
  await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled");
  const found = await db.check(PHONE);
  assert.equal(found.cancelled, 2);
  assert.equal(found.flagged, true);
});

test("deliveries alone never flag a number, and a single return does not either", async () => {
  const db = plainDb();
  for (let i = 0; i < 3; i += 1) await db.applyEvent(SHOP_A, orderId(), PHONE, "delivered");
  await db.applyEvent(SHOP_B, orderId(), PHONE, "returned");
  assert.equal((await db.check(PHONE)).flagged, false);
});

test("returned parcels flag a number like cancelled ones (decided 25 Nov 2026)", async () => {
  const db = plainDb();
  assert.equal(db.settings.flagCountsReturned, true);
  await db.applyEvent(SHOP_A, orderId(), PHONE, "returned");
  await db.applyEvent(SHOP_B, orderId(), PHONE, "returned");
  assert.equal((await db.check(PHONE)).flagged, true);
  const mixed = plainDb();
  await mixed.applyEvent(SHOP_A, orderId(), PHONE, "cancelled");
  await mixed.applyEvent(SHOP_B, orderId(), PHONE, "returned");
  assert.equal((await mixed.check(PHONE)).flagged, true);
});

test("the setting can turn returns off again", async () => {
  const db = plainDb();
  db.settings.flagCountsReturned = false;
  for (let i = 0; i < 3; i += 1) await db.applyEvent(SHOP_A, orderId(), PHONE, "returned");
  assert.equal((await db.check(PHONE)).flagged, false);
});

test("the different-shops rule needs cancellations from two shops", async () => {
  const db = plainDb();
  db.settings.flagMinSellers = 2;
  await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled");
  await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled");
  assert.equal((await db.check(PHONE)).flagged, false);
  await db.applyEvent(SHOP_B, orderId(), PHONE, "cancelled");
  assert.equal((await db.check(PHONE)).flagged, true);
});

test("one shop cannot add more than the per-number limit", async () => {
  const db = plainDb();
  const results: string[] = [];
  for (let i = 0; i < 5; i += 1) results.push(await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled"));
  assert.deepEqual(results, ["counted", "counted", "counted", "capped", "capped"]);
  assert.equal((await db.check(PHONE)).cancelled, 3);
  // Another shop is not held back by the first shop's limit.
  assert.equal(await db.applyEvent(SHOP_B, orderId(), PHONE, "cancelled"), "counted");
});

test("one shop cannot report an endless stream of bad outcomes in a day", async () => {
  const db = plainDb();
  db.settings.shopDailyNegativeLimit = 4;
  const phones = ["01711111111", "01722222222", "01733333333", "01744444444", "01755555555"];
  const results: string[] = [];
  for (const phone of phones) results.push(await db.applyEvent(SHOP_A, orderId(), phone, "cancelled"));
  assert.deepEqual(results, ["counted", "counted", "counted", "counted", "capped"]);
  // Deliveries are not held back by the bad-outcome limit.
  assert.equal(await db.applyEvent(SHOP_A, orderId(), "01766666666", "delivered"), "counted");
  // The next day the shop can report again.
  db.clock += 25 * 3600_000;
  assert.equal(await db.applyEvent(SHOP_A, orderId(), "01777777777", "cancelled"), "counted");
});

test("a number that is not valid, or a missing key, records nothing", async () => {
  const db = plainDb();
  assert.equal(await db.applyEvent(SHOP_A, orderId(), "12345", "cancelled"), "skipped");
  assert.equal(await db.applyEvent(SHOP_A, orderId(), "", "cancelled"), "skipped");
  db.keyPresent = false;
  assert.equal(await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled"), "skipped");
  assert.equal(db.events.size, 0);
  assert.equal(db.signals.size, 0);
  const found = await db.check(PHONE);
  assert.equal(found.ready, false);
});

test("the trigger rule: an owner's cancel before booking counts, test chats and drafts do not", async () => {
  const db = plainDb();
  const base = { shopId: SHOP_A, phone: PHONE };
  // Decided 25 Nov 2026: cancelled or rejected at any step before delivery counts.
  assert.equal(await db.recordStatusChange({ ...base, orderId: orderId(), source: "messenger", from: "pending", to: "cancelled" }), "counted");
  assert.equal(await db.recordStatusChange({ ...base, orderId: orderId(), source: "messenger", from: "needs_review", to: "cancelled" }), "counted");
  assert.equal(await db.recordStatusChange({ ...base, orderId: orderId(), source: "manual", from: "confirmed", to: "cancelled" }), "counted");
  assert.equal(await db.recordStatusChange({ ...base, orderId: orderId(), source: "messenger", from: "booked", to: "cancelled" }), "capped");
  assert.equal((await db.check(PHONE)).cancelled, 3);
  assert.equal(await db.recordStatusChange({ ...base, orderId: orderId(), source: "playground", from: "booked", to: "cancelled" }), "not_reported");
  assert.equal(await db.recordStatusChange({ ...base, orderId: orderId(), source: "messenger", from: "draft", to: "cancelled" }), "not_reported");
});

test("an order without a valid number never stops the status move", async () => {
  const db = plainDb();
  const outcome = await db.recordStatusChange({ shopId: SHOP_A, orderId: orderId(), phone: null, source: "manual", from: "booked", to: "delivered" });
  assert.equal(outcome, "skipped");
});

test("the network keeps no phone number, shop id or order id", async () => {
  const db = plainDb();
  const id = orderId();
  await db.applyEvent(SHOP_A, id, PHONE, "cancelled");
  await db.submitAppeal({ shopId: SHOP_A, phone: PHONE, message: "Wrong", contact: null });
  const stored = JSON.stringify({
    signals: [...db.signals.entries()],
    events: [...db.events.entries()],
    appeals: db.appeals.map((a) => ({ phoneHash: a.phoneHash, message: a.message })),
  });
  assert.equal(stored.includes("1712345678"), false);
  assert.equal(stored.includes("+880"), false);
  assert.equal(stored.includes(SHOP_A), false);
  assert.equal(stored.includes(id), false);
  // The hashes are 64 hex characters and do not depend on which shop asks.
  for (const key of db.signals.keys()) assert.match(key, /^[0-9a-f]{64}$/);
});

test("a different secret gives different hashes (the key is what protects the numbers)", async () => {
  const a = plainDb();
  const b = plainDb();
  b.secret = "another-secret";
  assert.notEqual(await a.phoneHash(PHONE), await b.phoneHash(PHONE));
  assert.equal(await a.phoneHash("01712345678"), await a.phoneHash("+8801712345678"));
});

test("manual lookups stop at the daily limit and start again the next day", async () => {
  const db = plainDb();
  db.settings.lookupDailyLimit = 3;
  const results = [];
  for (let i = 0; i < 4; i += 1) results.push(await db.consumeLookup(SHOP_A));
  assert.deepEqual(results.map((r) => r.allowed), [true, true, true, false]);
  assert.equal((await db.consumeLookup(SHOP_B)).allowed, true);
  db.clock += 24 * 3600_000;
  assert.equal((await db.consumeLookup(SHOP_A)).allowed, true);
});

test("appeals are limited per shop per day", async () => {
  const db = plainDb();
  db.settings.appealDailyLimit = 2;
  const send = () => db.submitAppeal({ shopId: SHOP_A, phone: PHONE, message: "This customer says it is wrong", contact: "0171" });
  assert.deepEqual(await send(), { ok: true });
  assert.deepEqual(await send(), { ok: true });
  assert.deepEqual(await send(), { ok: false, reason: "limit" });
  assert.deepEqual(await db.submitAppeal({ shopId: SHOP_A, phone: "abc", message: "x", contact: null }), { ok: false, reason: "invalid" });
});

// ---- the collusion defence ---------------------------------------------------------------------

test("a shop with no delivered parcels in the network cannot flag a number yet", async () => {
  const db = new MemoryFraudDb();
  assert.equal(db.settings.reporterMinDelivered, 3);
  // Two brand-new shops cancel for one number: stored, but not counted.
  assert.equal(await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled"), "capped");
  assert.equal(await db.applyEvent(SHOP_B, orderId(), PHONE, "cancelled"), "capped");
  const found = await db.check(PHONE);
  assert.equal(found.cancelled, 0);
  assert.equal(found.flagged, false);
  assert.equal([...db.events.values()].every((e) => e.skippedReason === "new_reporter"), true);
});

test("once a shop has three delivered parcels its reports count", async () => {
  const db = new MemoryFraudDb();
  const phones = ["01711111111", "01722222222", "01733333333"];
  for (const phone of phones) assert.equal(await db.applyEvent(SHOP_A, orderId(), phone, "delivered"), "counted");
  assert.equal(await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled"), "counted");
  assert.equal((await db.check(PHONE)).cancelled, 1);
  // Deliveries themselves are never held back by the gate.
  assert.equal(await db.applyEvent(SHOP_C, orderId(), PHONE, "delivered"), "counted");
});

test("an order that changes from delivered to returned does not count towards its own shop's history", async () => {
  const db = new MemoryFraudDb();
  db.settings.reporterMinDelivered = 1;
  const id = orderId();
  await db.applyEvent(SHOP_A, id, PHONE, "delivered");
  // The only delivered parcel of the shop is this order, which is now coming back.
  assert.equal(await db.applyEvent(SHOP_A, id, PHONE, "returned"), "capped");
});

// ---- the back-fill ---------------------------------------------------------------------------

const DAY = 24 * 3600_000;

test("the back-fill loads old orders, delivered first, and skips test chats and bad numbers", async () => {
  const db = new MemoryFraudDb();
  const t0 = db.clock - 30 * DAY;
  const order = (status: string, phone: string | null, at: number, source = "messenger", shopId = SHOP_A) => ({ shopId, orderId: orderId(), phone, status, source, at });
  const orders = [
    // The shop's cancelled orders come first in time, but its delivered ones are loaded first.
    order("cancelled", PHONE, t0),
    order("cancelled", PHONE, t0 + DAY),
    order("delivered", "01711111111", t0 + 2 * DAY),
    order("delivered", "01722222222", t0 + 3 * DAY),
    order("delivered", "01733333333", t0 + 4 * DAY),
    order("cancelled", "01744444444", t0, "playground"),
    order("cancelled", "12345", t0),
    order("cancelled", null, t0),
    order("pending", PHONE, t0),
  ];
  const result = await db.backfillOrders(orders);
  assert.deepEqual(result, { ok: true, processed: 5, counted: 5, capped: 0, duplicate: 0, skipped: 0, more: false });
  const found = await db.check(PHONE);
  assert.equal(found.cancelled, 2);
  assert.equal(found.flagged, true);
});

test("the back-fill can run again and adds nothing twice", async () => {
  const db = plainDb();
  const orders = [1, 2].map((n) => ({ shopId: SHOP_A, orderId: orderId(), phone: PHONE, status: "returned", source: "manual", at: db.clock - n * DAY }));
  assert.equal((await db.backfillOrders(orders)).counted, 2);
  const again = await db.backfillOrders(orders);
  assert.equal(again.processed, 0);
  assert.equal((await db.check(PHONE)).returned, 2);
});

test("the back-fill works in batches and says when there is more", async () => {
  const db = plainDb();
  const phones = ["01711111111", "01722222222", "01733333333"];
  const orders = phones.map((phone) => ({ shopId: SHOP_A, orderId: orderId(), phone, status: "delivered", source: "manual", at: db.clock - DAY }));
  const first = await db.backfillOrders(orders, 2);
  assert.equal(first.processed, 2);
  assert.equal(first.more, true);
  const second = await db.backfillOrders(orders, 2);
  assert.equal(second.processed, 1);
  assert.equal(second.more, false);
});

test("an old shop's many past cancellations are judged by their own dates, not all as one day", async () => {
  const db = new MemoryFraudDb();
  db.settings.shopDailyNegativeLimit = 2;
  db.settings.reporterMinDelivered = 0;
  const orders = [0, 1, 2, 3].map((n) => ({ shopId: SHOP_A, orderId: orderId(), phone: `0171111111${n}`, status: "cancelled", source: "manual", at: db.clock - (10 - n * 2) * DAY }));
  const result = await db.backfillOrders(orders);
  assert.equal(result.counted, 4);
  assert.equal(result.capped, 0);
});

test("the back-fill does nothing without the hash key", async () => {
  const db = plainDb();
  db.keyPresent = false;
  const result = await db.backfillOrders([{ shopId: SHOP_A, orderId: orderId(), phone: PHONE, status: "delivered", source: "manual", at: db.clock }]);
  assert.equal(result.ok, false);
  assert.equal(db.events.size, 0);
});

// ---- operator functions ------------------------------------------------------------------------

test("clearing a number zeroes it and the back-fill cannot load the same orders again", async () => {
  const db = plainDb();
  const orders = [1, 2].map((n) => ({ shopId: SHOP_A, orderId: orderId(), phone: PHONE, status: "cancelled", source: "manual", at: db.clock - n * DAY }));
  await db.backfillOrders(orders);
  assert.equal((await db.check(PHONE)).flagged, true);

  assert.deepEqual(await db.clearPhone(PHONE), { ok: true, eventsCleared: 2 });
  const cleared = await db.check(PHONE);
  assert.equal(cleared.cancelled, 0);
  assert.equal(cleared.flagged, false);
  assert.equal((await db.backfillOrders(orders)).processed, 0);
  // New outcomes after the clearing count again.
  assert.equal(await db.applyEvent(SHOP_B, orderId(), PHONE, "cancelled"), "counted");
  assert.equal((await db.check(PHONE)).cancelled, 1);
});

test("an appeal can be closed once", async () => {
  const db = plainDb();
  await db.submitAppeal({ shopId: SHOP_A, phone: PHONE, message: "wrong", contact: null });
  assert.equal(db.resolveAppeal(1, "resolved", "  checked  "), true);
  assert.equal(db.appeals[0]?.status, "resolved");
  assert.equal(db.appeals[0]?.resolutionNote, "checked");
  assert.equal(db.resolveAppeal(1, "rejected", null), false);
});

// ---- customer appeals with an SMS code -----------------------------------------------------------

async function withRecord(): Promise<MemoryFraudDb> {
  const db = plainDb();
  await db.applyEvent(SHOP_A, orderId(), PHONE, "cancelled");
  await db.applyEvent(SHOP_B, orderId(), PHONE, "cancelled");
  return db;
}

test("a number the network knows gets a code, one it does not know gets none, and nothing is stored in plain", async () => {
  const db = await withRecord();
  assert.deepEqual(await db.appealStart(PHONE, "123456"), { ok: true, send: true });
  assert.deepEqual(await db.appealStart("01899999999", "654321"), { ok: true, send: false });
  assert.equal(db.codes.size, 1);
  const stored = JSON.stringify([...db.codes.entries()]);
  assert.equal(stored.includes("123456"), false);
  assert.equal(stored.includes("1712345678"), false);
});

test("the right code saves a verified appeal once; the code cannot be used twice", async () => {
  const db = await withRecord();
  await db.appealStart(PHONE, "123456");
  const input = { phone: "+880 1712-345678", code: "123456", message: "These were not mine", contact: null };
  assert.deepEqual(await db.appealVerify(input), { ok: true });
  assert.equal(db.appeals.length, 1);
  assert.equal(db.appeals[0]?.source, "customer");
  assert.equal(db.appeals[0]?.verified, true);
  assert.equal(db.appeals[0]?.shopId, null);
  assert.deepEqual(await db.appealVerify(input), { ok: false, reason: "code" });
  assert.equal(db.appeals.length, 1);
});

test("a wrong code is refused, and after five wrong tries even the right code stops working", async () => {
  const db = await withRecord();
  await db.appealStart(PHONE, "123456");
  const send = (code: string) => db.appealVerify({ phone: PHONE, code, message: "x", contact: null });
  for (let i = 0; i < 5; i += 1) assert.deepEqual(await send("000000"), { ok: false, reason: "code" });
  assert.deepEqual(await send("123456"), { ok: false, reason: "code" });
  assert.equal(db.appeals.length, 0);
  // A new code starts fresh.
  await db.appealStart(PHONE, "222222");
  assert.deepEqual(await send("222222"), { ok: true });
});

test("a code expires, and a number that never asked has no code", async () => {
  const db = await withRecord();
  await db.appealStart(PHONE, "123456");
  db.clock += 11 * 60_000;
  assert.deepEqual(await db.appealVerify({ phone: PHONE, code: "123456", message: "x", contact: null }), { ok: false, reason: "code" });
  assert.deepEqual(await db.appealVerify({ phone: "01899999999", code: "123456", message: "x", contact: null }), { ok: false, reason: "code" });
});

test("codes are limited per number per day and in total, and the limit does not reveal the number", async () => {
  const db = await withRecord();
  const results = [];
  for (let i = 0; i < 4; i += 1) results.push(await db.appealStart(PHONE, "123456"));
  assert.deepEqual(results, [{ ok: true, send: true }, { ok: true, send: true }, { ok: true, send: true }, { ok: true, send: false }]);

  const small = await withRecord();
  small.settings.appealSmsDailyLimit = 1;
  assert.deepEqual(await small.appealStart(PHONE, "123456"), { ok: true, send: true });
  // The total cap answers the same for every number, known or not.
  assert.deepEqual(await small.appealStart("01899999999", "123456"), { ok: false, reason: "busy" });
  assert.deepEqual(await small.appealStart(PHONE, "123456"), { ok: false, reason: "busy" });
  small.clock += DAY;
  assert.deepEqual(await small.appealStart(PHONE, "123456"), { ok: true, send: true });
});

test("a customer can send only a couple of appeals a day", async () => {
  const db = await withRecord();
  for (let i = 0; i < 2; i += 1) {
    await db.appealStart(PHONE, "123456");
    assert.deepEqual(await db.appealVerify({ phone: PHONE, code: "123456", message: `appeal ${i}`, contact: null }), { ok: true });
  }
  await db.appealStart(PHONE, "123456");
  assert.deepEqual(await db.appealVerify({ phone: PHONE, code: "123456", message: "three", contact: null }), { ok: false, reason: "limit" });
});

test("without the hash key no code is made", async () => {
  const db = await withRecord();
  db.keyPresent = false;
  assert.deepEqual(await db.appealStart(PHONE, "123456"), { ok: false, reason: "not_ready" });
  assert.deepEqual(await db.appealStart("abc", "123456"), { ok: false, reason: "invalid" });
});
