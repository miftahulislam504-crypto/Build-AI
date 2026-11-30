import assert from "node:assert/strict";
import { test } from "node:test";
import { T0 } from "../channels/testing/harness.ts";
import { AD, CUSTOMER_WA, makeWaHarness, waAd, waCustomer, waEcho, waStatus } from "./testing/helpers.ts";

const hours = (h: number) => T0.getTime() + h * 3600_000;

test("ads only: a direct message is not read, not stored and not answered", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  const r = await h.ingestWa([waCustomer("panjabi ache?", "m1")]);
  assert.equal(r.stored, 0);
  assert.deepEqual(r.skipped, { not_ad_chat: 1 });
  assert.equal(h.channels.events.filter((e) => e.kind !== "echo").length, 0);
  assert.equal(h.db.messages.length, 0);
});

test("an ad message is stored, starts the free window and saves the name and the ad", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  const r = await h.ingestWa([waAd("panjabi ache?", "m1", { timestamp: T0.getTime() })]);
  assert.equal(r.stored, 1);
  assert.equal(r.conversationIds.length, 1);
  const id = r.conversationIds[0];
  assert.equal(h.db.conversations.get(id)!.channel, "whatsapp");
  assert.equal(h.db.conversations.get(id)!.customerRef, CUSTOMER_WA);
  assert.equal(h.db.conversations.get(id)!.customerName, "Rahim");
  const state = await h.wa.getConversationState(id);
  assert.deepEqual(state.adRef, AD);
  assert.equal(state.fepStartedAt, T0.toISOString());
  assert.equal(state.fepExpiresAt, new Date(hours(72)).toISOString());
  assert.equal(state.fepRepliedAt, null);
});

test("follow-up messages without the ad are answered while the window is open, and not after it", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  await h.ingestWa([waAd("hi", "m1", { timestamp: T0.getTime() })]);
  assert.equal((await h.ingestWa([waCustomer("dam koto?", "m2")])).stored, 1);

  h.clock.now = new Date(hours(73));
  const late = await h.ingestWa([waCustomer("ar ekta prosno", "m3")]);
  assert.equal(late.stored, 0);
  assert.deepEqual(late.skipped, { not_ad_chat: 1 });
});

test("an ad message that was never answered within 24 hours does not open a free window", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  const r = await h.ingestWa([waAd("hi", "m1", { timestamp: hours(-25) })]);
  assert.equal(r.stored, 0);
  assert.deepEqual(r.skipped, { not_ad_chat: 1 });
});

test("a new ad click after the window ended starts a new window", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  await h.ingestWa([waAd("hi", "m1", { timestamp: T0.getTime() })]);
  h.clock.now = new Date(hours(80));
  const r = await h.ingestWa([waAd("hi again", "m2", { timestamp: hours(80) })]);
  assert.equal(r.stored, 1);
  const state = await h.wa.getConversationState(r.conversationIds[0]);
  assert.equal(state.fepStartedAt, new Date(hours(80)).toISOString());
  assert.equal(state.fepExpiresAt, new Date(hours(152)).toISOString());
});

test("direct mode answers direct messages while the allowance lasts", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  const r = await h.ingestWa([waCustomer("panjabi ache?", "m1")]);
  assert.equal(r.stored, 1);
  assert.equal((await h.wa.getConversationState(r.conversationIds[0])).fepStartedAt, null);
});

test("direct mode: at the limit the message is not stored, the mode switches to ads only and the owner is told once", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  await h.wa.addUsage(h.waChannelId, "2026-11", { sent: 900 });
  const r = await h.ingestWa([waCustomer("hello", "m1"), waCustomer("anyone there?", "m2")]);
  assert.equal(r.stored, 0);
  assert.deepEqual(r.skipped, { free_limit: 2 });
  assert.equal(h.channel().waMode, "ads_only");
  assert.deepEqual(h.notices.map((n) => n.kind), ["stopped"]);
});

test("direct mode: an ad chat is still answered after the allowance is used up", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  await h.wa.addUsage(h.waChannelId, "2026-11", { sent: 900 });
  const r = await h.ingestWa([waAd("hi", "m1", { timestamp: T0.getTime() })]);
  assert.equal(r.stored, 1);
});

