import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPhoneForOwner, levelOf, lookupsLeft, networkRiskFor, submitAppeal } from "./service.ts";
import { plainDb } from "./testing/memory_db.ts";
import type { FraudDb } from "./types.ts";

const PHONE = "01712345678";
const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

async function seeded(): Promise<ReturnType<typeof plainDb>> {
  const db = plainDb();
  await db.applyEvent(OTHER, "00000000-0000-4000-8000-000000000001", PHONE, "delivered");
  await db.applyEvent(OTHER, "00000000-0000-4000-8000-000000000002", PHONE, "cancelled");
  await db.applyEvent(OTHER, "00000000-0000-4000-8000-000000000003", PHONE, "cancelled");
  return db;
}

test("a check answers with numbers, the flag and the lookups left, and nothing else", async () => {
  const db = await seeded();
  const answer = await checkPhoneForOwner(db, SHOP, "০১৭১২-৩৪৫৬৭৮");
  assert.equal(answer.ok, true);
  if (!answer.ok) return;
  assert.deepEqual(Object.keys(answer.check).sort(), ["cancelled", "delivered", "flagged", "level", "lookups_left", "lookups_limit", "phone", "returned"]);
  assert.equal(answer.check.phone, "+8801712345678");
  assert.equal(answer.check.delivered, 1);
  assert.equal(answer.check.cancelled, 2);
  assert.equal(answer.check.flagged, true);
  assert.equal(answer.check.level, "flagged");
  assert.equal(answer.check.lookups_left, 29);
  // Neither the other shop nor an order shows anywhere in the answer.
  const text = JSON.stringify(answer);
  assert.equal(text.includes(OTHER), false);
  assert.equal(text.includes("00000000-0000"), false);
});

test("a number nobody has reported is unknown, not clean", async () => {
  const db = plainDb();
  const answer = await checkPhoneForOwner(db, SHOP, "01899999999");
  assert.equal(answer.ok && answer.check.level, "unknown");
  assert.equal(levelOf({ delivered: 2, cancelled: 0, returned: 0, flagged: false }), "history");
});

test("a bad number is refused without using a lookup", async () => {
  const db = plainDb();
  for (const bad of ["12345", "", "01212345678", 5, null, undefined]) {
    const answer = await checkPhoneForOwner(db, SHOP, bad);
    assert.equal(answer.ok, false);
  }
  assert.equal((await lookupsLeft(db, SHOP)).left, 30);
});

test("the daily limit stops manual checks and says so", async () => {
  const db = await seeded();
  db.settings.lookupDailyLimit = 2;
  assert.equal((await checkPhoneForOwner(db, SHOP, PHONE)).ok, true);
  assert.equal((await checkPhoneForOwner(db, SHOP, PHONE)).ok, true);
  const third = await checkPhoneForOwner(db, SHOP, PHONE);
  assert.equal(third.ok, false);
  if (third.ok) return;
  assert.match(third.error, /all 2 lookups/);
  // The refused check gave away nothing.
  assert.equal(third.error.includes("cancel"), false);
  assert.deepEqual(await lookupsLeft(db, SHOP), { left: 0, limit: 2 });
});

test("without the hash key the network says it is not set up and uses no lookup", async () => {
  const db = await seeded();
  db.keyPresent = false;
  const answer = await checkPhoneForOwner(db, SHOP, PHONE);
  assert.equal(answer.ok, false);
  assert.equal((await lookupsLeft(db, SHOP)).left, 30);
});

test("the AI's order check returns only numbers and never uses a manual lookup", async () => {
  const db = await seeded();
  const risk = await networkRiskFor(db, "+8801712345678");
  assert.deepEqual(risk, { flagged: true, delivered: 1, cancelled: 2, returned: 0 });
  assert.equal((await lookupsLeft(db, SHOP)).left, 30);
});

test("the AI's order check fails open: no network, bad number or a database error gives null", async () => {
  const db = await seeded();
  assert.equal(await networkRiskFor(db, "12345"), null);
  db.keyPresent = false;
  assert.equal(await networkRiskFor(db, PHONE), null);
  const broken: FraudDb = {
    ...db,
    check: async () => {
      throw new Error("database down");
    },
    consumeLookup: db.consumeLookup.bind(db),
    lookupStatus: db.lookupStatus.bind(db),
    submitAppeal: db.submitAppeal.bind(db),
    appealStart: db.appealStart.bind(db),
    appealVerify: db.appealVerify.bind(db),
  };
  assert.equal(await networkRiskFor(broken, PHONE), null);
});

test("an appeal needs a valid number and a message, and keeps only a hash", async () => {
  const db = plainDb();
  assert.equal((await submitAppeal(db, SHOP, { phone: "abc", message: "x", contact: null })).ok, false);
  assert.equal((await submitAppeal(db, SHOP, { phone: PHONE, message: "   ", contact: null })).ok, false);
  assert.equal((await submitAppeal(db, SHOP, { phone: PHONE, message: "x".repeat(1001), contact: null })).ok, false);
  assert.equal((await submitAppeal(db, SHOP, { phone: PHONE, message: "ok", contact: "c".repeat(201) })).ok, false);
  assert.equal(db.appeals.length, 0);

  const done = await submitAppeal(db, SHOP, { phone: PHONE, message: "  The customer says these were not theirs.  ", contact: "  01800000000 " });
  assert.deepEqual(done, { ok: true });
  assert.equal(db.appeals.length, 1);
  assert.equal(db.appeals[0]?.message, "The customer says these were not theirs.");
  assert.equal(db.appeals[0]?.contact, "01800000000");
  assert.match(db.appeals[0]?.phoneHash ?? "", /^[0-9a-f]{64}$/);
});

test("too many appeals in a day are refused kindly", async () => {
  const db = plainDb();
  db.settings.appealDailyLimit = 1;
  assert.equal((await submitAppeal(db, SHOP, { phone: PHONE, message: "one", contact: null })).ok, true);
  const second = await submitAppeal(db, SHOP, { phone: PHONE, message: "two", contact: null });
  assert.equal(second.ok, false);
  if (!second.ok) assert.match(second.error, /Try again tomorrow/);
});
