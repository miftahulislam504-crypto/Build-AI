import assert from "node:assert/strict";
import { test } from "node:test";
import { PANJABI_ID } from "../ai/testing/fixtures.ts";
import { buildCustomerText, deliverToConversation, mediaNote, processConversation, reminderText, runSweep, sendDueReminders } from "./worker.ts";
import { customerEvent, echoEvent, makeHarness, PAGE_INBOX_APP_ID, T0 } from "./testing/harness.ts";
import { CUSTOMER_PSID } from "./testing/memory_channel_db.ts";
import type { ChannelEventRecord } from "./types.ts";

const REPLY = "জি, আছে।";

async function ingestAndProcess(h: ReturnType<typeof makeHarness>, texts: string[]) {
  const r = await h.ingest(texts.map((t, i) => customerEvent(t, `m${i + 1}`)));
  assert.equal(r.conversationIds.length, 1);
  return processConversation(h.deps, r.conversationIds[0]);
}

test("happy path: message in, one AI turn, reply sent to the customer, event closed with its text cleared", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  const summary = await ingestAndProcess(h, ["genji ache ki"]);
  assert.deepEqual(summary, { batches: 1, replied: 1, skipped: 0, failed: 0, retry: 0 });
  assert.deepEqual(h.messenger.sent, [{ pageId: "100000000000001", token: "PAGE_TOKEN", psid: CUSTOMER_PSID, text: REPLY }]);
  assert.deepEqual(h.db.messages.map((m) => [m.role, m.text]), [["customer", "genji ache ki"], ["assistant", REPLY]]);
  assert.equal(h.channels.events[0].status, "done");
  assert.equal(h.channels.events[0].text, null);
  assert.equal(h.db.usage.get("2026-11-18")?.plan, 1);
  assert.equal(h.db.conversations.get(h.conversationId()!)!.customerName, "Test Customer");
  assert.equal(h.db.runs.length, 1);
});

test("quick follow-up messages are answered together, after the debounce wait", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }], config: { debounceMs: 3500 } });
  const summary = await ingestAndProcess(h, ["panjabi ache?", "L size", "dam koto?"]);
  assert.equal(summary.batches, 1);
  assert.equal(h.llm.requests.length, 1);
  assert.equal(h.sleeps[0], 3500);
  assert.equal(h.db.messages[0].text, "panjabi ache?\nL size\ndam koto?");
  assert.equal(h.messenger.sent.length, 1);
  assert.ok(h.channels.events.every((e) => e.status === "done"));
});

test("when the owner pauses after a message arrived, the waiting messages are dropped unread", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  const r = await h.ingest([customerEvent("hi", "m1")]);
  h.channels.channels.get(h.channelId)!.paused = true;
  const summary = await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(summary.skipped, 1);
  assert.equal(h.llm.requests.length, 0);
  assert.equal(h.messenger.sent.length, 0);
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.channels.events[0].status, "skipped");
  assert.equal(h.channels.events[0].text, null);
});

test("a channel disconnected meanwhile is skipped too", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  const r = await h.ingest([customerEvent("hi", "m1")]);
  h.channels.channels.get(h.channelId)!.status = "disconnected";
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.messenger.sent.length, 0);
  assert.equal(h.channels.events[0].error, "not_connected");
});

test("owner is chatting: the message is saved for context but the AI does not answer", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  await h.ingest([echoEvent("ami dekhchi", "e1", PAGE_INBOX_APP_ID)]);
  const r = await h.ingest([customerEvent("kobe pabo?", "m1")]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.messenger.sent.length, 0);
  assert.equal(h.llm.requests.length, 0);
  assert.deepEqual(h.db.messages.map((m) => m.role), ["owner", "customer"]);
  assert.equal(h.channels.events.find((e) => e.externalId === "m1")!.error, "owner_is_chatting");
});

test("after the silence time the AI answers again", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }], channel: { silenceMinutes: 30 } });
  await h.ingest([echoEvent("ami dekhchi", "e1", PAGE_INBOX_APP_ID)]);
  h.clock.now = new Date(T0.getTime() + 31 * 60_000);
  const r = await h.ingest([customerEvent("kobe pabo?", "m1")]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.messenger.sent.length, 1);
});

