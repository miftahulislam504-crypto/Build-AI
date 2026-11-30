import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNTED_FROM, reportedOutcome } from "./rules.ts";

test("a delivered order counts from confirmed, booked and in transit", () => {
  assert.equal(reportedOutcome("confirmed", "delivered", "manual"), "delivered");
  assert.equal(reportedOutcome("booked", "delivered", "messenger"), "delivered");
  assert.equal(reportedOutcome("in_transit", "delivered", "whatsapp"), "delivered");
  assert.equal(reportedOutcome("pending", "delivered", "manual"), null);
});

test("a cancelled order counts from every step before delivery, booking or not", () => {
  assert.equal(reportedOutcome("booked", "cancelled", "manual"), "cancelled");
  assert.equal(reportedOutcome("in_transit", "cancelled", "manual"), "cancelled");
  // Decided 25 Nov 2026: an owner's cancel or reject before booking counts too.
  assert.equal(reportedOutcome("needs_review", "cancelled", "messenger"), "cancelled");
  assert.equal(reportedOutcome("pending", "cancelled", "messenger"), "cancelled");
  assert.equal(reportedOutcome("confirmed", "cancelled", "messenger"), "cancelled");
  // A draft was never an order.
  assert.equal(reportedOutcome("draft", "cancelled", "messenger"), null);
});

test("a returned order counts from booked, in transit and delivered", () => {
  assert.equal(reportedOutcome("booked", "returned", "manual"), "returned");
  assert.equal(reportedOutcome("in_transit", "returned", "manual"), "returned");
  assert.equal(reportedOutcome("delivered", "returned", "manual"), "returned");
  assert.equal(reportedOutcome("confirmed", "returned", "manual"), null);
});

test("test chat orders and other moves never count", () => {
  assert.equal(reportedOutcome("booked", "cancelled", "playground"), null);
  assert.equal(reportedOutcome("confirmed", "delivered", "playground"), null);
  assert.equal(reportedOutcome("pending", "confirmed", "manual"), null);
  assert.equal(reportedOutcome("confirmed", "booked", "manual"), null);
});

test("every counted origin is a real order status", () => {
  const statuses = new Set(["draft", "needs_review", "pending", "confirmed", "booked", "in_transit", "delivered", "cancelled", "returned"]);
  for (const origins of Object.values(COUNTED_FROM)) for (const from of origins) assert.ok(statuses.has(from), from);
});
