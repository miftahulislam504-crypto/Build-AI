import assert from "node:assert/strict";
import { test } from "node:test";
import type { MetaConfig } from "../channels/config.ts";
import { makeChannel } from "../channels/testing/memory_channel_db.ts";
import {
  completeWhatsAppSignup,
  disconnectWhatsAppChannel,
  getSignupPageConfig,
  getWhatsAppSignupStatus,
  refreshWhatsAppInfo,
  SIGNUP_TTL_MS,
  startWhatsAppSignup,
  type WaConnectDeps,
} from "./connect.ts";
import { makeWaHarness, WABA_ID } from "./testing/helpers.ts";

const META = { appId: "APP1", appSecret: "SECRET1", verifyToken: "v", tokenKey: "k", graphVersion: "v26.0", loginConfigId: null } as unknown as MetaConfig;
const NEW_PHONE = "555000111222333";
const NEW_WABA = "777000111222333";

function setup(options: Parameters<typeof makeWaHarness>[0] = {}) {
  const h = makeWaHarness(options);
  h.channels.channelLimit = 3;
  const deps: WaConnectDeps = {
    channels: h.channels,
    wa: h.wa,
    api: h.api,
    meta: META,
    signup: { appId: "APP1", configId: "CFG1", graphVersion: "v26.0", coexistence: true },
    encrypt: async (plain) => `enc:${plain}`,
    getToken: h.deps.getToken,
    now: () => h.clock.now,
    pageUrl: "https://app.example.com/wa-connect.html",
    apiUrl: "https://abc.supabase.co/functions/v1/whatsapp-connect",
  };
  return { h, deps };
}

async function nonceOf(deps: WaConnectDeps, shopId: string) {
  const started = await startWhatsAppSignup(deps, shopId);
  assert.equal(started.ok, true);
  if (!started.ok) throw new Error("unreachable");
  const url = new URL(started.connectUrl);
  return { started, nonce: url.searchParams.get("n")! };
}

const finish = (over: Record<string, unknown> = {}) => ({
  event: "FINISH",
  code: "CODE1",
  wabaId: NEW_WABA,
  phoneNumberId: NEW_PHONE,
  ...over,
});

test("starting a signup returns the page address with a secret nonce and the function address", async () => {
  const { h, deps } = setup();
  const { started, nonce } = await nonceOf(deps, h.db.shop.id);
  assert.match(nonce, /^[0-9a-f]{64}$/);
  const url = new URL(started.ok ? started.connectUrl : "");
  assert.equal(url.origin + url.pathname, "https://app.example.com/wa-connect.html");
  assert.equal(url.searchParams.get("f"), "https://abc.supabase.co/functions/v1/whatsapp-connect");
  assert.equal(started.ok && started.expiresInSeconds, SIGNUP_TTL_MS / 1000);
  assert.equal((await getWhatsAppSignupStatus(deps, h.db.shop.id, started.ok ? started.stateId : "")).status, "waiting");
});

test("the page gets only public settings, and only for a live WhatsApp signup", async () => {
  const { h, deps } = setup();
  const { nonce } = await nonceOf(deps, h.db.shop.id);
  assert.deepEqual(await getSignupPageConfig(deps, nonce), { ok: true, appId: "APP1", configId: "CFG1", graphVersion: "v26.0", coexistence: true });
  assert.equal((await getSignupPageConfig(deps, "0".repeat(64))).ok, false);

  const facebook = await h.channels.createOAuthState({ shopId: h.db.shop.id, nonce: "f".repeat(64), expiresAt: new Date(h.clock.now.getTime() + 60_000).toISOString() });
  assert.equal((await getSignupPageConfig(deps, facebook.nonce)).ok, false);

  h.clock.now = new Date(h.clock.now.getTime() + SIGNUP_TTL_MS + 1000);
  assert.equal((await getSignupPageConfig(deps, nonce)).ok, false);
});