test("busy conversation: waits, tries again and answers once the other worker is done", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  const r = await h.ingest([customerEvent("hi", "m1")]);
  const id = r.conversationIds[0];
  h.db.claimed.add(id);
  h.onSleep((ms) => {
    if (ms === h.config.busyRetryMs) h.db.claimed.delete(id);
  });
  const summary = await processConversation(h.deps, id);
  assert.equal(summary.replied, 1);
  assert.equal(h.channels.events[0].attempts, 1, "waiting for a busy conversation does not use up an attempt");
  assert.equal(h.messenger.sent.length, 1);
});

test("busy for too long: events stay waiting for the sweep, not failed", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }], config: { busyRetries: 2 } });
  const r = await h.ingest([customerEvent("hi", "m1")]);
  h.db.claimed.add(r.conversationIds[0]);
  const summary = await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(summary.batches, 0);
  assert.equal(h.channels.events[0].status, "pending");
  assert.equal(h.channels.events[0].attempts, 0);
  assert.equal(h.sleeps.filter((ms) => ms === 10).length, 2);
});

test("a message that arrives while the worker is busy is picked up by the same worker's next round", async () => {
  const h = makeHarness({ steps: [{ text: "জি।" }, { text: "ধন্যবাদ।" }] });
  const first = await h.ingest([customerEvent("hi", "m1")]);
  let injected = false;
  const original = h.deps.messenger.sendText.bind(h.deps.messenger);
  h.deps.messenger.sendText = async (args) => {
    if (!injected) {
      injected = true;
      await h.ingest([customerEvent("ar ekta kotha", "m2")]);
    }
    return original(args);
  };
  const summary = await processConversation(h.deps, first.conversationIds[0]);
  assert.equal(summary.batches, 2);
  assert.equal(h.messenger.sent.length, 2);
  assert.deepEqual(h.channels.events.map((e) => e.status), ["done", "done"]);
});

test("model failure: events go back to waiting; the last allowed try closes them as failed (3 tries here)", async () => {
  const h = makeHarness({ steps: [], config: { maxAttempts: 3 } }); // the scripted model has no answers, so every call fails
  const r = await h.ingest([customerEvent("hi", "m1")]);
  const id = r.conversationIds[0];
  const first = await processConversation(h.deps, id, { debounce: false });
  assert.equal(first.retry, 1);
  assert.equal(h.channels.events[0].status, "pending");
  assert.equal(h.channels.events[0].attempts, 1);
  await processConversation(h.deps, id, { debounce: false });
  assert.equal(h.channels.events[0].attempts, 2);
  const third = await processConversation(h.deps, id, { debounce: false });
  assert.equal(third.failed, 1);
  assert.equal(h.channels.events[0].status, "failed");
  assert.equal(h.messenger.sent.length, 0);
});

test("Meta says the token is no good: channel needs reconnecting, owner is told once, nothing crashes", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  h.messenger.failWith = { ok: false, kind: "token_invalid", retryable: false, code: 190, message: "Invalid OAuth access token" };
  const summary = await ingestAndProcess(h, ["hi"]);
  assert.equal(summary.failed, 1);
  assert.equal(h.channels.channels.get(h.channelId)!.status, "needs_reconnect");
  assert.deepEqual(h.channels.channelErrors.at(-1), { channelId: h.channelId, error: "Invalid OAuth access token", needsReconnect: true });
  assert.equal(h.hooks.broken.length, 1);
  assert.match(h.channels.events[0].error ?? "", /token_invalid/);
});

test("the 24 hour window closed: the event fails but the channel stays connected", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  h.messenger.failWith = { ok: false, kind: "window_closed", retryable: false, code: 10, message: "outside window" };
  await ingestAndProcess(h, ["hi"]);
  assert.equal(h.channels.channels.get(h.channelId)!.status, "connected");
  assert.equal(h.hooks.broken.length, 0);
  assert.equal(h.channels.events[0].status, "failed");
});

test("a channel without a stored token is marked as needing a reconnect", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }] });
  h.channels.secrets.delete(h.channelId);
  await ingestAndProcess(h, ["hi"]);
  assert.equal(h.channels.channels.get(h.channelId)!.status, "needs_reconnect");
  assert.equal(h.hooks.broken.length, 1);
});

