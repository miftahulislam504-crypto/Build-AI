// S3, workstream B (B1, B2): what the AI is told about freshness and variants, a tool that fails or times out says so,
// and an invalid quantity is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { executeTool, newTurnState, type ToolContext } from "./tools.ts";
import { GENJI_ID, makeDb, PANJABI_ID, TEST_ITEMS, TEST_SHOP } from "./testing/fixtures.ts";
import { MemoryDb } from "./testing/memory_db.ts";

const NOW = new Date("2026-11-18T08:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

async function context(db: MemoryDb = makeDb(), config = DEFAULT_AI_CONFIG): Promise<ToolContext> {
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  return { db, shop: TEST_SHOP, conversation, config, embed: async () => null, now: NOW, customerMessage: "hi", customerMessageId: "m1", state: newTurnState({}) };
}

function dbWithAges(panjabiAge: number, genjiAge: number): MemoryDb {
  return new MemoryDb({
    shop: TEST_SHOP,
    items: TEST_ITEMS.map((i) => ({ ...i, stock: i.id === GENJI_ID ? 4 : i.stock, updatedAt: daysAgo(i.id === PANJABI_ID ? panjabiAge : genjiAge) })),
    knowledge: [],
    dailyLimit: 100,
    credits: 0,
  });
}

test("B1 a search result says when the item was last changed and when it was looked up", async () => {
  const ctx = await context(dbWithAges(1, 1));
  const result = await executeTool("search_items", { queries: ["panjabi"] }, ctx);
  assert.equal(result.checked_at, NOW.toISOString());
  const item = (result.results as Array<Record<string, unknown>>)[0];
  assert.equal(item.updated_at, daysAgo(1));
  assert.equal(item.stock_may_be_outdated, undefined);
});

test("B1 a stock number nobody touched for 45 days is marked as possibly out of date", async () => {
  const ctx = await context(dbWithAges(60, 3));
  const result = await executeTool("search_items", { queries: ["panjabi"] }, ctx);
  const item = (result.results as Array<Record<string, unknown>>)[0];
  assert.equal(item.stock_may_be_outdated, true);
  assert.equal(item.stock_age_days, 60);
  assert.match(String(result.note), /stock_may_be_outdated/);
});

test("B1 the warning can be turned off, and an item that does not track stock never gets it", async () => {
  const off = await context(dbWithAges(400, 400), { ...DEFAULT_AI_CONFIG, staleStockDays: 0 });
  const result = await executeTool("search_items", { queries: ["panjabi"] }, off);
  assert.equal((result.results as Array<Record<string, unknown>>)[0].stock_may_be_outdated, undefined);

  const noStock = new MemoryDb({
    shop: TEST_SHOP,
    items: [{ ...TEST_ITEMS[0], stock: null, variants: [], updatedAt: daysAgo(400) }],
    knowledge: [],
    dailyLimit: 100,
    credits: 0,
  });
  const r2 = await executeTool("search_items", { queries: ["panjabi"] }, await context(noStock));
  assert.equal((r2.results as Array<Record<string, unknown>>)[0].stock_may_be_outdated, undefined);
});

test("B1 an item without a change time still works", async () => {
  const result = await executeTool("search_items", { queries: ["panjabi"] }, await context());
  const item = (result.results as Array<Record<string, unknown>>)[0];
  assert.equal(item.updated_at, null);
  assert.equal(item.stock_may_be_outdated, undefined);
});

test("B1 an item with several variants is marked, so the AI asks which one", async () => {
  const result = await executeTool("search_items", { queries: ["panjabi"] }, await context());
  const item = (result.results as Array<Record<string, unknown>>)[0];
  assert.equal(item.choose_variant, true);
  assert.match(String(result.note), /choose_variant/);
  const genji = await executeTool("search_items", { queries: ["গেঞ্জি"] }, await context());
  assert.equal((genji.results as Array<Record<string, unknown>>)[0].choose_variant, undefined);
});

test("B2 a lookup that fails says so: the AI is not left to read it as 'nothing found'", async () => {
  const db = makeDb();
  db.searchItems = async () => {
    throw new Error("connection reset");
  };
  const result = await executeTool("search_items", { queries: ["panjabi"] }, await context(db));
  assert.equal(result.error_kind, "failed");
  assert.equal(result.results, undefined);
  assert.match(String(result.error), /Do not guess/);
});

test("B2 a lookup that hangs is cut off, and says it timed out", async () => {
  const db = makeDb();
  db.searchItems = () => new Promise(() => {});
  const ctx = await context(db, { ...DEFAULT_AI_CONFIG, toolTimeoutMs: 20 });
  const result = await executeTool("search_items", { queries: ["panjabi"] }, ctx);
  assert.equal(result.error_kind, "timeout");
  assert.match(String(result.error), /ask_owner/);
});

test("B2 an unknown tool is an error, not a crash", async () => {
  const result = await executeTool("delete_everything", {}, await context());
  assert.match(String(result.error), /Unknown tool/);
});

test("B2 a quantity that is not a whole number is refused, not cut down", async () => {
  const ctx = await context();
  for (const quantity of [2.5, 0, -1, 1000, "abc"]) {
    const result = await executeTool("update_order_draft", { lines: [{ item_id: GENJI_ID, quantity }] }, ctx);
    assert.ok(Array.isArray(result.errors), `quantity ${quantity} should be refused`);
  }
  const ok = await executeTool("update_order_draft", { lines: [{ item_id: PANJABI_ID, quantity: 2, variant: "M" }] }, ctx);
  assert.equal(ok.errors, undefined);
});

test("B3 the draft is the only place a total comes from: asking for the summary records it", async () => {
  const ctx = await context();
  await executeTool("update_order_draft", { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Rahim", phone: "01712345678", address: "Dhanmondi, Dhaka" }, ctx);
  assert.equal(ctx.state.summaryTotal, null);
  const result = await executeTool("submit_order", { customer_confirmed: false }, ctx);
  assert.equal(result.status, "awaiting_customer_confirmation");
  assert.equal(ctx.state.summaryTotal, 1450 + 60);
  // Changing the draft makes the shown summary out of date.
  await executeTool("update_order_draft", { note: "gift wrap" }, ctx);
  assert.equal(ctx.state.summaryTotal, null);
});
