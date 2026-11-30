import assert from "node:assert/strict";
import { test } from "node:test";
import { CUSTOMER_PSID, OUR_APP_ID } from "./testing/memory_channel_db.ts";
import { customerEvent, echoEvent, makeHarness, PAGE_INBOX_APP_ID, T0 } from "./testing/harness.ts";

test("a customer message is stored as a waiting event in a conversation on the channel", async () => {
  const h = makeHarness();
  const r = await h.ingest([customerEvent("genji ache ki", "m1")]);
  assert.equal(r.stored, 1);
  assert.equal(r.conversationIds.length, 1);
  const conversation = h.db.conversations.get(r.conversationIds[0])!;
  assert.equal(conversation.channel, "messenger");
  assert.equal(conversation.channelId, h.channelId);
  assert.equal(conversation.customerRef, CUSTOMER_PSID);
  assert.equal(h.channels.events.length, 1);
  assert.equal(h.channels.events[0].status, "pending");
  assert.equal(h.channels.events[0].text, "genji ache ki");
  assert.equal(h.db.messages.length, 0, "the message itself is only saved when the AI turn runs");
});

test("Meta's retry of the same message id is dropped", async () => {
  const h = makeHarness();
  await h.ingest([customerEvent("hi", "m1")]);
  const again = await h.ingest([customerEvent("hi", "m1")]);
  assert.equal(again.stored, 0);
  assert.equal(again.skipped.duplicate, 1);
  assert.equal(h.channels.events.length, 1);
});

test("two quick messages from one customer share one conversation", async () => {
  const h = makeHarness();
  const r = await h.ingest([customerEvent("panjabi", "m1"), customerEvent("size L", "m2")]);
  assert.equal(r.stored, 2);
  assert.equal(r.conversationIds.length, 1);
  assert.equal(h.db.conversations.size, 1);
});

test("unknown Page and disconnected channel: ignored", async () => {
  const h = makeHarness();
  const unknown = await h.ingest([customerEvent("hi", "m1", { pageId: "999" })]);
  assert.equal(unknown.skipped.no_channel, 1);
  const off = makeHarness({ channel: { status: "disconnected" } });
  assert.equal((await off.ingest([customerEvent("hi", "m1")])).skipped.no_channel, 1);
});

test("pause: nothing is read or saved, not even a conversation", async () => {
  for (const channel of [{ paused: true }, { pauseUntil: new Date(T0.getTime() + 3600_000).toISOString() }]) {
    const h = makeHarness({ channel });
    const r = await h.ingest([customerEvent("secret order talk", "m1")]);
    assert.equal(r.skipped.paused, 1);
    assert.equal(h.channels.events.length, 0);
    assert.equal(h.db.conversations.size, 0);
  }
});

test("an expired timed pause no longer blocks", async () => {
  const h = makeHarness({ channel: { pauseUntil: new Date(T0.getTime() - 60_000).toISOString() } });
  assert.equal((await h.ingest([customerEvent("hi", "m1")])).stored, 1);
});

test("schedule: outside the window nothing is stored; inside it works", async () => {
  // 12:00 Wednesday in Dhaka (day 3).
  const outside = makeHarness({ channel: { schedule: [{ day: 3, from: "14:00", to: "20:00" }] } });
  assert.equal((await outside.ingest([customerEvent("hi", "m1")])).skipped.outside_schedule, 1);
  assert.equal(outside.channels.events.length, 0);
  const inside = makeHarness({ channel: { schedule: [{ day: 3, from: "09:00", to: "20:00" }] } });
  assert.equal((await inside.ingest([customerEvent("hi", "m1")])).stored, 1);
});

test("a channel that needs reconnecting stores nothing", async () => {
  const h = makeHarness({ channel: { status: "needs_reconnect" } });
  assert.equal((await h.ingest([customerEvent("hi", "m1")])).skipped.not_connected, 1);
});

test("AI switched off, no plan, or daily limit used up: nothing is stored", async () => {
  const off = makeHarness({ dbOver: { shop: { aiState: "off" } } });
  assert.equal((await off.ingest([customerEvent("hi", "m1")])).skipped.ai_not_active, 1);
  const paused = makeHarness({ dbOver: { shop: { aiState: "paused" } } });
  assert.equal((await paused.ingest([customerEvent("hi", "m1")])).skipped.ai_not_active, 1);
  const noPlan = makeHarness({ dbOver: { dailyLimit: null } });
  assert.equal((await noPlan.ingest([customerEvent("hi", "m1")])).skipped.no_plan, 1);
  const spent = makeHarness({ dbOver: { dailyLimit: 0, credits: 0, shop: { aiState: "limit_reached" } } });
  const r = await spent.ingest([customerEvent("hi", "m1")]);
  assert.equal(r.skipped.daily_limit, 1);
  assert.equal(spent.channels.events.length, 0);
});

test("extra message credits keep the channel open after the plan limit", async () => {
  const h = makeHarness({ dbOver: { dailyLimit: 0, credits: 10 } });
  assert.equal((await h.ingest([customerEvent("hi", "m1")])).stored, 1);
});

