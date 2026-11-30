import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_WHATSAPP_CONFIG, loadWhatsAppConfig, signupConfigFromEnv } from "./config.ts";
import {
  decideReply,
  directAllowed,
  directRemaining,
  enforceFreeLimit,
  isFreeWindowOpen,
  nearLimit,
  newFreeWindow,
  recordWhatsAppSend,
  usableAllowance,
  utcMonth,
} from "./gate.ts";
import { makeWaHarness, waAd } from "./testing/helpers.ts";
import type { WaConversationState, WaUsage } from "./types.ts";

const CONFIG = DEFAULT_WHATSAPP_CONFIG;
const NOW = new Date("2026-11-18T06:00:00Z");
const hours = (h: number) => new Date(NOW.getTime() + h * 3600_000).toISOString();
const usage = (over: Partial<WaUsage> = {}): WaUsage => ({ month: "2026-11", serviceSent: 0, billedSeen: 0, nearNotified: false, stoppedNotified: false, ...over });
const window = (over: Partial<WaConversationState> = {}): WaConversationState => ({
  adRef: null,
  fepStartedAt: hours(-1),
  fepExpiresAt: hours(71),
  fepRepliedAt: null,
  ...over,
});

test("the month is the UTC month", () => {
  assert.equal(utcMonth(new Date("2026-11-30T23:59:00Z")), "2026-11");
  assert.equal(utcMonth(new Date("2026-12-01T00:00:00Z")), "2026-12");
});

test("a free window opens at the ad message and lasts the configured hours", () => {
  const w = newFreeWindow(NOW.getTime(), CONFIG);
  assert.equal(w.startedAt, NOW.toISOString());
  assert.equal(w.expiresAt, hours(72));
});

test("free window: open before the end, closed after it, closed without a start", () => {
  assert.equal(isFreeWindowOpen(window(), CONFIG, NOW), true);
  assert.equal(isFreeWindowOpen(window({ fepExpiresAt: hours(-0.1) }), CONFIG, NOW), false);
  assert.equal(isFreeWindowOpen({ adRef: null, fepStartedAt: null, fepExpiresAt: null, fepRepliedAt: null }, CONFIG, NOW), false);
});

test("without a first reply the window only counts for 24 hours after the ad message", () => {
  const late = window({ fepStartedAt: hours(-25), fepExpiresAt: hours(47) });
  assert.equal(isFreeWindowOpen(late, CONFIG, NOW), false);
  assert.equal(isFreeWindowOpen({ ...late, fepRepliedAt: hours(-24.5) }, CONFIG, NOW), true);
});

test("the usable allowance is the free limit minus the buffer", () => {
  assert.equal(usableAllowance(CONFIG), 900);
  assert.equal(directRemaining(usage({ serviceSent: 250 }), CONFIG), 650);
  assert.equal(directRemaining(usage({ serviceSent: 5000 }), CONFIG), 0);
});

test("direct chats stop at the buffer and as soon as Meta reports a billed message", () => {
  assert.equal(directAllowed(usage({ serviceSent: 899 }), CONFIG), true);
  assert.equal(directAllowed(usage({ serviceSent: 900 }), CONFIG), false);
  assert.equal(directAllowed(usage({ serviceSent: 10, billedSeen: 1 }), CONFIG), false);
  assert.equal(nearLimit(usage({ serviceSent: 719 }), CONFIG), false);
  assert.equal(nearLimit(usage({ serviceSent: 720 }), CONFIG), true);
});

test("decideReply: ads only answers an open window and nothing else", () => {
  const base = { channel: { waMode: "ads_only" as const }, usage: usage(), config: CONFIG, now: NOW };
  assert.deepEqual(decideReply({ ...base, state: window() }), { allow: true, free: true });
  assert.deepEqual(decideReply({ ...base, state: window({ fepExpiresAt: hours(-1) }) }), { allow: false, reason: "not_ad_chat" });
  assert.deepEqual(decideReply({ ...base, state: { adRef: null, fepStartedAt: null, fepExpiresAt: null, fepRepliedAt: null } }), { allow: false, reason: "not_ad_chat" });
});

test("decideReply: direct mode answers direct chats (not free) until the allowance is used", () => {
  const none = { adRef: null, fepStartedAt: null, fepExpiresAt: null, fepRepliedAt: null };
  const base = { channel: { waMode: "ads_and_direct" as const }, state: none, config: CONFIG, now: NOW };
  assert.deepEqual(decideReply({ ...base, usage: usage({ serviceSent: 10 }) }), { allow: true, free: false });
  assert.deepEqual(decideReply({ ...base, usage: usage({ serviceSent: 900 }) }), { allow: false, reason: "free_limit" });
  // An ad chat inside its free window is still answered when the allowance is used up.
  assert.deepEqual(decideReply({ ...base, state: window(), usage: usage({ serviceSent: 900 }) }), { allow: true, free: true });
});