test("a finished signup: code exchanged, account subscribed, number registered with a PIN, channel saved, app told", async () => {
  const { h, deps } = setup();
  const { started, nonce } = await nonceOf(deps, h.db.shop.id);
  const stateId = started.ok ? started.stateId : "";

  assert.deepEqual(await completeWhatsAppSignup(deps, nonce, finish()), { ok: true });
  assert.deepEqual(h.api.calls, ["exchange:CODE1", `subscribe:${NEW_WABA}`, `register:${NEW_PHONE}`, `info:${NEW_PHONE}`]);
  assert.match(h.api.registeredPins[0], /^[0-9]{6}$/);

  const status = await getWhatsAppSignupStatus(deps, h.db.shop.id, stateId);
  assert.equal(status.status, "ready");
  if (status.status !== "ready") return;
  const channel = h.channels.channels.get(status.channelId)!;
  assert.equal(channel.type, "whatsapp");
  assert.equal(channel.externalId, NEW_PHONE);
  assert.equal(channel.wabaId, NEW_WABA);
  assert.equal(channel.name, "Rongdhonu Shop");
  assert.equal(channel.displayPhone, "+880 1712-345678");
  assert.equal(channel.nameStatus, "APPROVED");
  assert.equal(channel.waMode, "ads_only");
  assert.equal(channel.waCoexistence, false);
  assert.equal(h.channels.secrets.get(channel.id), "enc:BUSINESS_TOKEN");

  // The state is gone after the app has been told, and the nonce cannot be used again.
  assert.equal((await getWhatsAppSignupStatus(deps, h.db.shop.id, stateId)).status, "expired");
  assert.equal((await completeWhatsAppSignup(deps, nonce, finish())).ok, false);
});

