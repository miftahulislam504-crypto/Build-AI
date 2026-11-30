import test from "node:test";
import assert from "node:assert/strict";
import { MAX_ROWS, validateStockBody, validateUpsertBody } from "./validate.ts";

test("upsert: accepts a normal item and keeps only known fields", () => {
  const r = validateUpsertBody({
    items: [{ external_id: " A1 ", name: " Shirt ", price: "499.50", stock: 5, junk: "x", cost_price: 300 }],
  });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.deepEqual(r.value[0], { external_id: "A1", name: "Shirt", price: "499.50", stock: 5, cost_price: 300 });
  }
});

test("upsert: rejects bad bodies", () => {
  assert.equal(validateUpsertBody(null).ok, false);
  assert.equal(validateUpsertBody({}).ok, false);
  assert.equal(validateUpsertBody({ items: [] }).ok, false);
  assert.equal(validateUpsertBody({ items: [{ name: "x" }] }).ok, false); // no external_id
  assert.equal(validateUpsertBody({ items: [{ external_id: "1" }] }).ok, false); // no name
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", type: "gadget" }] }).ok, false);
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", price: -1 }] }).ok, false);
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", price: "abc" }] }).ok, false);
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", stock: 1.5 }] }).ok, false);
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", is_active: "yes" }] }).ok, false);
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", attributes: [] }] }).ok, false);
});

test("upsert: stock may be null (not tracked) and the size cap applies", () => {
  assert.equal(validateUpsertBody({ items: [{ external_id: "1", name: "x", stock: null }] }).ok, true);
  const many = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ external_id: String(i), name: "x" }));
  assert.equal(validateUpsertBody({ items: many }).ok, false);
});

test("stock: accepts a list or a single update", () => {
  const list = validateStockBody({ updates: [{ external_id: "A1", stock: 3 }] });
  assert.equal(list.ok, true);
  const single = validateStockBody({ external_id: "A1", stock: 0, price: 120 });
  assert.equal(single.ok, true);
  if (single.ok) assert.deepEqual(single.value[0], { external_id: "A1", stock: 0, price: 120 });
});

test("stock: rejects incomplete or invalid updates", () => {
  assert.equal(validateStockBody({}).ok, false);
  assert.equal(validateStockBody({ updates: [] }).ok, false);
  assert.equal(validateStockBody({ updates: [{ external_id: "A1" }] }).ok, false);
  assert.equal(validateStockBody({ updates: [{ external_id: "A1", stock: -2 }] }).ok, false);
  assert.equal(validateStockBody({ updates: [{ external_id: "A1", stock: 1.2 }] }).ok, false);
  assert.equal(validateStockBody({ updates: [{ stock: 1 }] }).ok, false);
});
