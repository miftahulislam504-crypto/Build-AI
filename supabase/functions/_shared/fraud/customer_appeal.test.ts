import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCode, smsText, startCustomerAppeal, submitCustomerAppeal } from "./customer_appeal.ts";
import type { SmsSender } from "./sms.ts";
import { plainDb } from "./testing/memory_db.ts";

const PHONE = "01712345678";
const SHOP_A = "11111111-1111-4111-8111-111111111111";
const SHOP_B = "22222222-2222-4222-8222-222222222222";

function fakeSms(): SmsSender & { sent: { phone: string; text: string }[] } {
  const sent: { phone: string; text: string }[] = [];
  return {
    sent,
    async send(phone: string, text: string) {
      sent.push({ phone, text });
      return true;
    },
  };
}

async function withRecord() {
  const db = plainDb();
  await db.applyEvent(SHOP_A, "00000000-0000-4000-8000-000000000001", PHONE, "cancelled");
  await db.applyEvent(SHOP_B, "00000000-0000-4000-8000-000000000002", PHONE, "cancelled");
  return db;
}

test("codes are six digits and not all the same", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i += 1) {
    const code = makeCode();
    assert.match(code, /^[0-9]{6}$/);
    seen.add(code);
  }
  assert.ok(seen.size > 150);
  assert.match(smsText("123456", 10), /123456.*10 min/);
});

test("the page says it is not available when no SMS gateway is set up, and touches nothing", async () => {
  const db = await withRecord();
  const result = await startCustomerAppeal({ db, sms: null }, PHONE);
  assert.equal(result.answer.ok, false);
  assert.equal(result.answer.ok === false && result.answer.code, "not_available");
  assert.equal(result.deliver, null);
  assert.equal(db.codes.size, 0);
});

test("a number on record gets an SMS, a number not on record gets nothing, and the two answers are identical", async () => {
  const db = await withRecord();
  const sms = fakeSms();
  const known = await startCustomerAppeal({ db, sms, makeCode: () => "123456" }, "০১৭১২৩৪৫৬৭৮");
  const unknown = await startCustomerAppeal({ db, sms, makeCode: () => "654321" }, "01899999999");
  assert.deepEqual(known.answer, unknown.answer);
  assert.deepEqual(known.answer, { ok: true });
  assert.notEqual(known.deliver, null);
  assert.equal(unknown.deliver, null);
  // Nothing is sent until the caller runs it (after the answer is out).
  assert.equal(sms.sent.length, 0);
  await known.deliver?.();
  assert.deepEqual(sms.sent, [{ phone: "+8801712345678", text: smsText("123456", 10) }]);
});

test("a bad number or a busy day is refused with a plain message", async () => {
  const db = await withRecord();
  const sms = fakeSms();
  for (const bad of ["abc", "", 5, null]) {
    const result = await startCustomerAppeal({ db, sms }, bad);
    assert.equal(result.answer.ok === false && result.answer.code, "invalid_phone");
  }
  db.settings.appealSmsDailyLimit = 1;
  await startCustomerAppeal({ db, sms }, PHONE);
  const busy = await startCustomerAppeal({ db, sms }, "01899999999");
  assert.equal(busy.answer.ok === false && busy.answer.code, "busy");
});

test("the whole flow: code by SMS, then the appeal with that code", async () => {
  const db = await withRecord();
  const sms = fakeSms();
  const started = await startCustomerAppeal({ db, sms, makeCode: () => "482913" }, PHONE);
  await started.deliver?.();
  const code = /EZ Sales AI code: (\d{6})/.exec(sms.sent[0]?.text ?? "")?.[1];
  assert.equal(code, "482913");

  const wrong = await submitCustomerAppeal(db, { phone: PHONE, code: "000000", message: "These were not mine", contact: null });
  assert.equal(wrong.ok === false && wrong.code, "bad_code");
  const done = await submitCustomerAppeal(db, { phone: PHONE, code: "৪৮২৯১৩", message: "  These were not mine  ", contact: " 01800000000 " });
  assert.deepEqual(done, { ok: true });
  assert.equal(db.appeals.length, 1);
  assert.equal(db.appeals[0]?.message, "These were not mine");
  assert.equal(db.appeals[0]?.contact, "01800000000");
  assert.equal(db.appeals[0]?.verified, true);
});

test("an appeal needs a number, a six digit code and a message of sensible length", async () => {
  const db = await withRecord();
  const base = { phone: PHONE, code: "123456", message: "ok", contact: null };
  assert.equal((await submitCustomerAppeal(db, { ...base, phone: "abc" })).ok, false);
  assert.equal((await submitCustomerAppeal(db, { ...base, code: "12" })).ok, false);
  assert.equal((await submitCustomerAppeal(db, { ...base, code: 123456 })).ok, false);
  const empty = await submitCustomerAppeal(db, { ...base, message: "   " });
  assert.equal(empty.ok === false && empty.code, "message");
  assert.equal((await submitCustomerAppeal(db, { ...base, message: "x".repeat(1001) })).ok, false);
  assert.equal((await submitCustomerAppeal(db, { ...base, contact: "c".repeat(201) })).ok, false);
  assert.equal(db.appeals.length, 0);
});

test("a database failure gives a calm message and never a number or a code", async () => {
  const db = await withRecord();
  const broken = { ...db, appealStart: async () => { throw new Error("db down for 01712345678"); }, appealVerify: async () => { throw new Error("db down"); } };
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.join(" "));
  try {
    const start = await startCustomerAppeal({ db: broken as never, sms: fakeSms() }, PHONE);
    assert.equal(start.answer.ok === false && start.answer.code, "error");
    const submit = await submitCustomerAppeal(broken as never, { phone: PHONE, code: "123456", message: "x", contact: null });
    assert.equal(submit.ok === false && submit.code, "error");
  } finally {
    console.error = original;
  }
  const text = logged.join("\n");
  assert.equal(text.includes("1712345678"), false);
  assert.equal(text.includes("123456"), false);
});
