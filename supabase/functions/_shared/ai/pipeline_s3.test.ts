// S3, workstream B3: the guard in the whole turn. A wrong summary or a false "order received" is sent back to the
// model once; if it stays wrong the customer gets a safe fixed message that is true, and the owner is asked.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { holdMessage, orderReceivedHoldMessage, runTurn, type TurnDeps } from "./pipeline.ts";
import { makeDb, PANJABI_ID, TEST_SHOP } from "./testing/fixtures.ts";
import { ScriptedLlm, type ScriptStep } from "./testing/scripted_llm.ts";

const NOW = new Date("2026-11-18T08:00:00Z");

async function setup(steps: ScriptStep[]) {
  const db = makeDb();
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  const llm = new ScriptedLlm(steps);
  const deps: TurnDeps = { db, llm, embed: async () => null, now: () => NOW, config: DEFAULT_AI_CONFIG };
  const say = (text: string) => runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text });
  return { db, llm, say };
}

const draftCall = {
  calls: [{
    name: "update_order_draft",
    args: { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Rahim", phone: "01712345678", address: "House 4, Road 2, Mirpur, Dhaka" },
  }],
};
const summaryCall = { calls: [{ name: "submit_order", args: { customer_confirmed: false } }] };
const confirmCall = { calls: [{ name: "submit_order", args: { customer_confirmed: true } }] };

test("B3 a summary without the total is sent back once, and the corrected one goes out", async () => {
  const { say, llm } = await setup([
    draftCall,
    summaryCall,
    { text: "আপনার অর্ডার: কটন পাঞ্জাবি (M) ১টি। কনফার্ম করবেন?" }, // no total
    { text: "অর্ডার: কটন পাঞ্জাবি (M) ১টি, ১৪৫০ টাকা, ডেলিভারি ৬০ টাকা, মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
  ]);
  const result = await say("M size, Rahim, 01712345678, House 4, Road 2, Mirpur, Dhaka");
  assert.equal(result.status, "replied");
  assert.match(result.reply ?? "", /১৫১০/);
  assert.deepEqual(result.guardFailures, ["order_total_missing"]);
  const fix = llm.requests[3].contents.at(-1)?.parts[0].text ?? "";
  assert.match(fix, /1510/);
});

test("B3 'order received' before any order exists is caught", async () => {
  const { say, db } = await setup([
    draftCall,
    summaryCall,
    { text: "আপনার অর্ডারটি গ্রহণ করা হয়েছে। মোট ১৫১০ টাকা।" }, // false: nothing was confirmed
    { text: "অর্ডার: কটন পাঞ্জাবি (M) ১টি, ১৪৫০ টাকা, ডেলিভারি ৬০ টাকা, মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
  ]);
  const result = await say("M size, Rahim, 01712345678, House 4, Road 2, Mirpur, Dhaka");
  assert.equal(result.status, "replied");
  assert.ok(result.guardFailures.includes("order_not_placed"));
  assert.doesNotMatch(result.reply ?? "", /গ্রহণ করা হয়েছে/);
  assert.equal(db.orders.length, 0);
});

test("B3 a free-delivery promise that the shop never made is caught", async () => {
  const { say } = await setup([
    { calls: [{ name: "search_items", args: { queries: ["panjabi"] } }] },
    { text: "জি, আছে। দাম ১৪৫০ টাকা, ডেলিভারি ফ্রি!" },
    { text: "জি, আছে। দাম ১৪৫০ টাকা।" },
  ]);
  const result = await say("panjabi ache?");
  assert.equal(result.status, "replied");
  assert.deepEqual(result.guardFailures, ["unsupported_promise"]);
  assert.equal(result.reply, "জি, আছে। দাম ১৪৫০ টাকা।");
});

test("B3 the order is in but the reply stays wrong: the customer is told the truth, not 'a question was passed on'", async () => {
  const { say, db } = await setup([
    draftCall,
    summaryCall,
    { text: "অর্ডার: কটন পাঞ্জাবি (M) ১টি, ১৪৫০ টাকা, ডেলিভারি ৬০ টাকা, মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
    confirmCall,
    { text: "অর্ডার হয়েছে, ৯৯৯৯ টাকা। ডেলিভারি ফ্রি!" },
    { text: "অর্ডার হয়েছে, ৯৯৯৯ টাকা। ডেলিভারি ফ্রি!" },
  ]);
  await say("M size, Rahim, 01712345678, House 4, Road 2, Mirpur, Dhaka");
  const result = await say("ji confirm");
  assert.equal(result.orderPlaced, true);
  assert.equal(db.orders.length, 1, "the order is saved once");
  assert.equal(result.status, "fallback_owner");
  assert.equal(result.reply, orderReceivedHoldMessage(TEST_SHOP, "ji confirm"));
  assert.notEqual(result.reply, holdMessage(TEST_SHOP, "ji confirm"));
  assert.doesNotMatch(result.reply, /\d/, "no number in the fixed message");
  assert.equal(db.questions.length, 1, "the owner is still asked to look at the chat");
});

test("B3 without an order the fixed message is still the old hold message", async () => {
  const { say } = await setup([{ text: "জি, ডেলিভারি ফ্রি!" }, { text: "জি, ডেলিভারি ফ্রি!" }]);
  const result = await say("delivery charge koto?");
  assert.equal(result.status, "fallback_owner");
  assert.equal(result.reply, holdMessage(TEST_SHOP, "delivery charge koto?"));
});
