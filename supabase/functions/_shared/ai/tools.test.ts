import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { executeTool, newTurnState, type ToolContext } from "./tools.ts";
import { makeDb, PANJABI_ID, TEST_SHOP } from "./testing/fixtures.ts";
import type { MemoryDb } from "./testing/memory_db.ts";

async function context(orderFields: string[]): Promise<ToolContext> {
  const db = makeDb({ shop: { orderFields } });
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  return {
    db,
    shop: { ...TEST_SHOP, orderFields },
    conversation,
    config: DEFAULT_AI_CONFIG,
    embed: async () => null,
    now: new Date("2026-11-18T08:00:00Z"),
    customerMessage: "hi",
    customerMessageId: "m1",
    state: newTurnState({}),
  };
}

test("extra order fields can be sent as name/value pairs or as an object", async () => {
  const ctx = await context(["name", "phone", "address", "size"]);
  await executeTool("update_order_draft", { extra: [{ name: "size", value: "M" }] }, ctx);
  assert.deepEqual(ctx.state.draft.extra, { size: "M" });

  const ctx2 = await context(["name", "phone", "address", "colour"]);
  await executeTool("update_order_draft", { extra: { colour: "white" } }, ctx2);
  assert.deepEqual(ctx2.state.draft.extra, { colour: "white" });
});

test("the order draft reports what is missing, including extra fields", async () => {
  const ctx = await context(["name", "phone", "address", "size"]);
  const result = await executeTool(
    "update_order_draft",
    { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Rahim" },
    ctx,
  );
  assert.deepEqual(result.missing_fields, ["phone", "address", "size"]);
  assert.equal(result.ready_to_submit, false);
});

test("a bad line keeps the earlier lines and explains the problem", async () => {
  const ctx = await context(["name", "phone", "address"]);
  await executeTool("update_order_draft", { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }] }, ctx);
  const result = await executeTool("update_order_draft", { lines: [{ item_id: PANJABI_ID, quantity: 9, variant: "M" }] }, ctx);
  assert.match(String((result.errors as string[])[0]), /only 2 available/);
  assert.equal(ctx.state.draft.lines?.[0].quantity, 1);
});

test("unknown tools and bad arguments come back as errors, not exceptions", async () => {
  const ctx = await context(["name", "phone", "address"]);
  assert.match(String((await executeTool("nope", {}, ctx)).error), /Unknown tool/);
  assert.ok((await executeTool("search_items", {}, ctx)).error);
  assert.ok((await executeTool("get_knowledge", { question: "  " }, ctx)).error);
  assert.ok((await executeTool("ask_owner", { reason: "other" }, ctx)).error);
  assert.ok((await executeTool("submit_order", { customer_confirmed: true }, ctx)).error);
});

test("ask_owner does not repeat itself and stops at three open questions", async () => {
  const ctx = await context(["name", "phone", "address"]);
  const first = await executeTool("ask_owner", { reason: "unknown_info", question: "Q one" }, ctx);
  const again = await executeTool("ask_owner", { reason: "unknown_info", question: "q one" }, ctx);
  assert.equal(first.queued, true);
  assert.equal(again.queued, true);
  assert.equal(ctx.state.ownerQuestions.length, 1);
  await executeTool("ask_owner", { reason: "other", question: "Q two" }, ctx);
  await executeTool("ask_owner", { reason: "other", question: "Q three" }, ctx);
  const fourth = await executeTool("ask_owner", { reason: "other", question: "Q four" }, ctx);
  assert.equal(fourth.queued, false);
});

test("check_phone_risk", async () => {
  const ctx = await context(["name", "phone", "address"]);
  assert.deepEqual(await executeTool("check_phone_risk", { phone: "12345" }, ctx), { valid: false, risk: "review", reasons: ["phone_invalid"] });
  const ok = await executeTool("check_phone_risk", { phone: "01712345678" }, ctx);
  assert.equal(ok.risk, "low");
  assert.equal(ok.normalized, "+8801712345678");
});

test("tool results never contain a cost field", async () => {
  const ctx = await context(["name", "phone", "address"]);
  const result = await executeTool("search_items", { queries: ["panjabi"] }, ctx);
  assert.equal(/cost/i.test(JSON.stringify(result)), false);
});

test("check_phone_risk: a number flagged by the fraud network is a review, and the model is told to stay quiet", async () => {
  const ctx = await context(["name", "phone", "address"]);
  (ctx.db as MemoryDb).networkRisks.set("+8801712345678", { flagged: true, delivered: 1, cancelled: 3, returned: 0 });
  const result = await executeTool("check_phone_risk", { phone: "01712345678" }, ctx);
  assert.equal(result.risk, "review");
  assert.deepEqual(result.reasons, ["network_flagged"]);
  assert.match(String(result.instruction), /Never tell the customer/);
  // The model learns that there is a flag, not the numbers behind it.
  const text = JSON.stringify(result);
  assert.equal(/cancelled|delivered|returned/.test(text.replace(/Never tell the customer[^"]*/, "")), false);
});

test("check_phone_risk: a number the network knows nothing bad about, or a broken network, is low risk", async () => {
  const ctx = await context(["name", "phone", "address"]);
  const db = ctx.db as MemoryDb;
  db.networkRisks.set("+8801712345678", { flagged: false, delivered: 4, cancelled: 1, returned: 0 });
  assert.equal((await executeTool("check_phone_risk", { phone: "01712345678" }, ctx)).risk, "low");
  db.networkRisks.set("+8801712345678", { flagged: true, delivered: 0, cancelled: 2, returned: 0 });
  db.networkDown = true;
  const down = await executeTool("check_phone_risk", { phone: "01712345678" }, ctx);
  assert.equal(down.risk, "low");
  assert.equal("instruction" in down, false);
});

test("check_phone_risk: a number that is not valid never reaches the network", async () => {
  const ctx = await context(["name", "phone", "address"]);
  await executeTool("check_phone_risk", { phone: "12345" }, ctx);
  assert.deepEqual((ctx.db as MemoryDb).networkCalls, []);
});
