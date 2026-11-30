import assert from "node:assert/strict";
import { test } from "node:test";
import { getOverview, submitPayment } from "./service.ts";
import { MemoryBillingDb } from "./testing/memory_db.ts";

const NOW = new Date("2026-11-28T06:00:00Z");
const input = (over: Record<string, unknown> = {}) => ({
  kind: "plan", productId: "growth", trxId: "9G4HAB12CD", senderPhone: "01711223344", ...over,
});

function setup() {
  const db = new MemoryBillingDb();
  db.addShop("s1");
  db.addShop("s2");
  return db;
}

test("a payment waits for approval; approving it gives the plan and wakes the AI", async () => {
  const db = setup();
  const result = await submitPayment(db, "s1", input());
  assert.equal(result.ok && result.status, "pending");
  assert.equal(db.shops.get("s1")?.planId, null);

  const pay = db.payments[0];
  assert.equal(pay.amountBdt, 1199);
  assert.equal(pay.senderPhone, "+8801711223344");
  assert.equal(pay.trxId, "9G4HAB12CD");

  const approved = await db.approvePayment(pay.id, "admin-1", "admin");
  assert.equal(approved.ok, true);
  const shop = db.shops.get("s1")!;
  assert.equal(shop.planId, "growth");
  assert.equal(shop.aiState, "active");
  assert.equal(shop.planExpiresAt, "2026-12-28T06:00:00.000Z");
});

test("approving twice changes nothing the second time", async () => {
  const db = setup();
  await submitPayment(db, "s1", input());
  const id = db.payments[0].id;
  await db.approvePayment(id, null, "admin");
  const again = await db.approvePayment(id, null, "admin");
  assert.deepEqual(again, { ok: true, already: true });
  assert.equal(db.grants.length, 1);
  assert.equal(db.shops.get("s1")?.planExpiresAt, "2026-12-28T06:00:00.000Z");
});

test("the price is the server's: the caller cannot send an amount", async () => {
  const db = setup();
  const hostile = { ...input(), amount: 1, price_bdt: 1 };
  await submitPayment(db, "s1", hostile);
  assert.equal(db.payments[0].amountBdt, 1199);
});

test("the same TrxID counts once, even for another shop; a rejected one can be used again", async () => {
  const db = setup();
  assert.equal((await submitPayment(db, "s1", input())).ok, true);
  const second = await submitPayment(db, "s2", input({ trxId: "9g4hab12cd" }));
  assert.equal(second.ok === false && second.error, "trx_used");

  await db.rejectPayment(db.payments[0].id, null, "Wrong amount");
  assert.equal((await submitPayment(db, "s2", input())).ok, true);
});

test("a bad TrxID, a bad number or a bad product is refused before the database", async () => {
  const db = setup();
  const bad = async (over: Record<string, unknown>) => {
    const r = await submitPayment(db, "s1", input(over));
    return r.ok ? "ok" : r.error;
  };
  assert.equal(await bad({ trxId: "123" }), "bad_trx");
  assert.equal(await bad({ senderPhone: "abc" }), "bad_sender");
  assert.equal(await bad({ kind: "gold" }), "bad_request");
  assert.equal(await bad({ productId: "../x" }), "bad_request");
  assert.equal(await bad({ productId: "nope" }), "unknown_product");
  assert.equal(db.payments.length, 0);
});

test("extra messages need a plan, then they are added to the credits", async () => {
  const db = setup();
  const noPlan = await submitPayment(db, "s1", input({ kind: "message_pack", productId: "pack-300" }));
  assert.equal(noPlan.ok === false && noPlan.error, "plan_needed");

  db.shops.get("s1")!.planId = "starter";
  db.shops.get("s1")!.aiState = "limit_reached";
  const ok = await submitPayment(db, "s1", input({ kind: "message_pack", productId: "pack-300", trxId: "AAAA1111BB" }));
  assert.equal(ok.ok, true);
  await db.approvePayment(db.payments[0].id, null, "admin");
  const shop = db.shops.get("s1")!;
  assert.equal(shop.credits, 300);
  assert.equal(shop.aiState, "active");
});

