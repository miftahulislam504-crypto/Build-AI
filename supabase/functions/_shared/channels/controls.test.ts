import assert from "node:assert/strict";
import { test } from "node:test";
import {
  channelBlockReason,
  endOfDhakaDay,
  isNight,
  isPaused,
  isWithinSchedule,
  parseSettingsPatch,
  pauseFromOption,
  validateSchedule,
} from "./controls.ts";

// Dhaka is UTC+6. 2026-11-18 is a Wednesday (day 3).
const dhaka = (iso: string) => new Date(`${iso}+06:00`);

test("pause: until resumed, timed pause and expiry", () => {
  const now = dhaka("2026-11-18T12:00:00");
  assert.equal(isPaused({ paused: false, pauseUntil: null }, now), false);
  assert.equal(isPaused({ paused: true, pauseUntil: null }, now), true);
  assert.equal(isPaused({ paused: false, pauseUntil: dhaka("2026-11-18T13:00:00").toISOString() }, now), true);
  assert.equal(isPaused({ paused: false, pauseUntil: dhaka("2026-11-18T11:59:00").toISOString() }, now), false);
});

test("pause options: 1h, 3h, today (to Dhaka midnight), until resumed, resume", () => {
  const now = dhaka("2026-11-18T22:30:00");
  assert.equal(pauseFromOption("1h", now).pauseUntil, dhaka("2026-11-18T23:30:00").toISOString());
  assert.equal(pauseFromOption("3h", now).pauseUntil, dhaka("2026-11-19T01:30:00").toISOString());
  assert.equal(pauseFromOption("today", now).pauseUntil, dhaka("2026-11-19T00:00:00").toISOString());
  assert.deepEqual(pauseFromOption("until_resumed", now), { paused: true, pauseUntil: null });
  assert.deepEqual(pauseFromOption("resume", now), { paused: false, pauseUntil: null });
});

test("endOfDhakaDay: early morning in Dhaka is still the previous UTC day", () => {
  assert.equal(endOfDhakaDay(dhaka("2026-11-18T01:00:00")), dhaka("2026-11-19T00:00:00").toISOString());
  assert.equal(endOfDhakaDay(dhaka("2026-12-31T23:59:00")), dhaka("2027-01-01T00:00:00").toISOString());
});

test("schedule: null is always on; windows use Dhaka weekday and time; end is exclusive", () => {
  const wed = [{ day: 3, from: "09:00", to: "21:00" }];
  assert.equal(isWithinSchedule(null, dhaka("2026-11-18T03:00:00")), true);
  assert.equal(isWithinSchedule(wed, dhaka("2026-11-18T09:00:00")), true);
  assert.equal(isWithinSchedule(wed, dhaka("2026-11-18T08:59:00")), false);
  assert.equal(isWithinSchedule(wed, dhaka("2026-11-18T20:59:00")), true);
  assert.equal(isWithinSchedule(wed, dhaka("2026-11-18T21:00:00")), false);
  assert.equal(isWithinSchedule(wed, dhaka("2026-11-19T12:00:00")), false); // Thursday
});

test("schedule uses the Dhaka day, not the UTC day", () => {
  // 01:00 Thursday in Dhaka is still Wednesday 19:00 UTC.
  const thu = [{ day: 4, from: "00:30", to: "02:00" }];
  assert.equal(isWithinSchedule(thu, dhaka("2026-11-19T01:00:00")), true);
});

test("night rule wraps midnight: 22:00 to 08:00", () => {
  assert.equal(isNight(dhaka("2026-11-18T21:59:00"), 22, 8), false);
  assert.equal(isNight(dhaka("2026-11-18T22:00:00"), 22, 8), true);
  assert.equal(isNight(dhaka("2026-11-19T03:00:00"), 22, 8), true);
  assert.equal(isNight(dhaka("2026-11-19T07:59:00"), 22, 8), true);
  assert.equal(isNight(dhaka("2026-11-19T08:00:00"), 22, 8), false);
  assert.equal(isNight(dhaka("2026-11-19T12:00:00"), 22, 22), false);
});

test("validateSchedule", () => {
  assert.deepEqual(validateSchedule(null), { ok: true, value: null });
  assert.equal(validateSchedule([]).ok, false);
  assert.equal(validateSchedule("x").ok, false);
  assert.equal(validateSchedule([{ day: 7, from: "09:00", to: "10:00" }]).ok, false);
  assert.equal(validateSchedule([{ day: 1, from: "9:00", to: "10:00" }]).ok, false);
  assert.equal(validateSchedule([{ day: 1, from: "10:00", to: "10:00" }]).ok, false);
  assert.equal(validateSchedule([{ day: 1, from: "22:00", to: "06:00" }]).ok, false);
  assert.equal(validateSchedule(Array.from({ length: 29 }, () => ({ day: 1, from: "01:00", to: "02:00" }))).ok, false);
  const ok = validateSchedule([{ day: 1, from: "09:00", to: "21:00", extra: "ignored" }]);
  assert.deepEqual(ok, { ok: true, value: [{ day: 1, from: "09:00", to: "21:00" }] });
});

test("settings patch: valid pieces, unknown pause option, ranges, empty", () => {
  const now = dhaka("2026-11-18T12:00:00");
  const ok = parseSettingsPatch({ pause: "1h", silence_minutes: 45, reminder_delay_minutes: 60 }, now);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.paused, false);
    assert.equal(ok.value.pause_until, dhaka("2026-11-18T13:00:00").toISOString());
    assert.equal(ok.value.silence_minutes, 45);
    assert.equal(ok.value.reminder_delay_minutes, 60);
  }
  const off = parseSettingsPatch({ reminder_delay_minutes: null }, now);
  assert.deepEqual(off, { ok: true, value: { reminder_delay_minutes: null } });
  assert.equal(parseSettingsPatch({ pause: "forever" }, now).ok, false);
  assert.equal(parseSettingsPatch({ silence_minutes: 0 }, now).ok, false);
  assert.equal(parseSettingsPatch({ silence_minutes: 2000 }, now).ok, false);
  assert.equal(parseSettingsPatch({ silence_minutes: 1.5 }, now).ok, false);
  assert.equal(parseSettingsPatch({ reminder_delay_minutes: 5 }, now).ok, false);
  assert.equal(parseSettingsPatch({ reminder_delay_minutes: 999 }, now).ok, false);
  assert.equal(parseSettingsPatch({}, now).ok, false);
  assert.equal(parseSettingsPatch({ paused: true, status: "connected" }, now).ok, false, "unknown keys are not accepted");
});

test("channelBlockReason: order of reasons", () => {
  const now = dhaka("2026-11-18T12:00:00");
  const base = { status: "connected", paused: false, pauseUntil: null, schedule: null };
  assert.equal(channelBlockReason(base, now), null);
  assert.equal(channelBlockReason({ ...base, status: "needs_reconnect" }, now), "not_connected");
  assert.equal(channelBlockReason({ ...base, status: "disconnected" }, now), "not_connected");
  assert.equal(channelBlockReason({ ...base, paused: true }, now), "paused");
  assert.equal(channelBlockReason({ ...base, schedule: [{ day: 4, from: "09:00", to: "10:00" }] }, now), "outside_schedule");
});
