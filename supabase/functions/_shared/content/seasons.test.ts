import assert from "node:assert/strict";
import { test } from "node:test";
import { activeSeasons, dhakaFixed, fixedFromGregorian, fixedFromIslamic, gregorianFromFixed, islamicFromFixed, type SeasonRow } from "./seasons.ts";
import { SEASONS } from "./testing/fixtures.ts";

const at = (iso: string) => new Date(`${iso}T06:00:00+06:00`);
const keys = (rows: ReturnType<typeof activeSeasons>) => rows.map((r) => r.key);

test("Gregorian day numbers go both ways", () => {
  const f = fixedFromGregorian(2026, 11, 25);
  assert.deepEqual(gregorianFromFixed(f), { year: 2026, month: 11, day: 25 });
  assert.equal(fixedFromGregorian(2026, 12, 1) - fixedFromGregorian(2026, 11, 30), 1);
  // 1 January 2000 is day 730120 in the Calendrical Calculations count.
  assert.equal(fixedFromGregorian(2000, 1, 1), 730120);
});

test("the Islamic calendar matches the known dates of 2026 and 2027 to within the moon's day", () => {
  const near = (hijri: [number, number, number], expected: [number, number, number]) => {
    const got = fixedFromIslamic(...hijri);
    const want = fixedFromGregorian(...expected);
    assert.ok(Math.abs(got - want) <= 1, `${hijri.join("/")}: got ${JSON.stringify(gregorianFromFixed(got))}`);
  };
  near([1447, 9, 1], [2026, 2, 18]); // Ramadan
  near([1447, 10, 1], [2026, 3, 20]); // Eid-ul-Fitr
  near([1447, 12, 10], [2026, 5, 27]); // Eid-ul-Adha
  near([1448, 9, 1], [2027, 2, 8]);
  near([1448, 10, 1], [2027, 3, 10]);
  near([1448, 12, 10], [2027, 5, 17]);
});

test("an Islamic date survives the round trip", () => {
  for (const [y, m, d] of [[1447, 9, 1], [1447, 12, 10], [1448, 1, 1], [1448, 6, 14], [1449, 7, 29]] as const) {
    assert.deepEqual(islamicFromFixed(fixedFromIslamic(y, m, d)), { year: y, month: m, day: d });
  }
});

test("Dhaka's date is the date, even just after midnight there while it is still yesterday in UTC", () => {
  const justAfterMidnight = new Date("2026-11-24T18:30:00Z"); // 00:30 on 25 Nov in Dhaka
  assert.equal(dhakaFixed(justAfterMidnight), fixedFromGregorian(2026, 11, 25));
});

test("late November: only winter is on; Ramadan is months away", () => {
  assert.deepEqual(keys(activeSeasons(SEASONS, at("2026-11-25"))), ["winter"]);
});

test("two weeks before Eid-ul-Adha it is upcoming, on the day it is now, and after the days it is over", () => {
  // Eid-ul-Adha 2026 is about 27 May.
  const before = activeSeasons(SEASONS, at("2026-05-17"));
  assert.equal(before[0]?.key, "eid_ul_adha");
  assert.equal(before[0]?.phase, "upcoming");
  assert.equal(before[0]?.daysUntil, 10);

  const day = activeSeasons(SEASONS, at("2026-05-27"));
  assert.equal(day[0]?.phase, "now");
  assert.equal(day[0]?.daysUntil, 0);

  assert.equal(keys(activeSeasons(SEASONS, at("2026-06-05"))).includes("eid_ul_adha"), false);
});

test("an occasion comes before a long season, and at most two are returned", () => {
  // 20 March 2026: Eid-ul-Fitr is on and summer has just started.
  const list = activeSeasons(SEASONS, at("2026-03-20"), 2);
  assert.deepEqual(keys(list), ["eid_ul_fitr", "summer"]);
  assert.equal(activeSeasons(SEASONS, at("2026-03-20"), 1).length, 1);
});

test("Ramadan lasts its thirty days and starts showing two weeks ahead", () => {
  assert.ok(keys(activeSeasons(SEASONS, at("2026-02-10"), 4)).includes("ramadan"));
  assert.equal(keys(activeSeasons(SEASONS, at("2026-01-10"), 4)).includes("ramadan"), false);
  assert.ok(keys(activeSeasons(SEASONS, at("2026-03-15"), 4)).includes("ramadan"));
});

test("a fixed date comes round every year", () => {
  assert.equal(activeSeasons(SEASONS, at("2027-04-10"))[0]?.key, "pohela_boishakh");
  assert.equal(activeSeasons(SEASONS, at("2027-04-14"))[0]?.phase, "now");
});

test("a range that wraps the new year is on in December and in January", () => {
  assert.equal(keys(activeSeasons(SEASONS, at("2026-12-20"))).includes("winter"), true);
  assert.equal(keys(activeSeasons(SEASONS, at("2027-01-20"))).includes("winter"), true);
  assert.equal(keys(activeSeasons(SEASONS, at("2027-02-20"))).includes("winter"), false);
});

test("the moon adjustment moves an occasion by a day", () => {
  const eid = SEASONS.find((s) => s.key === "eid_ul_fitr") as SeasonRow;
  const plusOne = { ...eid, dateAdjustDays: 1 };
  // 20 March 2026 is day one by the tables. With +1 it is still a day away.
  assert.equal(activeSeasons([eid], at("2026-03-20"))[0]?.phase, "now");
  const moved = activeSeasons([plusOne], at("2026-03-20"))[0];
  assert.equal(moved?.phase, "upcoming");
  assert.equal(moved?.daysUntil, 1);
});

test("an inactive season is never returned", () => {
  const off = SEASONS.map((s) => ({ ...s, active: false }));
  assert.deepEqual(activeSeasons(off, at("2026-12-20")), []);
});