test("billing that is switched off, and too many submissions, are refused", async () => {
  const db = setup();
  db.settings.enabled = false;
  const off = await submitPayment(db, "s1", input());
  assert.equal(off.ok === false && off.error, "disabled");

  db.settings.enabled = true;
  db.settings.maxPending = 2;
  assert.equal((await submitPayment(db, "s1", input({ trxId: "AAAA1111AA" }))).ok, true);
  assert.equal((await submitPayment(db, "s1", input({ trxId: "AAAA1111AB" }))).ok, true);
  const third = await submitPayment(db, "s1", input({ trxId: "AAAA1111AC" }));
  assert.equal(third.ok === false && third.error, "too_many_pending");

  db.settings.maxPending = 99;
  db.settings.submitsPerDay = 2;
  const fourth = await submitPayment(db, "s1", input({ trxId: "AAAA1111AD" }));
  assert.equal(fourth.ok === false && fourth.error, "too_many");
});

test("a bKash message that arrives first approves the payment at once when auto approve is on", async () => {
  const db = setup();
  db.settings.autoApprove = true;
  await db.receiveSms({ trxId: "9G4HAB12CD", amount: 1199, senderPhone: "+8801711223344", at: null });
  const result = await submitPayment(db, "s1", input());
  assert.equal(result.ok && result.status, "approved");
  assert.equal(db.shops.get("s1")?.planId, "growth");
  assert.equal(db.payments[0].verifiedBy, "sms");
});

test("a bKash message that arrives after the submission approves it too", async () => {
  const db = setup();
  db.settings.autoApprove = true;
  await submitPayment(db, "s1", input());
  const receipt = await db.receiveSms({ trxId: "9G4HAB12CD", amount: 1199.5, senderPhone: "+8801711223344", at: null });
  assert.equal(receipt.matched, true);
  assert.equal(db.shops.get("s1")?.planId, "growth");
});

test("with auto approve off the match is only noted for the operator", async () => {
  const db = setup();
  await submitPayment(db, "s1", input());
  const receipt = await db.receiveSms({ trxId: "9G4HAB12CD", amount: 1199, senderPhone: null, at: null });
  assert.equal(receipt.matched, false);
  assert.equal(receipt.result, "matched_waiting");
  assert.equal(db.payments[0].status, "pending");
  assert.match(db.payments[0].note ?? "", /Safe to approve/);
});

test("a message with too little money, another number, or an old date does not match", async () => {
  const db = setup();
  db.settings.autoApprove = true;
  await submitPayment(db, "s1", input());
  assert.equal((await db.receiveSms({ trxId: "9G4HAB12CD", amount: 399, senderPhone: null, at: null })).result, "amount_low");
  assert.match(db.payments[0].note ?? "", /Tk 399/);
  assert.equal(db.payments[0].status, "pending");

  const db2 = setup();
  db2.settings.autoApprove = true;
  await submitPayment(db2, "s1", input());
  assert.equal((await db2.receiveSms({ trxId: "9G4HAB12CD", amount: 1199, senderPhone: "+8801999999999", at: null })).result, "sender_differs");

  const db3 = setup();
  db3.settings.autoApprove = true;
  await db3.receiveSms({ trxId: "9G4HAB12CD", amount: 1199, senderPhone: null, at: "2026-10-01T00:00:00Z" });
  const old = await submitPayment(db3, "s1", input());
  assert.equal(old.ok && old.status, "pending");
});

test("one bKash message pays one payment", async () => {
  const db = setup();
  db.settings.autoApprove = true;
  await db.receiveSms({ trxId: "9G4HAB12CD", amount: 5000, senderPhone: null, at: null });
  await submitPayment(db, "s1", input());
  assert.equal(db.received.get("9G4HAB12CD")?.claimedPaymentId, db.payments[0].id);
  const again = await submitPayment(db, "s2", input({ trxId: "9G4HAB12CD" }));
  assert.equal(again.ok === false && again.error, "trx_used");
});

test("the overview tells the owner the plan, the end date and where to pay", async () => {
  const db = setup();
  db.settings.instructions = "Checked within 2 hours.";
  const none = await getOverview(db, "s1", NOW);
  assert.equal(none?.shop.state, "none");
  assert.equal(none?.bkash?.number, "01711111111");
  assert.equal(none?.plans.length, 2);

  Object.assign(db.shops.get("s1")!, { planId: "growth", planExpiresAt: "2026-11-30T06:00:00Z" });
  const ending = await getOverview(db, "s1", NOW);
  assert.equal(ending?.shop.state, "ending_soon");
  assert.equal(ending?.shop.plan?.name, "Growth");
  assert.equal(ending?.shop.stopsAt, "2026-12-02T06:00:00.000Z");

  db.settings.enabled = false;
  assert.equal((await getOverview(db, "s1", NOW))?.bkash, null);
  assert.equal(await getOverview(db, "nobody", NOW), null);
});
