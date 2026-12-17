import test from "node:test";
import assert from "node:assert/strict";
import { assessRisk, buildLines, buildSummary, computeTotals, missingFields, reviewReasonText } from "./order.ts";
import type { ItemRecord } from "./types.ts";

function item(over: Partial<ItemRecord>): ItemRecord {
  return {
    id: "i1",
    name: "Cotton Panjabi",
    type: "product",
    category: null,
    description: null,
    price: 1450,
    stock: 5,
    variants: [],
    attributes: {},
    hasImages: false,
    ...over,
  };
}

test("buildLines prices lines from the item record", () => {
  const result = buildLines([{ itemId: "i1", quantity: 2 }], [item({})]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.lines, [{ itemId: "i1", name: "Cotton Panjabi", variant: null, quantity: 2, unitPrice: 1450 }]);
});

test("buildLines asks for a variant when the item has them", () => {
  const withVariants = item({ variants: [{ name: "M", stock: 2 }, { name: "L", price: 1500, stock: 3 }] });
  const missing = buildLines([{ itemId: "i1", quantity: 1 }], [withVariants]);
  assert.match(missing.errors[0], /which variant/);
  const wrong = buildLines([{ itemId: "i1", quantity: 1, variant: "XL" }], [withVariants]);
  assert.match(wrong.errors[0], /not an option/);
  const ok = buildLines([{ itemId: "i1", quantity: 2, variant: "l" }], [withVariants]);
  assert.equal(ok.lines[0].variant, "L");
  assert.equal(ok.lines[0].unitPrice, 1500);
});

test("buildLines checks stock and quantity", () => {
  assert.match(buildLines([{ itemId: "i1", quantity: 9 }], [item({})]).errors[0], /only 5 available/);
  assert.match(buildLines([{ itemId: "i1", quantity: 1 }], [item({ stock: 0 })]).errors[0], /out of stock/);
  assert.match(buildLines([{ itemId: "i1", quantity: 0 }], [item({})]).errors[0], /quantity/);
  assert.equal(buildLines([{ itemId: "i1", quantity: 3 }], [item({ stock: null })]).lines.length, 1);
});

test("buildLines rejects unknown items and items without a price", () => {
  assert.match(buildLines([{ itemId: "nope", quantity: 1 }], [item({})]).errors[0], /not found/);
  assert.match(buildLines([{ itemId: "i1", quantity: 1 }], [item({ price: null })]).errors[0], /no price/);
});

test("buildLines merges the same item twice", () => {
  const result = buildLines([{ itemId: "i1", quantity: 1 }, { itemId: "i1", quantity: 2 }], [item({})]);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].quantity, 3);
});

test("computeTotals adds delivery only when there are lines", () => {
  const lines = [{ itemId: "i1", name: "A", variant: null, quantity: 2, unitPrice: 1450 }];
  assert.deepEqual(computeTotals(lines, 60), { subtotal: 2900, deliveryCharge: 60, total: 2960 });
  assert.deepEqual(computeTotals([], 60), { subtotal: 0, deliveryCharge: 0, total: 0 });
});

test("missingFields follows the shop's order fields", () => {
  assert.deepEqual(missingFields({}, ["name", "phone", "address"]), ["items", "name", "phone", "address"]);
  const draft = {
    lines: [{ itemId: "i1", name: "A", variant: null, quantity: 1, unitPrice: 10 }],
    customer: { name: "Rahim", phone: "01712345678", address: "House 4, Road 2, Mirpur, Dhaka" },
  };
  assert.deepEqual(missingFields(draft, ["name", "phone", "address"]), []);
  assert.deepEqual(missingFields(draft, ["name", "phone", "address", "size"]), ["size"]);
  assert.deepEqual(missingFields({ ...draft, extra: { size: "M" } }, ["name", "phone", "address", "size"]), []);
});

test("a bad phone is missing until the customer insists on it", () => {
  const base = {
    lines: [{ itemId: "i1", name: "A", variant: null, quantity: 1, unitPrice: 10 }],
    customer: { name: "Rahim", phone: "12345", address: "House 4, Road 2, Mirpur" },
  };
  assert.deepEqual(missingFields(base, ["name", "phone", "address"]), ["phone"]);
  const insisted = { ...base, customer: { ...base.customer, phoneInsisted: true } };
  assert.deepEqual(missingFields(insisted, ["name", "phone", "address"]), []);
});

test("assessRisk collects reasons", () => {
  assert.deepEqual(
    assessRisk({ phoneValid: true, recentOrderCount: 0, repeatThreshold: 3, duplicate: false, advanceClaimed: false }),
    [],
  );
  assert.deepEqual(
    assessRisk({ phoneValid: false, recentOrderCount: 2, repeatThreshold: 3, duplicate: true, advanceClaimed: true }),
    ["phone_invalid", "repeat_orders", "duplicate_order", "advance_paid_claimed"],
  );
  assert.match(reviewReasonText(["phone_invalid"]), /phone number/);
});

test("assessRisk: a customer the owner marked with a caution goes to review", () => {
  const base = { phoneValid: true, recentOrderCount: 0, repeatThreshold: 3, duplicate: false, advanceClaimed: false };
  assert.deepEqual(assessRisk({ ...base, cautionMarked: true }), ["caution_marked"]);
  assert.deepEqual(assessRisk({ ...base, cautionMarked: false }), []);
  assert.match(reviewReasonText(["caution_marked"]), /caution/);
});

test("buildSummary lists lines with totals", () => {
  const summary = buildSummary(
    { lines: [{ itemId: "i1", name: "A", variant: "M", quantity: 2, unitPrice: 100 }], customer: { name: "Rahim" } },
    60,
  );
  assert.equal(summary.total, 260);
  assert.equal(summary.lines[0].line_total, 200);
  assert.equal(summary.customer_name, "Rahim");
});

test("assessRisk: a number the fraud network flags goes to review", () => {
  const base = { phoneValid: true, recentOrderCount: 0, repeatThreshold: 3, duplicate: false, advanceClaimed: false };
  assert.deepEqual(assessRisk({ ...base, networkFlagged: true }), ["network_flagged"]);
  assert.deepEqual(assessRisk({ ...base, networkFlagged: false }), []);
  assert.deepEqual(assessRisk({ ...base }), []);
  assert.match(reviewReasonText(["network_flagged"]), /Other EZ Sales AI shops/);
});