test("a billed service message reported by Meta switches direct chats off at once", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  const free = await h.ingestWa([waStatus({ pricing: { billable: false, category: "service", type: "free_customer_service" } })]);
  assert.deepEqual(free.skipped, { status: 1 });
  assert.equal(h.channel().waMode, "ads_and_direct");

  const billed = await h.ingestWa([waStatus({ pricing: { billable: true, category: "service", type: "regular" } })]);
  assert.deepEqual(billed.skipped, { billed_service_message: 1 });
  assert.equal(h.channel().waMode, "ads_only");
  assert.equal((await h.wa.getUsage(h.waChannelId, "2026-11")).billedSeen, 1);
  assert.deepEqual(h.notices.map((n) => n.kind), ["stopped"]);
});

test("the owner writing in the WhatsApp Business app silences the AI in that chat and is saved as an owner message", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  const r = await h.ingestWa([waEcho("ji bhai, ache", "e1")]);
  assert.equal(r.silenced, 1);
  assert.equal(r.stored, 0);
  const conversation = [...h.db.conversations.values()][0];
  assert.equal(conversation.channel, "whatsapp");
  assert.equal(new Date(conversation.silentUntil!).getTime(), T0.getTime() + 30 * 60_000);
  assert.deepEqual(h.db.messages.map((m) => [m.role, m.text]), [["owner", "ji bhai, ache"]]);

  const again = await h.ingestWa([waEcho("ji bhai, ache", "e1")]);
  assert.equal(again.silenced, 0);
  assert.deepEqual(again.skipped, { duplicate: 1 });
});

test("pause, a blocked customer, an empty daily limit and an AI that is off stop messages before they are stored", async () => {
  const paused = makeWaHarness({ mode: "ads_and_direct", channel: { paused: true } });
  assert.equal((await paused.ingestWa([waCustomer("hi", "m1")])).stored, 0);
  assert.equal(paused.db.messages.length, 0);

  const off = makeWaHarness({ mode: "ads_and_direct" });
  off.db.shop.aiState = "off";
  assert.deepEqual((await off.ingestWa([waCustomer("hi", "m1")])).skipped, { ai_not_active: 1 });

  const blocked = makeWaHarness({ mode: "ads_and_direct" });
  const ref = await blocked.channels.findOrCreateConversation({ channelId: blocked.waChannelId, shopId: blocked.db.shop.id, customerRef: CUSTOMER_WA, channelType: "whatsapp" });
  await blocked.channels.setBlocked(blocked.db.shop.id, ref.id, true);
  assert.deepEqual((await blocked.ingestWa([waCustomer("hi", "m1")])).skipped, { blocked: 1 });
});

test("the same message twice is stored once; likes and stickers are not answered; unknown numbers are ignored", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  const r = await h.ingestWa([
    waCustomer("hi", "m1"),
    waCustomer("hi", "m1"),
    waCustomer(null, "m2", { attachments: [{ type: "sticker", url: null }] }),
    waCustomer(null, "m3", { attachments: [{ type: "like", url: null }] }),
    waCustomer("hi", "m4", { phoneNumberId: "999" }),
  ]);
  assert.equal(r.stored, 1);
  assert.deepEqual(r.skipped, { duplicate: 1, no_content: 2, no_channel: 1 });
});

test("pictures and voice notes are stored with their media ids", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  await h.ingestWa([
    waCustomer(null, "m1", { attachments: [{ type: "image", url: null, mediaId: "IMG1", mime: "image/jpeg" }] }),
    waCustomer(null, "m2", { attachments: [{ type: "audio", url: null, mediaId: "AUD1", mime: "audio/ogg" }] }),
  ]);
  const stored = h.channels.events.map((e) => [e.kind, e.attachments]);
  assert.deepEqual(stored, [
    ["attachment", [{ type: "image", url: null, mediaId: "IMG1", mime: "image/jpeg" }]],
    ["attachment", [{ type: "audio", url: null, mediaId: "AUD1", mime: "audio/ogg" }]],
  ]);
});

test("a display name update is passed on without touching any chat", async () => {
  const h = makeWaHarness();
  const r = await h.ingestWa([{ kind: "name_update", wabaId: "WABA9", phoneNumberId: null }, { kind: "name_update", wabaId: "WABA9", phoneNumberId: null }]);
  assert.deepEqual(r.nameUpdates, ["WABA9"]);
  assert.equal(r.stored, 0);
});