test("settings: defaults, overrides and sanity limits", () => {
  assert.deepEqual(loadWhatsAppConfig(() => undefined), CONFIG);
  const c = loadWhatsAppConfig((n) =>
    ({ WHATSAPP_FREE_SERVICE_MESSAGES: "500", WHATSAPP_FREE_BUFFER: "50", WHATSAPP_FEP_WINDOW_HOURS: "9999", WHATSAPP_NEAR_RATIO: "7", WHATSAPP_FIRST_REPLY_HOURS: "abc" })[n]
  );
  assert.equal(c.freeServiceMessages, 500);
  assert.equal(c.freeBuffer, 50);
  assert.equal(c.fepWindowHours, 168);
  assert.equal(c.nearRatio, 0.8);
  assert.equal(c.firstReplyHours, 24);
  assert.equal(loadWhatsAppConfig((n) => ({ WHATSAPP_FREE_BUFFER: "5000" })[n]).freeBuffer, 100);
});

test("signup settings need the configuration id; coexistence is on unless switched off", () => {
  assert.equal(signupConfigFromEnv(() => undefined, "app", "v25.0"), null);
  assert.deepEqual(signupConfigFromEnv((n) => ({ META_WA_CONFIG_ID: "cfg1" })[n], "app", "v25.0"), { appId: "app", configId: "cfg1", graphVersion: "v25.0", coexistence: true });
  assert.equal(signupConfigFromEnv((n) => ({ META_WA_CONFIG_ID: "cfg1", META_WA_COEXISTENCE: "0" })[n], "app", "v25.0")!.coexistence, false);
});

test("enforceFreeLimit: warns once near the limit, switches to ads only at the limit and tells the owner once", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  const deps = { db: h.wa, config: h.waConfig, now: () => h.clock.now, notify: h.deps.whatsapp!.notify };
  const channel = h.channel();

  assert.equal(await enforceFreeLimit(deps, channel, usage({ serviceSent: 100 })), "ads_and_direct");
  assert.equal(h.notices.length, 0);

  await enforceFreeLimit(deps, channel, usage({ serviceSent: 730 }));
  await enforceFreeLimit(deps, channel, usage({ serviceSent: 731 }));
  assert.deepEqual(h.notices.map((n) => n.kind), ["near"]);
  assert.equal(h.channel().waMode, "ads_and_direct");

  assert.equal(await enforceFreeLimit(deps, channel, usage({ serviceSent: 900 })), "ads_only");
  assert.equal(h.channel().waMode, "ads_only");
  assert.deepEqual(h.notices.map((n) => n.kind), ["near", "stopped"]);
  assert.equal(h.notices[1].mode, "ads_only");
});

test("enforceFreeLimit leaves an ads only channel alone", async () => {
  const h = makeWaHarness({ mode: "ads_only" });
  const deps = { db: h.wa, config: h.waConfig, now: () => h.clock.now, notify: h.deps.whatsapp!.notify };
  assert.equal(await enforceFreeLimit(deps, h.channel(), usage({ serviceSent: 5000 })), "ads_only");
  assert.equal(h.notices.length, 0);
});

test("recordWhatsAppSend: a reply in an open window is free and marks the first reply; others are counted", async () => {
  const h = makeWaHarness({ mode: "ads_and_direct" });
  const deps = { db: h.wa, config: h.waConfig, now: () => h.clock.now, notify: h.deps.whatsapp!.notify };
  const r = await h.ingestWa([waAd("hi", "m1", { timestamp: h.clock.now.getTime() })]);
  const conversationId = r.conversationIds[0];

  await recordWhatsAppSend(deps, h.channel(), conversationId);
  assert.ok((await h.wa.getConversationState(conversationId)).fepRepliedAt);
  assert.equal((await h.wa.getUsage(h.waChannelId, "2026-11")).serviceSent, 0);

  // A chat without a free window counts.
  const other = await h.channels.findOrCreateConversation({ channelId: h.waChannelId, shopId: h.channel().shopId, customerRef: "8801999999999", channelType: "whatsapp" });
  await recordWhatsAppSend(deps, h.channel(), other.id);
  await recordWhatsAppSend(deps, h.channel(), other.id);
  assert.equal((await h.wa.getUsage(h.waChannelId, "2026-11")).serviceSent, 2);
});
