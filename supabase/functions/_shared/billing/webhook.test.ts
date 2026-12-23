import assert from "node:assert/strict";
import { test } from "node:test";
import { handleReceiptWebhook, pickWebhookSecret } from "./webhook.ts";
import { MemoryBillingDb } from "./testing/memory_db.ts";

const SECRET = "s3cret-value";
const SMS = "You have received Tk 1199.00 from 01711223344. Fee Tk 0.00. Balance Tk 2,000.00. TrxID 9G4HAB12CD at 27/11/2026 14:32";

function setup(autoApprove = true) {
  const db = new MemoryBillingDb();
  db.settings.autoApprove = autoApprove;
  db.addShop("s1");
  const notified: string[] = [];
  const deps = { db, secret: SECRET, notify: (id: string) => { notified.push(id); return Promise.resolve(); } };
  return { db, deps, notified };
}

const post = (body: string, contentType = "application/json", providedSecret: string | null = SECRET) => ({ providedSecret, contentType, bodyText: body });

test("no secret configured, or a wrong one, is refused", async () => {
  const { deps } = setup();
  assert.equal((await handleReceiptWebhook({ ...deps, secret: null }, post("{}"))).status, 503);
  assert.equal((await handleReceiptWebhook(deps, post("{}", "application/json", "wrong"))).status, 401);
  assert.equal((await handleReceiptWebhook(deps, post("{}", "application/json", null))).status, 401);
});

test("a forwarded message is stored and approves the waiting payment, and the owner is told", async () => {
  const { db, deps, notified } = setup();
  await db.submitPayment({ shopId: "s1", kind: "plan", productId: "growth", trxId: "9G4HAB12CD", senderPhone: "+8801711223344" });
  const result = await handleReceiptWebhook(deps, post(JSON.stringify({ text: SMS, from: "bKash" })));
  assert.equal(result.status, 200);
  assert.equal(result.body["matched"], true);
  assert.deepEqual(notified, [db.payments[0].id]);
  assert.equal(db.shops.get("s1")?.planId, "growth");
});

test("form and plain text bodies work too", async () => {
  const a = setup();
  await handleReceiptWebhook(a.deps, post(new URLSearchParams({ message: SMS }).toString(), "application/x-www-form-urlencoded"));
  assert.equal(a.db.received.size, 1);
  const b = setup();
  await handleReceiptWebhook(b.deps, post(SMS, "text/plain"));
  assert.equal(b.db.received.size, 1);
});

test("ready-made fields work for a forwarding app with a template", async () => {
  const { db, deps } = setup();
  const result = await handleReceiptWebhook(deps, post(JSON.stringify({ trx_id: "ab12cd34ef", amount: "399", sender: "01711223344" })));
  assert.equal(result.status, 200);
  assert.equal(db.received.get("AB12CD34EF")?.amount, 399);
  assert.equal(db.received.get("AB12CD34EF")?.sender, "+8801711223344");
});

test("a text from another sender, or one that is not a receipt, is ignored with a 200", async () => {
  const { db, deps } = setup();
  const other = await handleReceiptWebhook(deps, post(JSON.stringify({ text: SMS, from: "+8801555555555" })));
  assert.deepEqual(other.body, { ok: true, ignored: true });
  const notReceipt = await handleReceiptWebhook(deps, post(JSON.stringify({ text: "Your OTP is 123456" })));
  assert.deepEqual(notReceipt.body, { ok: true, ignored: true });
  assert.equal(db.received.size, 0);
});

test("the same message twice is stored once", async () => {
  const { db, deps } = setup();
  await handleReceiptWebhook(deps, post(SMS, "text/plain"));
  const second = await handleReceiptWebhook(deps, post(SMS, "text/plain"));
  assert.equal(second.body["duplicate"], true);
  assert.equal(db.received.size, 1);
});

test("a huge body is refused", async () => {
  const { deps } = setup();
  assert.equal((await handleReceiptWebhook(deps, post("x".repeat(30_000), "text/plain"))).status, 413);
});

// R-14: the secret does not travel in the URL unless the operator turned that on.
test("the header and the Bearer token are read, the URL secret only when allowed", () => {
  const base = { header: null, authorization: null, urlSecret: null, allowUrlSecret: false };
  assert.equal(pickWebhookSecret({ ...base, header: "h" }), "h");
  assert.equal(pickWebhookSecret({ ...base, authorization: "Bearer b" }), "b");
  assert.equal(pickWebhookSecret({ ...base, urlSecret: "u" }), null);
  assert.equal(pickWebhookSecret({ ...base, urlSecret: "u", allowUrlSecret: true }), "u");
  assert.equal(pickWebhookSecret({ ...base, header: "h", urlSecret: "u", allowUrlSecret: true }), "h");
});
