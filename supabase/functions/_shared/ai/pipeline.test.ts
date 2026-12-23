import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { holdMessage, runTurn, toContents, type TurnDeps } from "./pipeline.ts";
import { makeDb, PANJABI_ID, TEST_SHOP } from "./testing/fixtures.ts";
import { ScriptedLlm, type ScriptStep } from "./testing/scripted_llm.ts";

const NOW = new Date("2026-11-18T08:00:00Z");

async function setup(steps: ScriptStep[], dbOver: Parameters<typeof makeDb>[0] = {}, channel: "playground" | "messenger" = "playground") {
  const db = makeDb(dbOver);
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel, customerRef: channel === "playground" ? null : "psid-1" });
  const llm = new ScriptedLlm(steps);
  const events = { owner: [] as string[], limit: 0, orders: [] as Array<{ orderNo: number; status: string }> };
  const deps: TurnDeps = {
    db,
    llm,
    embed: async () => null,
    now: () => NOW,
    config: DEFAULT_AI_CONFIG,
    onOwnerQuestions: async (_shop, questions) => {
      events.owner.push(...questions.map((q) => q.question));
    },
    onLimitReached: async () => {
      events.limit++;
    },
    onOrderPlaced: async (_shop, order) => {
      events.orders.push({ orderNo: order.orderNo, status: order.status });
    },
  };
  const say = (text: string) => runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text });
  return { db, llm, deps, conversation, events, say };
}

test("price question: searches, answers from the result, stores both messages", async () => {
  const { db, say, llm } = await setup([
    { calls: [{ name: "search_items", args: { queries: ["panjabi", "পাঞ্জাবি"] } }] },
    { text: "জি, কটন পাঞ্জাবি আছে। দাম ১৪৫০ টাকা।" },
  ]);
  const result = await say("panjabi ache ki? dam koto?");
  assert.equal(result.status, "replied");
  assert.equal(result.reply, "জি, কটন পাঞ্জাবি আছে। দাম ১৪৫০ টাকা।");
  assert.deepEqual(result.tools, ["search_items"]);
  assert.equal(result.usage.llmCalls, 2);
  assert.equal(result.usage.inputTokens, 200);
  assert.equal(db.messages.map((m) => m.role).join(","), "customer,assistant");
  assert.equal(db.runs.length, 1);
  // The second request carried the tool result back, with the model turn unchanged.
  const second = llm.requests[1];
  assert.equal(second.contents.at(-1)?.parts[0].functionResponse?.name, "search_items");
  assert.equal(second.contents.at(-2)?.role, "model");
});

test("a wrong price is caught by the guard and the model is asked to fix it", async () => {
  const { say, llm } = await setup([
    { calls: [{ name: "search_items", args: { queries: ["panjabi"] } }] },
    { text: "জি, দাম ৯৫০ টাকা।" },
    { text: "জি, দাম ১৪৫০ টাকা।" },
  ]);
  const result = await say("panjabi dam?");
  assert.equal(result.status, "replied");
  assert.equal(result.reply, "জি, দাম ১৪৫০ টাকা।");
  assert.deepEqual(result.guardFailures, ["number_not_grounded"]);
  const fix = llm.requests[2].contents.at(-1)?.parts[0].text ?? "";
  assert.match(fix, /not from the shop data/);
});

test("when the model cannot fix its answer the customer gets a hold message and the owner a question", async () => {
  const { say, db } = await setup([
    { text: "দাম ৯৫০ টাকা।" },
    { text: "দাম ৯৫০ টাকা।" },
  ]);
  const result = await say("panjabi dam?");
  assert.equal(result.status, "fallback_owner");
  assert.match(result.reply ?? "", /মালিককে জানিয়েছি/);
  assert.equal(db.questions.length, 1);
  assert.match(db.questions[0].question, /could not answer safely/);
});

test("a model refusal also falls back", async () => {
  const { say } = await setup([{ blocked: "SAFETY" }]);
  const result = await say("hello");
  assert.equal(result.status, "fallback_owner");
});