test("a picture alone: the AI is told it cannot open it and asks the customer to write", async () => {
  const h = makeHarness({ steps: [{ text: "দুঃখিত, ছবি দেখতে পারছি না। দয়া করে লিখে জানান।" }] });
  const r = await h.ingest([customerEvent(null, "pic", { attachmentTypes: ["image"] })]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.db.messages[0].text, mediaNote(false));
  assert.equal(h.messenger.sent.length, 1);
});

test("text with a picture: the text is kept and a short note is added", () => {
  const events = [
    { text: "eta ki ache?", attachmentTypes: ["image"] },
    { text: null, attachmentTypes: [] },
  ] as unknown as ChannelEventRecord[];
  assert.equal(buildCustomerText(events, 1500), `eta ki ache?\n${mediaNote(true)}`);
  assert.equal(buildCustomerText([{ text: "x".repeat(3000), attachmentTypes: ["audio"] }] as unknown as ChannelEventRecord[], 1500).length <= 1500, true);
  assert.equal(buildCustomerText([{ text: "  ", attachmentTypes: [] }] as unknown as ChannelEventRecord[], 1500), "");
});

test("when the AI cannot answer safely, the hold message goes to the customer and the owner is asked", async () => {
  const h = makeHarness({ steps: [{ text: "দাম ৯৫০ টাকা।" }, { text: "দাম ৯৫০ টাকা।" }] });
  await ingestAndProcess(h, ["panjabi dam?"]);
  assert.match(h.messenger.sent[0].text, /মালিককে জানিয়েছি/);
  assert.equal(h.hooks.owner.length, 1);
});

test("the last reply of the day is sent, then the channel closes for the rest of the day", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }], dbOver: { dailyLimit: 1 } });
  await ingestAndProcess(h, ["hi"]);
  assert.equal(h.messenger.sent.length, 1);
  assert.equal(h.hooks.limit, 1);
  assert.equal(h.db.shop.aiState, "limit_reached");
  const next = await h.ingest([customerEvent("another", "m9")]);
  assert.equal(next.skipped.daily_limit, 1);
});

test("an order flow keeps its draft between messages on the channel", async () => {
  const h = makeHarness({
    steps: [
      { calls: [{ name: "update_order_draft", args: { lines: [{ item_id: PANJABI_ID, variant: "L", quantity: 1 }] } }] },
      { text: "ঠিক আছে, নাম ও ফোন নম্বর দিন।" },
    ],
  });
  await ingestAndProcess(h, ["ekta panjabi L size lagbe"]);
  const draft = h.db.conversations.get(h.conversationId()!)!.orderDraft;
  assert.equal(draft.lines?.length, 1);
  assert.equal(h.messenger.sent.length, 1);
});

// ---------------------------------------------------------------------------
// Owner answers
// ---------------------------------------------------------------------------

test("deliverToConversation sends to the customer; refuses disconnected, broken and wrong-channel chats", async () => {
  const h = makeHarness();
  await h.ingest([customerEvent("hi", "m1")]);
  const conversation = (await h.db.getConversation(h.conversationId()!))!;

  await deliverToConversation(h.deps, conversation, "দুই দিনের মধ্যে পাবেন।");
  assert.equal(h.messenger.sent[0].psid, CUSTOMER_PSID);

  h.messenger.failWith = { ok: false, kind: "window_closed", retryable: false, code: 10, message: "x" };
  await assert.rejects(() => deliverToConversation(h.deps, conversation, "x"), /24 hours/);
  h.messenger.failWith = { ok: false, kind: "user_unavailable", retryable: false, code: 551, message: "x" };
  await assert.rejects(() => deliverToConversation(h.deps, conversation, "x"), /cannot be reached/);
  h.messenger.failWith = { ok: false, kind: "token_invalid", retryable: false, code: 190, message: "x" };
  await assert.rejects(() => deliverToConversation(h.deps, conversation, "x"), /Connect the Page again/);
  assert.equal(h.channels.channels.get(h.channelId)!.status, "needs_reconnect");
  await assert.rejects(() => deliverToConversation(h.deps, conversation, "x"), /needs to be renewed/);

  const playground = await h.db.createConversation({ shopId: h.db.shop.id, channel: "playground", customerRef: null });
  await assert.rejects(() => deliverToConversation(h.deps, playground, "x"), /not on Messenger/);
  h.channels.channels.get(h.channelId)!.status = "disconnected";
  await assert.rejects(() => deliverToConversation(h.deps, conversation, "x"), /disconnected/);
});

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