test("a number that also runs in the WhatsApp Business app is not registered again", async () => {
  const { h, deps } = setup();
  const { started, nonce } = await nonceOf(deps, h.db.shop.id);
  const result = await completeWhatsAppSignup(deps, nonce, finish({ event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" }));
  assert.equal(result.ok, true);
  assert.ok(!h.api.calls.some((c) => c.startsWith("register:")));
  const status = await getWhatsAppSignupStatus(deps, h.db.shop.id, started.ok ? started.stateId : "");
  if (status.status !== "ready") throw new Error("expected ready");
  assert.equal(h.channels.channels.get(status.channelId)!.waCoexistence, true);
});

test("cancelled, errored and incomplete signups end with a clear message and make no Meta call", async () => {
  for (const [over, message] of [
    [{ event: "CANCEL" }, /cancelled/],
    [{ event: "ERROR" }, /could not finish/],
    [{ code: null }, /did not return/],
    [{ wabaId: "abc" }, /did not return/],
    [{ phoneNumberId: null }, /did not return/],
  ] as Array<[Record<string, unknown>, RegExp]>) {
    const { h, deps } = setup();
    const { started, nonce } = await nonceOf(deps, h.db.shop.id);
    const result = await completeWhatsAppSignup(deps, nonce, finish(over));
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, message);
    assert.deepEqual(h.api.calls, []);
    const status = await getWhatsAppSignupStatus(deps, h.db.shop.id, started.ok ? started.stateId : "");
    assert.equal(status.status, "error");
  }
});

test("failed Meta steps end the signup with a message and save no channel", async () => {
  const exchange = setup();
  exchange.h.api.exchange = { ok: false, error: "Invalid verification code", code: 100 };
  const n1 = await nonceOf(exchange.deps, exchange.h.db.shop.id);
  const r1 = await completeWhatsAppSignup(exchange.deps, n1.nonce, finish());
  assert.equal(r1.ok, false);
  assert.deepEqual(exchange.h.api.calls, ["exchange:CODE1"]);

  const subscribe = setup();
  subscribe.h.api.subscribe = { ok: false, error: "Permissions error", code: 200 };
  const n2 = await nonceOf(subscribe.deps, subscribe.h.db.shop.id);
  const r2 = await completeWhatsAppSignup(subscribe.deps, n2.nonce, finish());
  assert.equal(r2.ok, false);
  assert.ok(!subscribe.h.api.calls.some((c) => c.startsWith("register:")));

  const register = setup();
  register.h.api.register = { ok: false, error: "Number not eligible", code: 133006 };
  const n3 = await nonceOf(register.deps, register.h.db.shop.id);
  const r3 = await completeWhatsAppSignup(register.deps, n3.nonce, finish());
  assert.equal(r3.ok, false);
  for (const s of [exchange, subscribe, register]) {
    assert.equal([...s.h.channels.channels.values()].filter((c) => c.externalId === NEW_PHONE).length, 0);
  }
});

test("the plan's channel limit and numbers of other shops are respected", async () => {
  const limited = setup();
  limited.h.channels.channelLimit = 1;
  const a = await nonceOf(limited.deps, limited.h.db.shop.id);
  const r = await completeWhatsAppSignup(limited.deps, a.nonce, finish());
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /allows 1 connected channel/);
  assert.deepEqual(limited.h.api.calls, ["exchange:CODE1"]);

  const taken = setup();
  taken.h.channels.channels.set("other", makeChannel("another-shop", { id: "other", type: "whatsapp", externalId: NEW_PHONE, status: "connected" }));
  const b = await nonceOf(taken.deps, taken.h.db.shop.id);
  const r2 = await completeWhatsAppSignup(taken.deps, b.nonce, finish());
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.match(r2.error, /another EZ Sales AI shop/);
});

test("connecting a number that was disconnected before brings the same channel back with its settings", async () => {
  const { h, deps } = setup();
  const old = makeChannel(h.db.shop.id, { id: "old-wa", type: "whatsapp", externalId: NEW_PHONE, status: "disconnected", waMode: "ads_and_direct" });
  h.channels.channels.set(old.id, old);
  const { started, nonce } = await nonceOf(deps, h.db.shop.id);
  assert.equal((await completeWhatsAppSignup(deps, nonce, finish())).ok, true);
  const status = await getWhatsAppSignupStatus(deps, h.db.shop.id, started.ok ? started.stateId : "");
  if (status.status !== "ready") throw new Error("expected ready");
  assert.equal(status.channelId, "old-wa");
  assert.equal(h.channels.channels.get("old-wa")!.status, "connected");
});

test("another shop cannot read the signup status", async () => {
  const { h, deps } = setup();
  const { started } = await nonceOf(deps, h.db.shop.id);
  assert.equal((await getWhatsAppSignupStatus(deps, "other-shop", started.ok ? started.stateId : "")).status, "expired");
});

test("disconnect stops the AI at once, deletes the token and tells Meta only when the account has no other number", async () => {
  const { h, deps } = setup();
  const second = makeChannel(h.db.shop.id, { id: "wa-2", type: "whatsapp", externalId: "222", wabaId: WABA_ID, status: "connected" });
  h.channels.channels.set(second.id, second);
  h.channels.secrets.set(second.id, "enc");

  const first = await disconnectWhatsAppChannel(deps, h.channel());
  assert.deepEqual(first, { unsubscribed: false });
  assert.equal(h.channel().status, "disconnected");
  assert.equal(h.channels.secrets.has(h.waChannelId), false);
  assert.ok(!h.api.calls.some((c) => c.startsWith("unsubscribe:")));

  const last = await disconnectWhatsAppChannel(deps, h.channels.channels.get("wa-2")!);
  assert.deepEqual(last, { unsubscribed: true });
  assert.ok(h.api.calls.includes(`unsubscribe:${WABA_ID}`));
});

test("refresh reads the display name status again and keeps the saved number when Meta does not answer", async () => {
  const { h, deps } = setup();
  h.api.phone = { ok: true, value: { displayPhone: "+880 1712-345678", verifiedName: "Rongdhonu Shop", nameStatus: "PENDING_REVIEW", onBusinessApp: null } };
  assert.deepEqual(await refreshWhatsAppInfo(deps, h.channel()), { ok: true, nameStatus: "PENDING_REVIEW" });
  assert.equal(h.channel().nameStatus, "PENDING_REVIEW");

  h.api.phone = { ok: false, error: "Unsupported get request", code: 100 };
  const failed = await refreshWhatsAppInfo(deps, h.channel());
  assert.equal(failed.ok, false);
  assert.equal(h.channel().nameStatus, "PENDING_REVIEW");

  h.channels.secrets.delete(h.waChannelId);
  assert.equal((await refreshWhatsAppInfo(deps, h.channel())).ok, false);
});