test("ask_owner queues a question and the reply tells the customer", async () => {
  const { say, db, events } = await setup(
    [
      { calls: [{ name: "ask_owner", args: { reason: "discount_request", question: "Customer wants Cotton Panjabi for 1300. OK?" } }] },
      { text: "আমি মালিককে জিজ্ঞেস করে আপনাকে জানাচ্ছি।" },
    ],
    {},
    "messenger",
  );
  const result = await say("1300 e hobe?");
  assert.equal(result.status, "replied");
  assert.equal(result.ownerQuestionCount, 1);
  assert.equal(db.questions[0].reason, "discount_request");
  assert.equal(db.questions[0].customerMessage, "1300 e hobe?");
  assert.deepEqual(events.owner, ["Customer wants Cotton Panjabi for 1300. OK?"]);
});

test("the test chat does not email the owner", async () => {
  const { say, events } = await setup([
    { calls: [{ name: "ask_owner", args: { reason: "unknown_info", question: "Do you have a showroom?" } }] },
    { text: "আমি মালিককে জিজ্ঞেস করছি।" },
  ]);
  await say("showroom ache?");
  assert.deepEqual(events.owner, []);
});

test("order flow: draft, summary, wait for confirmation, then submit", async () => {
  const { say, db, conversation } = await setup([
    // turn 1: customer wants a panjabi
    { calls: [{ name: "search_items", args: { queries: ["panjabi"] } }] },
    { text: "জি, কটন পাঞ্জাবি আছে (M বা L)। কোন সাইজ লাগবে?" },
    // turn 2: size, name, phone, address
    {
      calls: [
        {
          name: "update_order_draft",
          args: {
            lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }],
            customer_name: "Rahim",
            phone: "01712345678",
            address: "House 4, Road 2, Mirpur, Dhaka",
          },
        },
      ],
    },
    { calls: [{ name: "submit_order", args: { customer_confirmed: false } }] },
    { text: "অর্ডার: কটন পাঞ্জাবি (M) ১টি, ১৪৫০ টাকা, ডেলিভারি ৬০ টাকা, মোট ১৫১০ টাকা। নাম Rahim, ফোন 01712345678। কনফার্ম করবেন?" },
    // turn 3: confirmation
    { calls: [{ name: "submit_order", args: { customer_confirmed: true } }] },
    { text: "ধন্যবাদ! আপনার অর্ডার পেয়েছি, দোকান শীঘ্রই কনফার্ম করবে।" },
  ]);

  const r1 = await say("panjabi lagbe");
  assert.equal(r1.status, "replied");
  const r2 = await say("M size, nam Rahim, 01712345678, House 4, Road 2, Mirpur, Dhaka");
  assert.equal(r2.status, "replied");
  assert.equal(r2.orderPlaced, false);
  assert.equal(db.orders.length, 0);
  const afterSummary = await db.getConversation(conversation.id);
  assert.equal(afterSummary?.orderDraft.status, "awaiting_confirmation");

  const r3 = await say("ji confirm");
  assert.equal(r3.status, "replied");
  assert.equal(r3.orderPlaced, true);
  assert.equal(db.orders.length, 1);
  const order = db.orders[0];
  assert.equal(order.status, "pending");
  assert.equal(order.source, "playground");
  assert.equal(order.customerPhone, "+8801712345678");
  assert.equal(order.total, 1510);
  assert.equal(order.lines[0].unitPrice, 1450);
  const done = await db.getConversation(conversation.id);
  assert.equal(done?.state, "ordered");
  assert.deepEqual(done?.orderDraft, {});
});