/** A customer who started an order, got the AI's question, and went quiet. */
async function abandonedOrder(h: ReturnType<typeof makeHarness>, lastCustomerAt: Date) {
  const ref = await h.channels.findOrCreateConversation({ channelId: h.channelId, shopId: h.db.shop.id, customerRef: CUSTOMER_PSID });
  await h.db.updateConversation(ref.id, {
    lastCustomerMsgAt: lastCustomerAt.toISOString(),
    orderDraft: { lines: [{ itemId: PANJABI_ID, name: "Cotton Panjabi", variant: "L", quantity: 1, unitPrice: 1450 }], status: "collecting" },
  });
  await h.db.addMessage({ conversationId: ref.id, shopId: h.db.shop.id, role: "customer", text: "panjabi L lagbe" });
  await h.db.addMessage({ conversationId: ref.id, shopId: h.db.shop.id, role: "assistant", text: "আপনার নাম ও ফোন নম্বর দিন।" });
  return ref.id;
}

const at = (iso: string) => new Date(`${iso}+06:00`);

test("reminder: off by default, nothing is sent", async () => {
  const h = makeHarness();
  await abandonedOrder(h, new Date(T0.getTime() - 3 * 3600_000));
  assert.deepEqual(await sendDueReminders(h.deps), { sent: 0, skipped: 0 });
  assert.equal(h.messenger.sent.length, 0);
});

test("reminder: sent once after the owner's delay, counts as an AI reply, never repeated", async () => {
  const h = makeHarness({ channel: { reminderDelayMinutes: 60 } });
  const id = await abandonedOrder(h, new Date(T0.getTime() - 90 * 60_000));
  const first = await sendDueReminders(h.deps);
  assert.equal(first.sent, 1);
  assert.equal(h.messenger.sent.length, 1);
  assert.equal(h.messenger.sent[0].text, reminderText(h.db.shop, "panjabi L lagbe"));
  assert.match(h.messenger.sent[0].text, /অর্ডারটি এখনো সম্পূর্ণ হয়নি/);
  assert.equal(h.db.usage.get("2026-11-18")?.plan, 1);
  assert.equal(h.db.messages.at(-1)!.meta.via, "reminder");
  assert.ok(h.channels.reminderSent.has(id));
  h.clock.now = new Date(T0.getTime() + 3600_000);
  assert.equal((await sendDueReminders(h.deps)).sent, 0);
  assert.equal(h.messenger.sent.length, 1);
});

test("reminder: not before the delay has passed", async () => {
  const h = makeHarness({ channel: { reminderDelayMinutes: 120 } });
  await abandonedOrder(h, new Date(T0.getTime() - 30 * 60_000));
  assert.equal((await sendDueReminders(h.deps)).sent, 0);
  h.clock.now = new Date(T0.getTime() + 100 * 60_000);
  assert.equal((await sendDueReminders(h.deps)).sent, 1);
});

test("reminder: never at night (22:00-08:00), it waits for the morning while the 24 hour window is open", async () => {
  // Customer left at 21:30 Dhaka time; delay 60 minutes, so it is due at 22:30.
  const h = makeHarness({ channel: { reminderDelayMinutes: 60 }, now: at("2026-11-18T23:00:00") });
  await abandonedOrder(h, at("2026-11-18T21:30:00"));
  assert.equal((await sendDueReminders(h.deps)).sent, 0);
  h.clock.now = at("2026-11-19T03:00:00");
  assert.equal((await sendDueReminders(h.deps)).sent, 0);
  assert.equal(h.messenger.sent.length, 0);
  h.clock.now = at("2026-11-19T08:30:00");
  assert.equal((await sendDueReminders(h.deps)).sent, 1);
});

test("reminder: not once the 24 hour window is about to close", async () => {
  const h = makeHarness({ channel: { reminderDelayMinutes: 60 }, now: at("2026-11-19T21:10:00") });
  await abandonedOrder(h, at("2026-11-18T21:30:00"));
  assert.equal((await sendDueReminders(h.deps)).sent, 0);
});

