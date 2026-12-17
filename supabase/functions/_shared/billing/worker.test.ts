import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmailConfig } from "../ai/notify.ts";
import { notifyPaymentDecision, noticeEmail, paymentEmail, type NotifyDeps } from "./notify.ts";
import { runBillingWorker } from "./worker.ts";
import { MemoryBillingDb } from "./testing/memory_db.ts";

const EMAIL: EmailConfig = { apiKey: "k", from: "EZ Sales AI <a@b.c>", appUrl: "", baseUrl: "https://mail.test" };

function setup(email: EmailConfig | null = EMAIL, failSend = false) {
  const db = new MemoryBillingDb();
  const sent: { to: string; subject: string; text: string }[] = [];
  const deps: NotifyDeps = {
    db,
    email,
    billingUrl: "https://app.test/billing.html",
    getOwnerEmail: (ownerId) => Promise.resolve(ownerId === "owner-none" ? null : `${ownerId}@mail.test`),
    fetchFn: (_url, init) => {
      const body = JSON.parse(String(init?.body));
      sent.push({ to: body.to[0], subject: body.subject, text: body.text });
      return Promise.resolve(new Response("{}", { status: failSend ? 500 : 200 }));
    },
  };
  return { db, deps, sent };
}

test("a plan that ran out is ended after the grace days and the AI stops", async () => {
  const { db, deps } = setup();
  db.addShop("s1", { planId: "growth", planExpiresAt: "2026-11-27T06:00:00.000Z", aiState: "active" });
  db.addShop("s2", { planId: "growth", planExpiresAt: "2026-11-20T06:00:00.000Z", aiState: "active" });
  db.addShop("s3", { planId: "growth", planExpiresAt: null, aiState: "active" });
  const result = await runBillingWorker(deps);
  assert.equal(result.expired, 1);
  assert.equal(db.shops.get("s1")?.planId, "growth", "still inside the grace days");
  assert.equal(db.shops.get("s2")?.planId, null);
  assert.equal(db.shops.get("s2")?.aiState, "off");
  assert.equal(db.shops.get("s3")?.planId, "growth", "no end date means no end");
});

test("one email before the end date and one after the plan ended, each only once", async () => {
  const { db, deps, sent } = setup();
  db.addShop("s1", { planId: "growth", planExpiresAt: "2026-11-30T06:00:00.000Z", aiState: "active" });
  const first = await runBillingWorker(deps);
  assert.equal(first.sent, 1);
  assert.match(sent[0].subject, /ends soon/);
  assert.match(sent[0].text, /30 Nov 2026/);
  assert.match(sent[0].text, /billing\.html/);

  assert.equal((await runBillingWorker(deps)).sent, 0, "the same reminder is not sent twice");

  db.advanceDays(5);
  const after = await runBillingWorker(deps);
  assert.equal(after.expired, 1);
  assert.equal(after.sent, 1);
  assert.match(sent[1].subject, /has ended/);
  assert.equal((await runBillingWorker(deps)).sent, 0);
});

test("a renewal gives a new end date, so a new reminder is allowed", async () => {
  const { db, deps, sent } = setup();
  db.addShop("s1", { planId: "growth", planExpiresAt: "2026-11-30T06:00:00.000Z", aiState: "active" });
  await runBillingWorker(deps);
  db.shops.get("s1")!.planExpiresAt = "2026-12-30T06:00:00.000Z";
  assert.equal((await runBillingWorker(deps)).sent, 0, "30 days away: nothing due yet");
  db.advanceDays(29);
  assert.equal((await runBillingWorker(deps)).sent, 1);
  assert.equal(sent.length, 2);
});

test("without an email setup plans still end and nothing is marked as sent", async () => {
  const { db, deps } = setup(null);
  db.addShop("s1", { planId: "growth", planExpiresAt: "2026-11-01T06:00:00.000Z", aiState: "active" });
  const result = await runBillingWorker(deps);
  assert.equal(result.expired, 1);
  assert.equal(db.notices.size, 0);
});

test("a failed send is tried again next time; an owner without an email is skipped", async () => {
  const bad = setup(EMAIL, true);
  bad.db.addShop("s1", { planId: "growth", planExpiresAt: "2026-11-30T06:00:00.000Z", aiState: "active" });
  const r = await runBillingWorker(bad.deps);
  assert.equal(r.failed, 1);
  assert.equal(bad.db.notices.size, 0);

  const none = setup();
  none.db.addShop("none", { ownerId: "owner-none", planId: "growth", planExpiresAt: "2026-11-30T06:00:00.000Z", aiState: "active" });
  const r2 = await runBillingWorker(none.deps);
  assert.equal(r2.skipped, 1);
  assert.equal(none.sent.length, 0);
});

test("the owner is emailed when a payment is approved or rejected", async () => {
  const { db, deps, sent } = setup();
  db.addShop("s1");
  await db.submitPayment({ shopId: "s1", kind: "plan", productId: "growth", trxId: "9G4HAB12CD", senderPhone: "+8801711223344" });
  const id = db.payments[0].id;
  assert.equal(await notifyPaymentDecision(deps, id), false, "a pending payment sends nothing");

  await db.approvePayment(id, null, "admin");
  assert.equal(await notifyPaymentDecision(deps, id), true);
  assert.match(sent[0].subject, /plan is active/);
  assert.match(sent[0].text, /28 Dec 2026/);

  await db.submitPayment({ shopId: "s1", kind: "plan", productId: "starter", trxId: "ZZZZ9999YY", senderPhone: "+8801711223344" });
  const second = db.payments[1].id;
  await db.rejectPayment(second, null, "Amount too low");
  assert.equal(await notifyPaymentDecision(deps, second), true);
  assert.match(sent[1].text, /Amount too low/);
});

test("emails hold no emoji and no raw sender number", () => {
  const payment = {
    id: "p", shopId: "s", shopName: "S", kind: "plan" as const, productId: "growth", productName: "Growth", amountBdt: 1199,
    trxId: "9G4HAB12CD", senderPhone: "+8801711223344", status: "approved" as const, verifiedBy: "admin" as const, note: null,
    periodDays: 30, quantity: null, createdAt: "2026-11-28T00:00:00Z", decidedAt: "2026-11-28T01:00:00Z",
  };
  const mail = paymentEmail(payment, "2026-12-28T00:00:00Z", "")!;
  assert.ok(!mail.text.includes("+8801711223344"));
  assert.ok(!/[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u.test(mail.text + mail.subject));
  const notice = noticeEmail({ shopId: "s", ownerId: "o", shopName: "S", kind: "expiring", periodEnd: "2026-12-01T00:00:00Z", stopsAt: "2026-12-03T00:00:00Z", planName: "Growth" }, "");
  assert.ok(!notice.text.includes("Billing page"));
});