test("the model cannot confirm in the same turn it showed the summary", async () => {
  const { say, db } = await setup([
    {
      calls: [
        { name: "update_order_draft", args: { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Rahim", phone: "01712345678", address: "House 4, Road 2, Mirpur" } },
      ],
    },
    { calls: [{ name: "submit_order", args: { customer_confirmed: false } }] },
    { calls: [{ name: "submit_order", args: { customer_confirmed: true } }] },
    { text: "কনফার্ম করবেন? মোট ১৫১০ টাকা।" },
  ]);
  const result = await say("M size, Rahim, 01712345678, House 4, Road 2, Mirpur");
  assert.equal(result.orderPlaced, false);
  assert.equal(db.orders.length, 0);
});

test("a wrong phone number goes to review once the customer insists", async () => {
  const { say, db } = await setup([
    {
      calls: [
        { name: "update_order_draft", args: { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "L" }], customer_name: "Karim", phone: "12345", address: "Road 5, Dhanmondi, Dhaka" } },
      ],
    },
    { text: "নাম্বারটি ঠিক মনে হচ্ছে না, আবার লিখবেন?" },
    { calls: [{ name: "update_order_draft", args: { phone: "12345" } }, { name: "submit_order", args: { customer_confirmed: false } }] },
    { text: "অর্ডার সারাংশ: মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
    { calls: [{ name: "submit_order", args: { customer_confirmed: true } }] },
    { text: "আপনার অর্ডার পেয়েছি, দোকান শীঘ্রই কনফার্ম করবে।" },
  ]);
  await say("L size Karim 12345 Road 5, Dhanmondi, Dhaka");
  await say("12345 i amar number");
  const last = await say("ji confirm");
  assert.equal(last.orderPlaced, true);
  assert.equal(db.orders[0].status, "needs_review");
  assert.match(db.orders[0].reviewReason ?? "", /phone number/);
  assert.equal(db.questions.some((q) => q.reason === "order_review"), true);
});

test("an advance payment claim sends the order to review", async () => {
  const { say, db } = await setup([
    { calls: [{ name: "update_order_draft", args: { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Sumi", phone: "01912345678", address: "Road 1, Uttara, Dhaka" } }, { name: "submit_order", args: { customer_confirmed: false } }] },
    { text: "মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
    { calls: [{ name: "submit_order", args: { customer_confirmed: true, customer_says_advance_paid: true } }] },
    { text: "আপনার অর্ডার পেয়েছি, দোকান শীঘ্রই কনফার্ম করবে।" },
  ]);
  await say("M, Sumi, 01912345678, Road 1, Uttara, Dhaka. bkash e 500 pathiyechi");
  await say("ji");
  assert.equal(db.orders[0].status, "needs_review");
});

test("pre-checks: blocked chats, silent chats and unknown shops do nothing", async () => {
  const blocked = await setup([]);
  blocked.db.conversations.get(blocked.conversation.id)!.blocked = true;
  assert.equal((await blocked.say("hi")).reason, "blocked");
  assert.equal(blocked.db.messages.length, 0);

  const silent = await setup([]);
  silent.db.conversations.get(silent.conversation.id)!.silentUntil = new Date(NOW.getTime() + 60_000).toISOString();
  const result = await silent.say("hi");
  assert.equal(result.reason, "owner_is_chatting");
  assert.equal(silent.db.messages.length, 1);
  assert.equal(silent.llm.requests.length, 0);

  const { deps } = await setup([]);
  assert.equal((await runTurn(deps, { shopId: "nope", conversationId: "x", text: "hi" })).status, "error");
});

test("real channels need an active AI and a plan", async () => {
  const off = await setup([], { shop: { aiState: "off" } }, "messenger");
  assert.equal((await off.say("hi")).reason, "ai_not_active");
  const noPlan = await setup([], { dailyLimit: null }, "messenger");
  assert.equal((await noPlan.say("hi")).reason, "no_plan");
});

test("daily limit: the last reply flips the state, later messages are not answered", async () => {
  const { say, db, events } = await setup(
    [
      { text: "জি, বলুন।" },
    ],
    { dailyLimit: 1 },
    "messenger",
  );
  const first = await say("hi");
  assert.equal(first.status, "replied");
  assert.equal(events.limit, 1);
  assert.equal(db.shop.aiState, "limit_reached");
  const second = await say("hello again");
  assert.equal(second.status, "limit_reached");
  assert.equal(second.reply, null);
});

test("extra message credits are used after the daily limit", async () => {
  const { say, db } = await setup([{ text: "জি।" }, { text: "জি, বলুন।" }], { dailyLimit: 1, credits: 1 }, "messenger");
  assert.equal((await say("hi")).status, "replied");
  assert.equal(db.shop.aiState, "active");
  assert.equal((await say("hello")).status, "replied");
  assert.equal(db.shop.aiState, "limit_reached");
  assert.equal((await say("hello?")).status, "limit_reached");
});

test("limit_reached wakes up when the next day has room", async () => {
  const { say, db } = await setup([{ text: "জি।" }], { shop: { aiState: "limit_reached" } }, "messenger");
  const result = await say("hi");
  assert.equal(result.status, "replied");
  assert.equal(db.shop.aiState, "active");
});

test("the test chat has its own cap and does not use the plan", async () => {
  const { say, db, deps } = await setup([{ text: "জি।" }]);
  deps.config = { ...DEFAULT_AI_CONFIG, playgroundDailyCap: 1 };
  assert.equal((await say("hi")).status, "replied");
  assert.equal((await say("again")).reason, "playground_cap");
  assert.equal(db.usage.get("2026-11-18")?.plan, 0);
  assert.equal(db.usage.get("2026-11-18")?.playground, 1);
});

test("a busy conversation is not answered twice at once", async () => {
  const { say, db, conversation } = await setup([{ text: "জি।" }]);
  await db.claimConversation(conversation.id);
  assert.equal((await say("hi")).status, "busy");
});

test("messages that are empty or too long are rejected", async () => {
  const { say } = await setup([]);
  assert.equal((await say("   ")).status, "rejected");
  assert.equal((await say("a".repeat(2000))).reason, "message_too_long");
});

test("a provider error is reported and the conversation is released", async () => {
  const { say, db, conversation } = await setup([() => {
    throw new Error("provider down");
  }]);
  const result = await say("hi");
  assert.equal(result.status, "error");
  assert.match(result.reason ?? "", /provider down/);
  assert.equal(db.claimed.has(conversation.id), false);
});

test("holdMessage follows the shop language", () => {
  assert.match(holdMessage(TEST_SHOP, "hi"), /মালিককে/);
  assert.match(holdMessage({ ...TEST_SHOP, replyLanguage: "en" }, "hi"), /shop owner/);
  assert.match(holdMessage({ ...TEST_SHOP, replyLanguage: "both" }, "hello"), /shop owner/);
  assert.doesNotMatch(holdMessage({ ...TEST_SHOP, replyLanguage: "both" }, "আছে?"), /shop owner/);
});

test("toContents merges neighbouring turns and marks owner replies", () => {
  const contents = toContents([
    { id: "1", role: "customer", text: "a", createdAt: "" },
    { id: "2", role: "customer", text: "b", createdAt: "" },
    { id: "3", role: "assistant", text: "c", createdAt: "" },
    { id: "4", role: "owner", text: "d", createdAt: "" },
  ]);
  assert.equal(contents.length, 2);
  assert.equal(contents[0].parts.length, 2);
  assert.match(contents[1].parts[1].text ?? "", /owner replied by hand/);
});

test("search merges several spellings and drops weak matches", async () => {
  const { say, llm } = await setup([
    { calls: [{ name: "search_items", args: { queries: ["genji", "গেঞ্জি", "xyzzy"] } }] },
    { text: "গেঞ্জি এখন স্টকে নেই।" },
  ]);
  await say("genji ache ki");
  const response = llm.requests[1].contents.at(-1)?.parts[0].functionResponse?.response as { results: Array<{ name: string; availability: string }> };
  assert.equal(response.results.length, 1);
  assert.equal(response.results[0].name, "গেঞ্জি");
  assert.equal(response.results[0].availability, "out_of_stock");
  assert.equal(JSON.stringify(response).includes("cost"), false);
});

const ORDER_STEPS: ScriptStep[] = [
  { calls: [{ name: "update_order_draft", args: { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Sumi", phone: "01912345678", address: "Road 1, Uttara, Dhaka" } }, { name: "submit_order", args: { customer_confirmed: false } }] },
  { text: "মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
  { calls: [{ name: "submit_order", args: { customer_confirmed: true } }] },
  { text: "আপনার অর্ডার পেয়েছি, দোকান শীঘ্রই কনফার্ম করবে।" },
];

test("a customer the owner marked with a caution goes to review", async () => {
  const { say, db } = await setup(ORDER_STEPS);
  db.cautionPhones.add("+8801912345678");
  await say("M, Sumi, 01912345678, Road 1, Uttara, Dhaka");
  await say("ji");
  assert.equal(db.orders[0].status, "needs_review");
  assert.match(db.orders[0].reviewReason ?? "", /caution/);
  assert.equal(db.questions.some((q) => q.reason === "order_review"), true);
});

test("the owner is told about a new order on a real channel, with its number and status", async () => {
  const { say, events } = await setup(ORDER_STEPS, {}, "messenger");
  await say("M, Sumi, 01912345678, Road 1, Uttara, Dhaka");
  await say("ji");
  assert.deepEqual(events.orders, [{ orderNo: 1, status: "pending" }]);
});

test("the test chat does not email the owner about orders", async () => {
  const { say, events } = await setup(ORDER_STEPS);
  await say("M, Sumi, 01912345678, Road 1, Uttara, Dhaka");
  await say("ji");
  assert.deepEqual(events.orders, []);
});

test("a number flagged by the fraud network sends the AI's order to review, with a reason for the owner", async () => {
  const { say, db } = await setup(ORDER_STEPS);
  db.networkRisks.set("+8801912345678", { flagged: true, delivered: 0, cancelled: 2, returned: 0 });
  await say("M, Sumi, 01912345678, Road 1, Uttara, Dhaka");
  const reply = await say("ji");
  assert.equal(db.orders[0].status, "needs_review");
  assert.match(db.orders[0].reviewReason ?? "", /Other EZ Sales AI shops/);
  assert.equal(db.questions.some((q) => q.reason === "order_review"), true);
  // What the customer is told is the normal "received" message: no flag, no other shops.
  assert.doesNotMatch(JSON.stringify(reply), /flag|other shops|EZ Sales AI shops/i);
});

test("when the fraud network is down the order still goes through as normal", async () => {
  const { say, db } = await setup(ORDER_STEPS);
  db.networkRisks.set("+8801912345678", { flagged: true, delivered: 0, cancelled: 2, returned: 0 });
  db.networkDown = true;
  await say("M, Sumi, 01912345678, Road 1, Uttara, Dhaka");
  await say("ji");
  assert.equal(db.orders[0].status, "pending");
});

// ---------------------------------------------------------------------------
// Reliability (docs/system-audit/RISK_REGISTER.md): R-03, R-05, R-06, R-07
// ---------------------------------------------------------------------------

test("R-07 a model that never answers ends the turn with an error instead of holding the lock", async () => {
  const { say, deps, db } = await setup([]);
  deps.llm = { model: "slow", generate: () => new Promise(() => {}) };
  deps.config = { ...DEFAULT_AI_CONFIG, turnBudgetMs: 2500 };
  const started = Date.now();
  const result = await say("panjabi ache?");
  assert.equal(result.status, "error");
  assert.equal(result.reason, "turn_budget_exceeded");
  assert.ok(Date.now() - started < 4000);
  assert.equal(db.messages.filter((m) => m.role === "assistant").length, 0, "no reply is saved or counted");
});

test("R-07 the default turn budget is shorter than the conversation lock", () => {
  assert.ok(DEFAULT_AI_CONFIG.turnBudgetMs < DEFAULT_AI_CONFIG.claimTtlSeconds * 1000);
  assert.ok(DEFAULT_AI_CONFIG.llmTimeoutMs < DEFAULT_AI_CONFIG.turnBudgetMs);
});

test("R-03 a send block found after the reply is written leaves no reply and no usage behind", async () => {
  const { deps, db, conversation } = await setup([{ text: "জি, আছে।" }], {}, "messenger");
  const before = db.messages.length;
  const result = await runTurn(deps, {
    shopId: TEST_SHOP.id,
    conversationId: conversation.id,
    text: "panjabi ache?",
    beforeSend: async () => "paused",
  });
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "paused");
  assert.equal(result.reply, null);
  assert.equal(db.messages.length - before, 1, "only the customer's message was saved");
  assert.equal(db.runs.at(-1)?.status, "skipped");
});

test("R-05 the same message key saves the customer's message once", async () => {
  const { deps, db, conversation } = await setup([{ text: "জি, আছে।" }, { text: "জি, আছে।" }], {}, "messenger");
  const input = { shopId: TEST_SHOP.id, conversationId: conversation.id, text: "panjabi ache?", messageKey: "1:evt-a:evt-a" };
  await runTurn(deps, input);
  await runTurn(deps, input);
  assert.equal(db.messages.filter((m) => m.role === "customer").length, 1);
});

test("R-05 a different message key is a new message", async () => {
  const { deps, db, conversation } = await setup([{ text: "জি, আছে।" }, { text: "জি, আছে।" }], {}, "messenger");
  await runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text: "panjabi ache?", messageKey: "1:evt-a:evt-a" });
  await runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text: "ar ekta?", messageKey: "1:evt-b:evt-b" });
  assert.equal(db.messages.filter((m) => m.role === "customer").length, 2);
});

test("R-05 the same order request makes one order", async () => {
  const { db } = await setup([]);
  const order = {
    shopId: TEST_SHOP.id,
    conversationId: "c1",
    source: "messenger" as const,
    customerName: "Karim",
    customerPhone: "+8801811111111",
    customerAddress: "Dhaka",
    extra: {},
    lines: [],
    subtotal: 1450,
    deliveryCharge: 60,
    total: 1510,
    status: "pending" as const,
    reviewReason: null,
    note: null,
    idempotencyKey: "ai:c1:m1",
  };
  const first = await db.createOrder(order);
  const second = await db.createOrder(order);
  assert.equal(second.id, first.id);
  assert.equal(second.existing, true);
  assert.equal(db.orders.length, 1);
  const other = await db.createOrder({ ...order, idempotencyKey: "ai:c1:m2" });
  assert.notEqual(other.id, first.id);
});

test("R-12 a chat that got too many AI replies in an hour is not answered, but the owner still sees the message", async () => {
  const { say, deps, db, conversation } = await setup([{ text: "ok" }], {}, "messenger");
  db.clock = () => NOW;
  deps.config = { ...DEFAULT_AI_CONFIG, maxRepliesPerConversationPerHour: 3 };
  for (let i = 0; i < 3; i++) {
    await db.addMessage({ conversationId: conversation.id, shopId: TEST_SHOP.id, role: "assistant", text: `r${i}` });
  }
  const result = await say("hello again");
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "conversation_rate_limited");
  assert.equal(result.reply, null);
  assert.equal(db.messages.filter((m) => m.role === "customer").length, 1);
});

test("R-12 old replies do not count against the hourly limit", async () => {
  const { say, deps, db, conversation } = await setup([{ text: "জি, আছে।" }], {}, "messenger");
  deps.config = { ...DEFAULT_AI_CONFIG, maxRepliesPerConversationPerHour: 3 };
  const old = await db.addMessage({ conversationId: conversation.id, shopId: TEST_SHOP.id, role: "assistant", text: "old" });
  for (let i = 0; i < 3; i++) await db.addMessage({ conversationId: conversation.id, shopId: TEST_SHOP.id, role: "assistant", text: `r${i}` });
  // Make all four replies older than an hour.
  for (const m of db.messages) if (m.role === "assistant") m.createdAt = new Date(NOW.getTime() - 2 * 3600_000).toISOString();
  void old;
  const result = await say("panjabi ache?");
  assert.equal(result.status, "replied");
});

test("R-12 the daily limit stops a chat too", async () => {
  const { say, deps, db, conversation } = await setup([{ text: "ok" }], {}, "messenger");
  deps.config = { ...DEFAULT_AI_CONFIG, maxRepliesPerConversationPerHour: 100, maxRepliesPerConversationPerDay: 5 };
  for (let i = 0; i < 5; i++) {
    const m = await db.addMessage({ conversationId: conversation.id, shopId: TEST_SHOP.id, role: "assistant", text: `r${i}` });
    void m;
  }
  for (const m of db.messages) m.createdAt = new Date(NOW.getTime() - 5 * 3600_000).toISOString();
  assert.equal((await say("hello")).reason, "conversation_rate_limited");
});
