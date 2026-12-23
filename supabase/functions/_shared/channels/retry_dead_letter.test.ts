// S3, workstream C3: a waiting customer message is tried again with growing waits, and a message that cannot be
// answered becomes a dead letter and the owner is told. Also: a webhook delivered twice never answers twice (C1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CHANNEL_CONFIG, loadChannelConfig } from "./config.ts";
import { deadLetterStuckEvents, nextEventRetryAt, processConversation, runSweep } from "./worker.ts";
import { customerEvent, makeHarness, T0 } from "./testing/harness.ts";

type Harness = ReturnType<typeof makeHarness>;

const down = () => {
  throw new Error("503 model is down");
};

async function receive(h: Harness, text: string, mid = "m1") {
  const r = await h.ingest([customerEvent(text, mid)]);
  return r.conversationIds[0];
}

const minutes = (n: number) => n * 60_000;

test("the wait before a new try doubles and stops at the maximum (no jitter)", () => {
  const at = (attempt: number) => new Date(nextEventRetryAt(DEFAULT_CHANNEL_CONFIG, T0, attempt, () => 0)).getTime() - T0.getTime();
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(at), [30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
});

test("the wait has up to 20 percent jitter", () => {
  const high = new Date(nextEventRetryAt(DEFAULT_CHANNEL_CONFIG, T0, 1, () => 0.999)).getTime() - T0.getTime();
  assert.ok(high > 30_000 && high <= 36_000, String(high));
});

test("C3 a model outage: the message waits, the sweep leaves it alone until its time, then answers it", async () => {
  const h = makeHarness({ steps: [down, { text: "জি, আছে।" }] });
  const id = await receive(h, "panjabi ache?");

  const first = await processConversation(h.deps, id, { debounce: false });
  assert.equal(first.retry, 1);
  assert.equal(h.channels.events[0].status, "pending");
  assert.ok((h.channels.events[0].nextAttemptAt ?? 0) > T0.getTime(), "a time to try again is set");

  // The sweep runs a minute later in real life; here it runs at once, before the wait is over.
  h.clock.now = new Date(T0.getTime() + 25_000);
  const early = await runSweep(h.deps);
  assert.equal(early.conversations, 0, "not yet due");
  assert.equal(h.messenger.sent.length, 0);

  h.clock.now = new Date(T0.getTime() + 45_000);
  const later = await runSweep(h.deps);
  assert.equal(later.conversations, 1);
  assert.equal(h.messenger.sent.length, 1, "answered once, after the outage");
  assert.equal(h.channels.events[0].status, "done");
  assert.equal(h.hooks.owner.length, 0, "nobody had to be bothered");
});

test("C3 a longer outage: six tries are allowed before the message is given up", async () => {
  const h = makeHarness({ steps: [down, down, down, down, down, down] });
  const id = await receive(h, "panjabi ache?");
  const outcomes: number[] = [];
  for (let i = 0; i < 6; i++) {
    const s = await processConversation(h.deps, id, { debounce: false });
    outcomes.push(s.retry * 10 + s.failed);
    h.clock.now = new Date(h.clock.now.getTime() + 11 * 60_000 - 30_000); // always past the wait, never past the 60 minutes in total
    if (h.clock.now.getTime() - T0.getTime() > minutes(55)) break;
  }
  assert.deepEqual(outcomes, [10, 10, 10, 10, 10, 1], "five passing failures, then the dead letter");
  assert.equal(h.channels.events[0].status, "failed");
  assert.match(h.channels.events[0].error ?? "", /^gave_up:/);
});

test("C3 when the last try fails the owner is asked to answer by hand, with the customer's words", async () => {
  const h = makeHarness({ steps: [down], config: { maxAttempts: 1 } });
  const id = await receive(h, "panjabi ache? dam koto?");
  const summary = await processConversation(h.deps, id, { debounce: false });
  assert.equal(summary.failed, 1);
  assert.equal(h.channels.events[0].status, "failed");
  assert.equal(h.messenger.sent.length, 0, "no guess is sent to the customer");

  assert.equal(h.db.questions.length, 1);
  assert.equal(h.db.questions[0].reason, "other");
  assert.match(h.db.questions[0].question, /panjabi ache\? dam koto\?/);
  assert.equal(h.hooks.owner.length, 1, "the owner alert (email) is called");
});

test("C3 a chat that is gone is not retried: closed at once", async () => {
  const h = makeHarness({ steps: [down] });
  const id = await receive(h, "hi");
  h.db.conversations.delete(id);
  const summary = await processConversation(h.deps, id, { debounce: false });
  assert.equal(summary.failed, 1);
  assert.equal(summary.retry, 0);
  assert.equal(h.channels.events[0].status, "failed");
  assert.equal(h.channels.events[0].attempts, 1, "one try, no more");
});

test("C3 a message that waited too long is not answered an hour later: closed, owner told", async () => {
  const h = makeHarness({ steps: [down] });
  const id = await receive(h, "panjabi ache?");
  await processConversation(h.deps, id, { debounce: false });
  assert.equal(h.channels.events[0].status, "pending");

  h.clock.now = new Date(T0.getTime() + minutes(61));
  const summary = await runSweep(h.deps);
  assert.equal(summary.deadLetters.events, 1);
  assert.equal(summary.deadLetters.ownerNotices, 1);
  assert.equal(summary.conversations, 0, "nothing left to answer");
  assert.equal(h.channels.events[0].status, "failed");
  assert.match(h.channels.events[0].error ?? "", /waited more than 60 minutes/);
  assert.equal(h.messenger.sent.length, 0);
});

test("C3 an event whose worker died on every try is closed instead of staying processing for ever", async () => {
  const h = makeHarness({ steps: [] });
  await receive(h, "panjabi ache?");
  // The worker took the event three times and died each time: processing, tries used, claim long ago.
  const e = h.channels.events[0];
  e.status = "processing";
  e.attempts = DEFAULT_CHANNEL_CONFIG.maxAttempts;
  e.claimedAt = T0.getTime() - minutes(10);

  const before = await h.channels.stuckConversations(10, DEFAULT_CHANNEL_CONFIG.maxAttempts);
  assert.deepEqual(before, [], "the sweep cannot pick it up: this was the gap");

  const dead = await deadLetterStuckEvents(h.deps);
  assert.deepEqual(dead, { events: 1, ownerNotices: 1 });
  assert.equal(e.status, "failed");
  assert.equal(h.db.questions.length, 1);
  assert.match(h.db.questions[0].question, /panjabi ache\?/);
});

test("C3 an event that a worker is working on right now is not closed", async () => {
  const h = makeHarness({ steps: [] });
  await receive(h, "panjabi ache?");
  const e = h.channels.events[0];
  e.status = "processing";
  e.attempts = DEFAULT_CHANNEL_CONFIG.maxAttempts;
  e.claimedAt = T0.getTime() - 30_000;
  assert.deepEqual(await deadLetterStuckEvents(h.deps), { events: 0, ownerNotices: 0 });
  assert.equal(e.status, "processing");
});

test("C3 the owner is not flooded: at most three open questions per chat", async () => {
  const h = makeHarness({ steps: [down], config: { maxAttempts: 1 } });
  const id = await receive(h, "ek", "m1");
  for (let i = 0; i < 3; i++) {
    await h.db.createOwnerQuestion({ shopId: [...h.db.conversations.values()][0].shopId, conversationId: id, reason: "other", question: `q${i}`, customerMessage: null });
  }
  await processConversation(h.deps, id, { debounce: false });
  assert.equal(h.channels.events[0].status, "failed");
  assert.equal(h.db.questions.length, 3, "no fourth question");
});

test("C3 settings: the new numbers can be set and are kept sensible", () => {
  const config = loadChannelConfig((name) =>
    ({ CHANNEL_MAX_ATTEMPTS: "0", CHANNEL_RETRY_BASE_SECONDS: "10", CHANNEL_RETRY_MAX_SECONDS: "5", CHANNEL_EVENT_EXPIRE_MINUTES: "2" } as Record<string, string>)[name]
  );
  assert.equal(config.maxAttempts, DEFAULT_CHANNEL_CONFIG.maxAttempts, "zero tries is not allowed");
  assert.equal(config.retryBaseSeconds, 10);
  assert.equal(config.retryMaxSeconds, 10, "the maximum is never below the base");
  assert.equal(config.eventExpireMinutes, DEFAULT_CHANNEL_CONFIG.eventExpireMinutes, "under 5 minutes is not allowed");
});

// ---- C1: the same webhook delivered more than once ----

test("C1 the same message delivered twice at once makes one reply", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }, { text: "জি, আছে।" }] });
  const first = await h.ingest([customerEvent("panjabi ache?", "dup1")]);
  const second = await h.ingest([customerEvent("panjabi ache?", "dup1")]);
  assert.equal(first.stored, 1);
  assert.equal(second.stored, 0);
  assert.equal(second.skipped.duplicate, 1);
  await processConversation(h.deps, first.conversationIds[0], { debounce: false });
  assert.equal(h.messenger.sent.length, 1);
});

