// Reliability fixes from the Phase 0 audit (docs/system-audit/RISK_REGISTER.md): R-01 to R-05.
// Each test states the safe behaviour that the audit reproduced as a failure.
import assert from "node:assert/strict";
import { test } from "node:test";
import { processConversation, retryPendingReplies, runSweep } from "./worker.ts";
import { customerEvent, makeHarness, T0 } from "./testing/harness.ts";

type Harness = ReturnType<typeof makeHarness>;

async function receive(h: Harness, text: string) {
  const r = await h.ingest([customerEvent(text, "m1")]);
  return r.conversationIds[0];
}

const sentText = (h: Harness) => h.messenger.sent.map((m) => m.text).join("\n");
const rateLimited = { ok: false, kind: "rate_limited", retryable: true, code: 613, message: "slow down" } as const;

// The test panjabi costs 1450. No tool is called in the next two tests, so the model is guessing.

test("R-01 a price suggested by the customer is not confirmed", async () => {
  const reply = { text: "জি, পাঞ্জাবির দাম ৯০০ টাকা।" };
  const h = makeHarness({ steps: [reply, reply] });
  await processConversation(h.deps, await receive(h, "panjabi ta 900 taka to?"));
  assert.ok(!sentText(h).includes("৯০০"), `sent to the customer: ${sentText(h)}`);
  assert.equal(h.messenger.sent.length, 1, "the customer still gets the hold message");
});

test("R-02 an old price from the chat history is not repeated as current", async () => {
  const reply = { text: "পাঞ্জাবির দাম ১২০০ টাকা।" };
  const h = makeHarness({ steps: [reply, reply] });
  const id = await receive(h, "dam koto?");
  await h.db.addMessage({ conversationId: id, shopId: [...h.db.conversations.values()][0].shopId, role: "assistant", text: "পাঞ্জাবির দাম ১২০০ টাকা।" });
  await processConversation(h.deps, id);
  assert.ok(!sentText(h).includes("১২০০"), `sent to the customer: ${sentText(h)}`);
});

test("R-03 a pause pressed while the AI is writing stops the send", async () => {
  let h!: Harness;
  h = makeHarness({
    steps: [() => {
      h.channels.channels.get(h.channelId)!.paused = true;
      return { text: "জি, আছে।" };
    }],
  });
  await processConversation(h.deps, await receive(h, "panjabi ache?"));
  assert.equal(h.messenger.sent.length, 0);
  assert.equal(h.channels.events[0].status, "skipped");
  // Nothing was saved as an AI reply and nothing was counted.
  assert.equal(h.db.messages.filter((m) => m.role === "assistant").length, 0);
});

test("R-03 the owner taking over while the AI is writing stops the send", async () => {
  let h!: Harness;
  let id = "";
  h = makeHarness({
    steps: [() => {
      h.db.conversations.get(id)!.silentUntil = new Date(T0.getTime() + 30 * 60_000).toISOString();
      return { text: "জি, আছে।" };
    }],
  });
  id = await receive(h, "panjabi ache?");
  await processConversation(h.deps, id);
  assert.equal(h.messenger.sent.length, 0);
});

test("R-03 blocking the customer while the AI is writing stops the send", async () => {
  let h!: Harness;
  let id = "";
  h = makeHarness({
    steps: [() => {
      h.db.conversations.get(id)!.blocked = true;
      return { text: "জি, আছে।" };
    }],
  });
  id = await receive(h, "panjabi ache?");
  await processConversation(h.deps, id);
  assert.equal(h.messenger.sent.length, 0);
});

test("R-03 a pause that lands after the reply is saved still stops the send and marks it not delivered", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  // The last look happens after the reply is saved: pause the channel when the reply is written to the chat.
  const original = h.db.addMessage.bind(h.db);
  h.db.addMessage = async (args) => {
    const saved = await original(args);
    if (args.role === "assistant") h.channels.channels.get(h.channelId)!.paused = true;
    return saved;
  };
  await processConversation(h.deps, id);
  assert.equal(h.messenger.sent.length, 0);
  const reply = h.db.messages.find((m) => m.role === "assistant")!;
  assert.equal(reply.meta.delivery, "failed");
  assert.match(String(reply.meta.delivery_error), /not sent/);
});