test("reminder: not when the customer wrote last, the owner is asked something, the chat is blocked or silenced", async () => {
  const delay = { channel: { reminderDelayMinutes: 60 } };
  const a = makeHarness(delay);
  const idA = await abandonedOrder(a, new Date(T0.getTime() - 2 * 3600_000));
  await a.db.addMessage({ conversationId: idA, shopId: a.db.shop.id, role: "customer", text: "ar ekta" });
  assert.equal((await sendDueReminders(a.deps)).sent, 0);

  const b = makeHarness(delay);
  const idB = await abandonedOrder(b, new Date(T0.getTime() - 2 * 3600_000));
  await b.db.createOwnerQuestion({ shopId: b.db.shop.id, conversationId: idB, reason: "unknown_info", question: "q", customerMessage: null });
  assert.equal((await sendDueReminders(b.deps)).sent, 0);

  const c = makeHarness(delay);
  const idC = await abandonedOrder(c, new Date(T0.getTime() - 2 * 3600_000));
  await c.channels.setBlocked(c.db.shop.id, idC, true);
  assert.equal((await sendDueReminders(c.deps)).sent, 0);

  const d = makeHarness(delay);
  const idD = await abandonedOrder(d, new Date(T0.getTime() - 2 * 3600_000));
  await d.channels.setSilentUntil(idD, new Date(T0.getTime() + 600_000).toISOString());
  assert.equal((await sendDueReminders(d.deps)).sent, 0);
});

test("reminder: nothing when paused, the daily limit is used up or there is no order in progress", async () => {
  const paused = makeHarness({ channel: { reminderDelayMinutes: 60, paused: true } });
  await abandonedOrder(paused, new Date(T0.getTime() - 2 * 3600_000));
  assert.equal((await sendDueReminders(paused.deps)).sent, 0);

  const spent = makeHarness({ channel: { reminderDelayMinutes: 60 }, dbOver: { dailyLimit: 0, credits: 0 } });
  await abandonedOrder(spent, new Date(T0.getTime() - 2 * 3600_000));
  assert.equal((await sendDueReminders(spent.deps)).sent, 0);

  const empty = makeHarness({ channel: { reminderDelayMinutes: 60 } });
  const ref = await empty.channels.findOrCreateConversation({ channelId: empty.channelId, shopId: empty.db.shop.id, customerRef: "p" });
  await empty.db.updateConversation(ref.id, { lastCustomerMsgAt: new Date(T0.getTime() - 2 * 3600_000).toISOString() });
  assert.equal((await sendDueReminders(empty.deps)).sent, 0);
});

test("reminder: if Meta refuses it, it is still never retried", async () => {
  const h = makeHarness({ channel: { reminderDelayMinutes: 60 } });
  const id = await abandonedOrder(h, new Date(T0.getTime() - 2 * 3600_000));
  h.messenger.failWith = { ok: false, kind: "window_closed", retryable: false, code: 10, message: "x" };
  const r = await sendDueReminders(h.deps);
  assert.equal(r.sent, 0);
  assert.ok(h.channels.reminderSent.has(id));
  assert.notEqual(h.db.messages.at(-1)!.meta.via, "reminder");
});

test("reminder text follows the shop language", () => {
  const shop = { ...makeHarness().db.shop };
  assert.match(reminderText({ ...shop, replyLanguage: "en" }, "x"), /not finished yet/);
  assert.match(reminderText({ ...shop, replyLanguage: "bn" }, "x"), /সম্পূর্ণ/);
  assert.equal(reminderText({ ...shop, replyLanguage: "both" }, "panjabi lagbe").includes("not finished"), true);
  assert.equal(reminderText({ ...shop, replyLanguage: "both" }, "আমার অর্ডার").includes("not finished"), false);
});

// ---------------------------------------------------------------------------
// Sweep
// ---------------------------------------------------------------------------

test("sweep: answers messages that were left waiting, sends due reminders, cleans old events", async () => {
  const h = makeHarness({ steps: [{ text: REPLY }], channel: { reminderDelayMinutes: 60 } });
  await h.ingest([customerEvent("hi", "m1")]);
  const summary = await runSweep(h.deps);
  assert.equal(summary.conversations, 1);
  assert.equal(h.messenger.sent.length, 1);
  assert.equal(h.channels.events[0].status, "done");
  assert.equal(h.channels.events.length, 1, "finished events are kept a while, to dedupe Meta's retries");
  const again = await runSweep(h.deps);
  assert.equal(again.conversations, 0);
  h.clock.now = new Date(T0.getTime() + 49 * 3600_000);
  assert.equal((await runSweep(h.deps)).cleaned.events, 1);
  assert.equal(h.channels.events.length, 0);
});