test("C1 Meta sends the message again after it was answered: still one reply", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }, { text: "জি, আছে।" }] });
  const first = await h.ingest([customerEvent("panjabi ache?", "dup2")]);
  await processConversation(h.deps, first.conversationIds[0], { debounce: false });
  assert.equal(h.messenger.sent.length, 1);

  const again = await h.ingest([customerEvent("panjabi ache?", "dup2")]);
  assert.equal(again.stored, 0, "the finished event still blocks the repeat");
  assert.deepEqual(again.conversationIds, []);
  assert.equal(h.messenger.sent.length, 1);
});

test("C1 a delivery that arrives while the first one is being answered does not answer twice", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }, { text: "জি, আছে।" }] });
  const first = await h.ingest([customerEvent("panjabi ache?", "dup3")]);
  const id = first.conversationIds[0];
  h.onSleep(() => {});
  const [a, b] = await Promise.all([processConversation(h.deps, id, { debounce: false }), processConversation(h.deps, id, { debounce: false })]);
  assert.equal(h.messenger.sent.length, 1, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
});

// ---- C2: messages that arrive in the wrong order are still answered in the order they were written ----

test("C2 two messages delivered in the wrong order reach the model in the order the customer wrote them", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }] });
  const written = T0.getTime();
  // The second message (written 5 seconds later) is delivered first.
  await h.ingest([customerEvent("size M ta", "ord2", { timestamp: written + 5000 })]);
  const second = await h.ingest([customerEvent("panjabi ache?", "ord1", { timestamp: written })]);
  await processConversation(h.deps, second.conversationIds[0], { debounce: false });
  assert.equal(h.messenger.sent.length, 1, "one answer for the two messages");
  const asked = JSON.stringify(h.llm.requests[0].contents);
  assert.ok(asked.indexOf("panjabi ache?") !== -1 && asked.indexOf("size M ta") !== -1);
  assert.ok(asked.indexOf("panjabi ache?") < asked.indexOf("size M ta"), "the first question comes first");
});

test("C2 messages of two different chats are not mixed", async () => {
  const h = makeHarness({ steps: [{ text: "জি, আছে।" }, { text: "জি, আছে।" }] });
  const a = await h.ingest([customerEvent("panjabi ache?", "a1")]);
  const b = await h.ingest([customerEvent("genji ache?", "b1", { psid: "another-customer" })]);
  assert.equal(a.conversationIds.length, 1);
  assert.equal(b.conversationIds.length, 1);
  assert.notEqual(a.conversationIds[0], b.conversationIds[0]);
  await processConversation(h.deps, a.conversationIds[0], { debounce: false });
  await processConversation(h.deps, b.conversationIds[0], { debounce: false });
  assert.equal(h.messenger.sent.length, 2);
  assert.ok(!JSON.stringify(h.llm.requests[0].contents).includes("genji ache?"));
  assert.ok(!JSON.stringify(h.llm.requests[1].contents).includes("panjabi ache?"));
});