test("R-04 a reply is not lost when a rate limit outlasts the quick in-call retries", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }, { text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ...rateLimited };
  await processConversation(h.deps, id);
  const saved = h.db.messages.find((m) => m.role === "assistant")!;
  assert.equal(saved.meta.delivery, "pending");
  h.messenger.failWith = null;
  h.clock.now = new Date(T0.getTime() + 10 * 60_000);
  await runSweep(h.deps);
  assert.equal(h.messenger.sent.length, 1, `event status: ${h.channels.events[0].status}`);
  assert.equal(h.messenger.sent[0].text, saved.text, "the same reply goes out");
  assert.equal(h.llm.requests.length, 1, "no second AI call");
  assert.equal(saved.meta.delivery, "sent");
});

test("R-04 a reply waits for its time before it is sent again", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ...rateLimited };
  await processConversation(h.deps, id);
  h.messenger.failWith = null;
  const summary = await retryPendingReplies(h.deps);
  assert.deepEqual(summary, { sent: 0, failed: 0, waiting: 1 });
  assert.equal(h.messenger.sent.length, 0);
});

test("R-04 a reply that keeps failing is marked not delivered after the last attempt", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }], config: { replyRetryMax: 3 } });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ...rateLimited };
  await processConversation(h.deps, id);
  for (let i = 0; i < 4; i++) {
    h.clock.now = new Date(h.clock.now.getTime() + 20 * 60_000);
    h.db.messages.find((m) => m.role === "assistant")!.meta.delivery_next_at = null;
    await retryPendingReplies(h.deps);
  }
  const saved = h.db.messages.find((m) => m.role === "assistant")!;
  assert.equal(saved.meta.delivery, "failed");
  assert.equal(h.messenger.sent.length, 0);
});

test("R-04 an old reply is dropped instead of sent late", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ...rateLimited };
  await processConversation(h.deps, id);
  h.messenger.failWith = null;
  h.clock.now = new Date(T0.getTime() + 3 * 3600_000);
  await retryPendingReplies(h.deps);
  assert.equal(h.messenger.sent.length, 0);
  assert.match(String(h.db.messages.find((m) => m.role === "assistant")!.meta.delivery_error), /expired/);
});

test("R-04 a reply is dropped when a newer message arrived in the chat", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ...rateLimited };
  await processConversation(h.deps, id);
  h.messenger.failWith = null;
  await h.db.addMessage({ conversationId: id, shopId: [...h.db.conversations.values()][0].shopId, role: "customer", text: "hello?" });
  h.clock.now = new Date(T0.getTime() + 10 * 60_000);
  await retryPendingReplies(h.deps);
  assert.equal(h.messenger.sent.length, 0);
  assert.match(String(h.db.messages.find((m) => m.role === "assistant")!.meta.delivery_error), /superseded/);
});

test("R-04 a reply is not sent after the owner paused the channel", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ...rateLimited };
  await processConversation(h.deps, id);
  h.messenger.failWith = null;
  h.channels.channels.get(h.channelId)!.paused = true;
  h.clock.now = new Date(T0.getTime() + 10 * 60_000);
  await retryPendingReplies(h.deps);
  assert.equal(h.messenger.sent.length, 0);
});

test("R-04 a lasting refusal is not retried and the transcript says not delivered", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ok: false, kind: "window_closed", retryable: false, code: 10, message: "outside the window" };
  await processConversation(h.deps, id);
  assert.equal(h.db.messages.find((m) => m.role === "assistant")!.meta.delivery, "failed");
  assert.equal(h.channels.events[0].status, "failed");
});

test("R-05 a retried turn does not store the customer's message twice", async () => {
  const h = makeHarness({
    steps: [() => {
      throw new Error("model is down");
    }, { text: "জি, আছে।" }],
  });
  const id = await receive(h, "panjabi ache?");
  await processConversation(h.deps, id);
  await processConversation(h.deps, id, { debounce: false });
  assert.equal(h.db.messages.filter((m) => m.role === "customer").length, 1);
});

test("R-11 a failed event is kept for the long period, a done one is not", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }], config: { keepDoneEventsHours: 48, keepFailedEventsDays: 30 } });
  const id = await receive(h, "panjabi ache?");
  h.messenger.failWith = { ok: false, kind: "token_invalid", retryable: false, code: 190, message: "bad token" };
  await processConversation(h.deps, id);
  assert.equal(h.channels.events[0].status, "failed");
  h.clock.now = new Date(T0.getTime() + 5 * 24 * 3600_000);
  await runSweep(h.deps);
  assert.equal(h.channels.events.length, 1, "still there after 5 days");
  h.clock.now = new Date(T0.getTime() + 31 * 24 * 3600_000);
  await runSweep(h.deps);
  assert.equal(h.channels.events.length, 0, "gone after 31 days");
});
