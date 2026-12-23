import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_WHATSAPP_CONFIG as DEFAULTS, META_POLICY, metaPolicyReviewDue, quarterStart } from "./config.ts";

// ---- S3, C4: the record of which Meta rules the numbers were checked against ----

test("C4 the defaults match what was verified against Meta's page", () => {
  assert.equal(DEFAULTS.freeServiceMessages, 1000);
  assert.ok(DEFAULTS.fepWindowHours <= 24 * 7, "never longer than Meta's 7 days");
  assert.match(META_POLICY.verifiedOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(META_POLICY.source, /^https:\/\/developers\.facebook\.com\//);
});

test("C4 a quarter starts on 1 January, 1 April, 1 July and 1 October", () => {
  assert.equal(quarterStart(new Date("2026-12-19T10:00:00Z")), "2026-10-01");
  assert.equal(quarterStart(new Date("2027-01-01T00:00:00Z")), "2027-01-01");
  assert.equal(quarterStart(new Date("2027-03-31T23:59:59Z")), "2027-01-01");
  assert.equal(quarterStart(new Date("2027-04-01T00:00:00Z")), "2027-04-01");
  assert.equal(quarterStart(new Date("2027-08-15T00:00:00Z")), "2027-07-01");
});

test("C4 a review is due when the check is from an earlier quarter", () => {
  assert.equal(metaPolicyReviewDue(new Date("2026-12-31T00:00:00Z"), "2026-12-19"), false);
  assert.equal(metaPolicyReviewDue(new Date("2027-01-01T00:00:00Z"), "2026-12-19"), true);
  assert.equal(metaPolicyReviewDue(new Date("2026-10-01T00:00:00Z"), "2026-10-01"), false);
  assert.equal(metaPolicyReviewDue(new Date("2026-12-19T00:00:00Z"), "2026-09-30"), true);
});