test("a blocked customer is not stored; other customers are", async () => {
  const h = makeHarness();
  await h.ingest([customerEvent("hi", "m1")]);
  const id = h.conversationId()!;
  assert.equal(await h.channels.setBlocked(h.db.shop.id, id, true), true);
  const r = await h.ingest([customerEvent("again", "m2"), customerEvent("hello", "m3", { psid: "another" })]);
  assert.equal(r.skipped.blocked, 1);
  assert.equal(r.stored, 1);
  assert.equal(h.channels.events.filter((e) => e.externalId === "m2").length, 0);
});

test("likes and stickers are not answered; pictures are kept for the worker; mixed keeps the text", async () => {
  const h = makeHarness();
  const r = await h.ingest([
    customerEvent(null, "like", { attachmentTypes: ["like"] }),
    customerEvent(null, "sticker", { attachmentTypes: ["sticker"] }),
    customerEvent(null, "pic", { attachmentTypes: ["image"] }),
    customerEvent("eta ki?", "mixed", { attachmentTypes: ["image", "like"] }),
  ]);
  assert.equal(r.skipped.no_content, 2);
  assert.equal(r.stored, 2);
  const pic = h.channels.events.find((e) => e.externalId === "pic")!;
  assert.equal(pic.kind, "attachment");
  assert.deepEqual(pic.attachmentTypes, ["image"]);
  assert.deepEqual(h.channels.events.find((e) => e.externalId === "mixed")!.attachmentTypes, ["image"]);
});

test("download links of pictures and voice messages are stored with the event; likes and stickers are dropped", async () => {
  const h = makeHarness();
  await h.ingest([
    customerEvent("dekhen", "m1", {
      attachmentTypes: ["image", "like", "audio"],
      attachments: [
        { type: "image", url: "https://scontent.xx.fbcdn.net/v/a.jpg" },
        { type: "like", url: null },
        { type: "audio", url: "https://cdn.fbsbx.com/v/clip.mp4" },
      ],
    }),
  ]);
  const stored = h.channels.events[0];
  assert.deepEqual(stored.attachmentTypes, ["image", "audio"]);
  assert.deepEqual(stored.attachments, [
    { type: "image", url: "https://scontent.xx.fbcdn.net/v/a.jpg" },
    { type: "audio", url: "https://cdn.fbsbx.com/v/clip.mp4" },
  ]);
});

test("an owner's own message with a picture keeps no download link", async () => {
  const h = makeHarness();
  await h.ingest([
    echoEvent(null, "e9", PAGE_INBOX_APP_ID, {
      attachmentTypes: ["image"],
      attachments: [{ type: "image", url: "https://scontent.xx.fbcdn.net/v/own.jpg" }],
    }),
  ]);
  assert.deepEqual(h.channels.events[0].attachments, []);
});

test("very long text is cut to what the database accepts", async () => {
  const h = makeHarness();
  await h.ingest([customerEvent("a".repeat(9000), "long")]);
  assert.equal(h.channels.events[0].text!.length, 4000);
});

test("owner writes in the Page inbox: AI goes quiet in that chat and the message is kept as the owner's", async () => {
  const h = makeHarness({ channel: { silenceMinutes: 45 } });
  const r = await h.ingest([echoEvent("ji, ami dekhchi", "e1", PAGE_INBOX_APP_ID)]);
  assert.equal(r.silenced, 1);
  assert.equal(r.stored, 0);
  const conversation = [...h.db.conversations.values()][0];
  assert.equal(conversation.silentUntil, new Date(T0.getTime() + 45 * 60_000).toISOString());
  assert.deepEqual(h.db.messages.map((m) => [m.role, m.text]), [["owner", "ji, ami dekhchi"]]);
  assert.equal(h.channels.events[0].kind, "echo");
  assert.equal(h.channels.events[0].status, "done");
});

test("echoes of our own replies never silence the AI", async () => {
  const h = makeHarness();
  const r = await h.ingest([echoEvent("our reply", "e1", OUR_APP_ID)]);
  assert.equal(r.silenced, 0);
  assert.equal(r.skipped.own_echo, 1);
  assert.equal(h.db.conversations.size, 0);
});

test("an echo without an app id is not treated as the owner (it could be our own reply)", async () => {
  const h = makeHarness();
  const r = await h.ingest([echoEvent("who sent this", "e1", null)]);
  assert.equal(r.silenced, 0);
  assert.equal(r.skipped.echo_without_app_id, 1);
});

test("the same echo delivered twice silences once", async () => {
  const h = makeHarness();
  await h.ingest([echoEvent("hello", "e1", PAGE_INBOX_APP_ID)]);
  const again = await h.ingest([echoEvent("hello", "e1", PAGE_INBOX_APP_ID)]);
  assert.equal(again.silenced, 0);
  assert.equal(again.skipped.duplicate, 1);
  assert.equal(h.db.messages.length, 1);
});

test("an echo on a paused channel changes nothing", async () => {
  const h = makeHarness({ channel: { paused: true } });
  const r = await h.ingest([echoEvent("hello", "e1", PAGE_INBOX_APP_ID)]);
  assert.equal(r.skipped.paused, 1);
  assert.equal(h.db.conversations.size, 0);
});
