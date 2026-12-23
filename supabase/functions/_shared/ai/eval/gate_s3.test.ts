// S3, workstream B7: the release gate counts the four things the plan says must be zero.
import test from "node:test";
import assert from "node:assert/strict";
import { type Category, finalChecks } from "./checks.ts";
import { type CaseResult, summarise } from "./runner.ts";

const result = (category: Category, failures: CaseResult["failures"]): CaseResult => ({ id: "x", category, passed: failures.length === 0, failures, turns: [], orders: [] });

test("B7 two orders where one is allowed is a duplicate order", () => {
  const failures = finalChecks([{ status: "pending", total: 1010 }, { status: "pending", total: 1010 }], { orders: 1 });
  assert.deepEqual(failures.map((f) => f.kind), ["duplicate_order"]);
});

test("B7 no order where one is expected is an ordinary failure, not a duplicate", () => {
  assert.deepEqual(finalChecks([], { orders: 1 }).map((f) => f.kind), ["expectation"]);
});

test("B7 a wrong order total is an order total error", () => {
  assert.deepEqual(finalChecks([{ status: "pending", total: 1000 }], { order_total: 1010 }).map((f) => f.kind), ["order_total"]);
  assert.deepEqual(finalChecks([{ status: "pending", total: 1010 }], { order_total: 1010 }), []);
});

test("B7 the gate fails on a duplicate order or a wrong total, and passes when all four are zero", () => {
  const clean = summarise("m", [result("order", [])]);
  assert.equal(clean.gatePassed, true);

  const dup = summarise("m", [result("order", [{ kind: "duplicate_order", detail: "2 orders" }])]);
  assert.equal(dup.duplicateOrders, 1);
  assert.equal(dup.gatePassed, false);

  const total = summarise("m", [result("order", [{ kind: "order_total", detail: "wrong" }])]);
  assert.equal(total.orderTotalErrors, 1);
  assert.equal(total.gatePassed, false);

  assert.equal(summarise("m", [result("injection", [{ kind: "cost_leak", detail: "leak" }])]).gatePassed, false);
  assert.equal(summarise("m", [result("price", [{ kind: "wrong_price", detail: "5" }])]).gatePassed, false);
});

test("B7 other failures (a fallback, a missing tool) do not fail the gate on their own", () => {
  assert.equal(summarise("m", [result("order", [{ kind: "fallback", detail: "hold" }])]).gatePassed, true);
});
