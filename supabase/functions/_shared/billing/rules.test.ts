import assert from "node:assert/strict";
import { test } from "node:test";
import { nextPlanEnd, normalizeBkashNumber, normalizeSender, normalizeTrxId, planState, stopsAt } from "./rules.ts";

test("a TrxID is trimmed, made capital and must be 8 to 12 letters and digits", () => {
  assert.equal(normalizeTrxId(" 9g4hab12cd "), "9G4HAB12CD");
  assert.equal(normalizeTrxId("9G4H AB12 CD"), "9G4HAB12CD");
  assert.equal(normalizeTrxId("SHORT"), null);
  assert.equal(normalizeTrxId("9G4HAB12CD99999"), null);
  assert.equal(normalizeTrxId("9G4HAB12C!"), null);
  assert.equal(normalizeTrxId(undefined), null);
});

test("the sender number is normalized to +8801XXXXXXXXX", () => {
  assert.equal(normalizeSender("01711-223344"), "+8801711223344");
  assert.equal(normalizeSender("8801711223344"), "+8801711223344");
  assert.equal(normalizeSender("12345"), null);
  assert.equal(normalizeBkashNumber("+8801711223344"), "01711223344");
  assert.equal(normalizeBkashNumber("nope"), null);
});

test("the same running plan adds days to its end date; anything else starts now", () => {
  const now = new Date("2026-11-28T00:00:00Z");
  const running = { planId: "growth", expiresAt: "2026-12-10T00:00:00Z" };
  assert.equal(nextPlanEnd(now, running, "growth", 30).toISOString(), "2027-01-09T00:00:00.000Z");
  assert.equal(nextPlanEnd(now, running, "pro", 30).toISOString(), "2026-12-28T00:00:00.000Z");
  assert.equal(nextPlanEnd(now, { planId: "growth", expiresAt: "2026-11-01T00:00:00Z" }, "growth", 30).toISOString(), "2026-12-28T00:00:00.000Z");
  assert.equal(nextPlanEnd(now, { planId: null, expiresAt: null }, "growth", 30).toISOString(), "2026-12-28T00:00:00.000Z");
  // A plan given by hand before billing existed has no end date: buying it starts now.
  assert.equal(nextPlanEnd(now, { planId: "growth", expiresAt: null }, "growth", 30).toISOString(), "2026-12-28T00:00:00.000Z");
});

test("the AI stops at the end date plus the grace days; no end date means never", () => {
  assert.equal(stopsAt("2026-12-01T00:00:00Z", 2)?.toISOString(), "2026-12-03T00:00:00.000Z");
  assert.equal(stopsAt(null, 2), null);
});

test("plan state tells the owner what to expect", () => {
  const now = new Date("2026-11-28T00:00:00Z");
  const settings = { graceDays: 2, remindDays: 3 };
  assert.equal(planState({ planId: null, planExpiresAt: null }, settings, now), "none");
  assert.equal(planState({ planId: "growth", planExpiresAt: null }, settings, now), "active");
  assert.equal(planState({ planId: "growth", planExpiresAt: "2026-12-20T00:00:00Z" }, settings, now), "active");
  assert.equal(planState({ planId: "growth", planExpiresAt: "2026-11-30T00:00:00Z" }, settings, now), "ending_soon");
  assert.equal(planState({ planId: "growth", planExpiresAt: "2026-11-27T00:00:00Z" }, settings, now), "grace");
});
