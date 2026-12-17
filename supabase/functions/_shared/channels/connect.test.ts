import assert from "node:assert/strict";
import { test } from "node:test";
import { makeDb, TEST_SHOP } from "../ai/testing/fixtures.ts";
import { connectPage, type ConnectDeps, disconnectChannelFlow, getLoginStatus, handleDataDeletion, handleFacebookCallback, LOGIN_TTL_MS, startFacebookLogin } from "./connect.ts";
import { encryptText, importTokenKey, decryptText } from "./crypto.ts";
import type { MetaConfig } from "./config.ts";
import type { HttpFetch } from "./types.ts";
import { CHANNEL_ID, makeChannel, MemoryChannelDb, PAGE_ID } from "./testing/memory_channel_db.ts";

const META: MetaConfig = { appId: "555", appSecret: "secret", verifyToken: "v", tokenKey: "k", graphVersion: "v26.0", loginConfigId: null };
const T0 = new Date("2026-11-18T06:00:00Z");
const SHOP = TEST_SHOP.id;

type Reply = { status?: number; body?: unknown } | Error;

async function setup(opts: { withChannel?: boolean; fbReplies?: Reply[] } = {}) {
  const db = makeDb();
  const channels = new MemoryChannelDb(db, opts.withChannel ? makeChannel(SHOP) : undefined, () => T0);
  const key = await importTokenKey(Buffer.alloc(32, 3).toString("base64"));
  const replies = [...(opts.fbReplies ?? [])];
  const calls: Array<{ url: string; method: string; body: string | undefined }> = [];
  const fetchFn: HttpFetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body });
    const next = replies.shift() ?? { body: { success: true } };
    if (next instanceof Error) throw next;
    const status = next.status ?? 200;
    return { ok: status < 300, status, json: async () => next.body ?? {}, text: async () => "" };
  };
  const logs: string[] = [];
  const deps: ConnectDeps = {
    channels,
    meta: META,
    fetchFn,
    encrypt: (plain) => encryptText(key, plain),
    decrypt: (stored) => decryptText(key, stored),
    getToken: async (id) => {
      const stored = channels.secrets.get(id);
      return stored ? decryptText(key, stored) : null;
    },
    now: () => T0,
    redirectUri: "https://proj.supabase.co/functions/v1/facebook-callback",
    log: (m) => logs.push(m),
  };
  return { db, channels, deps, calls, logs, key };
}

const loginReplies = (pages: Array<{ id: string; name: string; access_token: string }>): Reply[] => [
  { body: { access_token: "short" } },
  { body: { access_token: "long" } },
  { body: { id: "fbuser-1" } },
  { body: { data: pages } },
];

test("start: a login URL with an unguessable state, and a record that expires", async () => {
  const { deps, channels } = await setup();
  const out = await startFacebookLogin(deps, SHOP);
  assert.ok(out.ok);
  if (!out.ok) return;
  const url = new URL(out.loginUrl);
  assert.equal(url.searchParams.get("redirect_uri"), deps.redirectUri);
  const state = url.searchParams.get("state")!;
  assert.match(state, /^[0-9a-f]{64}$/);
  assert.notEqual(state, out.stateId, "the app never learns the secret state");
  const record = await channels.getOAuthStateByNonce(state);
  assert.equal(record!.shopId, SHOP);
  assert.equal(new Date(record!.expiresAt).getTime() - T0.getTime(), LOGIN_TTL_MS);
});

test("callback: pages are kept encrypted and the status becomes ready; the app sees names, never tokens", async () => {
  const { deps, channels } = await setup({ fbReplies: loginReplies([{ id: "P1", name: "Rongdhonu", access_token: "SECRET-PAGE-TOKEN" }]) });
  const start = await startFacebookLogin(deps, SHOP);
  if (!start.ok) throw new Error("start failed");
  const nonce = new URL(start.loginUrl).searchParams.get("state")!;

  assert.equal(await handleFacebookCallback(deps, { state: nonce, code: "CODE", error: null }), "ok");
  const stored = channels.oauthStates.get(start.stateId)!;
  assert.equal(stored.status, "ready");
  assert.ok(!stored.pagesCiphertext!.includes("SECRET-PAGE-TOKEN"));
  assert.equal(stored.fbUserId, "fbuser-1");

  const status = await getLoginStatus(deps, SHOP, start.stateId);
  assert.deepEqual(status, { status: "ready", pages: [{ id: "P1", name: "Rongdhonu", connected: null }] });
  assert.ok(!JSON.stringify(status).includes("SECRET-PAGE-TOKEN"));
});

test("callback: unknown, reused, expired, cancelled, empty and failed logins", async () => {
  const a = await setup();
  assert.equal(await handleFacebookCallback(a.deps, { state: null, code: "c", error: null }), "expired");
  assert.equal(await handleFacebookCallback(a.deps, { state: "nope", code: "c", error: null }), "expired");

  const b = await setup({ fbReplies: loginReplies([{ id: "P1", name: "One", access_token: "t" }]) });
  const sb = await startFacebookLogin(b.deps, SHOP);
  if (!sb.ok) throw new Error();
  const nonceB = new URL(sb.loginUrl).searchParams.get("state")!;
  assert.equal(await handleFacebookCallback(b.deps, { state: nonceB, code: "c", error: null }), "ok");
  assert.equal(await handleFacebookCallback(b.deps, { state: nonceB, code: "c", error: null }), "expired", "a state works once");

  const c = await setup();
  const sc = await startFacebookLogin(c.deps, SHOP);
  if (!sc.ok) throw new Error();
  const nonceC = new URL(sc.loginUrl).searchParams.get("state")!;
  c.deps.now = () => new Date(T0.getTime() + LOGIN_TTL_MS + 1000);
  assert.equal(await handleFacebookCallback(c.deps, { state: nonceC, code: "c", error: null }), "expired");

  const d = await setup();
  const sd = await startFacebookLogin(d.deps, SHOP);
  if (!sd.ok) throw new Error();
  assert.equal(await handleFacebookCallback(d.deps, { state: new URL(sd.loginUrl).searchParams.get("state")!, code: null, error: "access_denied" }), "cancelled");
  assert.deepEqual(await getLoginStatus(d.deps, SHOP, sd.stateId), { status: "error", error: "Facebook login was cancelled." });

  const e = await setup({ fbReplies: loginReplies([]) });
  const se = await startFacebookLogin(e.deps, SHOP);
  if (!se.ok) throw new Error();
  assert.equal(await handleFacebookCallback(e.deps, { state: new URL(se.loginUrl).searchParams.get("state")!, code: "c", error: null }), "no_pages");

  const f = await setup({ fbReplies: [{ status: 400, body: { error: { code: 100, message: "Invalid verification code format." } } }] });
  const sf = await startFacebookLogin(f.deps, SHOP);
  if (!sf.ok) throw new Error();
  assert.equal(await handleFacebookCallback(f.deps, { state: new URL(sf.loginUrl).searchParams.get("state")!, code: "BADCODE", error: null }), "failed");
  const st = await getLoginStatus(f.deps, SHOP, sf.stateId);
  assert.equal(st.status, "error");
  assert.ok(f.logs.every((l) => !l.includes("BADCODE")), "the code is never logged");
});

test("status: another shop cannot read a login; waiting and expired are reported", async () => {
  const { deps, channels } = await setup();
  const start = await startFacebookLogin(deps, SHOP);
  if (!start.ok) throw new Error();
  assert.deepEqual(await getLoginStatus(deps, SHOP, start.stateId), { status: "waiting" });
  assert.deepEqual(await getLoginStatus(deps, "other-shop", start.stateId), { status: "expired" });
  assert.deepEqual(await getLoginStatus(deps, SHOP, "unknown"), { status: "expired" });
  channels.oauthStates.get(start.stateId)!.expiresAt = new Date(T0.getTime() - 1).toISOString();
  assert.deepEqual(await getLoginStatus(deps, SHOP, start.stateId), { status: "expired" });
});

async function readyLogin(h: Awaited<ReturnType<typeof setup>>, pages: Array<{ id: string; name: string; access_token: string }>) {
  h.deps.fetchFn = (await setup({ fbReplies: loginReplies(pages) })).deps.fetchFn;
  const start = await startFacebookLogin(h.deps, SHOP);
  if (!start.ok) throw new Error();
  await handleFacebookCallback(h.deps, { state: new URL(start.loginUrl).searchParams.get("state")!, code: "c", error: null });
  return start.stateId;
}

test("connect: subscribes the Page, stores the encrypted token, creates the channel, clears the login", async () => {
  const h = await setup();
  const stateId = await readyLogin(h, [{ id: "P1", name: "Rongdhonu", access_token: "PAGE-TOKEN-1" }]);
  const calls: Array<{ url: string; body?: string }> = [];
  h.deps.fetchFn = async (url, init) => {
    calls.push({ url, body: init?.body });
    return { ok: true, status: 200, json: async () => ({ success: true }), text: async () => "" };
  };
  const out = await connectPage(h.deps, SHOP, stateId, "P1");
  assert.ok(out.ok);
  if (!out.ok) return;
  assert.equal(calls[0].url, "https://graph.facebook.com/v26.0/P1/subscribed_apps");
  assert.equal(JSON.parse(calls[0].body!).access_token, "PAGE-TOKEN-1");
  const channel = h.channels.channels.get(out.channelId)!;
  assert.equal(channel.externalId, "P1");
  assert.equal(channel.status, "connected");
  assert.equal(channel.fbUserId, "fbuser-1");
  assert.ok(!h.channels.secrets.get(out.channelId)!.includes("PAGE-TOKEN-1"));
  assert.equal(await h.deps.getToken(out.channelId), "PAGE-TOKEN-1");
  assert.equal(h.channels.oauthStates.size, 0);
});

test("connect: a Page that was not shared, an unfinished or someone else's login are refused", async () => {
  const h = await setup();
  const stateId = await readyLogin(h, [{ id: "P1", name: "One", access_token: "t" }]);
  const wrongPage = await connectPage(h.deps, SHOP, stateId, "P2");
  assert.equal(wrongPage.ok, false);
  const otherShop = await connectPage(h.deps, "other-shop", stateId, "P1");
  assert.equal(otherShop.ok, false);
  const waiting = await startFacebookLogin(h.deps, SHOP);
  if (!waiting.ok) throw new Error();
  const early = await connectPage(h.deps, SHOP, waiting.stateId, "P1");
  assert.equal(early.ok, false);
  assert.equal(h.channels.channels.size, 0);
});

test("connect: a Page already used by another shop is refused, also when the database reports the clash", async () => {
  const other = await setup({ withChannel: true });
  other.channels.channels.get(CHANNEL_ID)!.shopId = "someone-else";
  const stateId = await readyLogin(other, [{ id: PAGE_ID, name: "Taken", access_token: "t" }]);
  const direct = await connectPage(other.deps, SHOP, stateId, PAGE_ID);
  assert.deepEqual(direct, { ok: false, error: "This Page is already connected to another EZ Sales AI shop." });

  const race = await setup();
  race.channels.takenPages.add("P9");
  const id2 = await readyLogin(race, [{ id: "P9", name: "Raced", access_token: "t" }]);
  const raced = await connectPage(race.deps, SHOP, id2, "P9");
  assert.equal(raced.ok, false);
});

test("connect: the plan's Page limit applies, but renewing a broken connection does not count", async () => {
  const full = await setup({ withChannel: true });
  const stateId = await readyLogin(full, [{ id: "P2", name: "Second", access_token: "t" }]);
  const refused = await connectPage(full.deps, SHOP, stateId, "P2");
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.error, /plan allows 1 connected Page/);

  const renew = await setup({ withChannel: true });
  renew.channels.channels.get(CHANNEL_ID)!.status = "needs_reconnect";
  const id2 = await readyLogin(renew, [{ id: PAGE_ID, name: "Renamed Page", access_token: "NEW-TOKEN" }]);
  const ok = await connectPage(renew.deps, SHOP, id2, PAGE_ID);
  assert.ok(ok.ok);
  assert.equal(renew.channels.channels.size, 1);
  assert.equal(renew.channels.channels.get(CHANNEL_ID)!.status, "connected");
  assert.equal(renew.channels.channels.get(CHANNEL_ID)!.name, "Renamed Page");
  assert.equal(await renew.deps.getToken(CHANNEL_ID), "NEW-TOKEN");

  const bigger = await setup({ withChannel: true });
  bigger.channels.channelLimit = 2;
  const id3 = await readyLogin(bigger, [{ id: "P2", name: "Second", access_token: "t" }]);
  assert.ok((await connectPage(bigger.deps, SHOP, id3, "P2")).ok);
  assert.equal(bigger.channels.channels.size, 2);
});

test("connect: a disconnected Page of the same shop is brought back, keeping its settings", async () => {
  const h = await setup({ withChannel: true });
  h.channels.channels.get(CHANNEL_ID)!.silenceMinutes = 90;
  await disconnectChannelFlow(h.deps, (await h.channels.getChannel(CHANNEL_ID))!);
  const stateId = await readyLogin(h, [{ id: PAGE_ID, name: "Back again", access_token: "t2" }]);
  const out = await connectPage(h.deps, SHOP, stateId, PAGE_ID);
  assert.ok(out.ok);
  assert.equal(h.channels.channels.size, 1);
  const c = h.channels.channels.get(CHANNEL_ID)!;
  assert.equal(c.status, "connected");
  assert.equal(c.silenceMinutes, 90);
});

test("connect: when Facebook refuses the subscription nothing is saved", async () => {
  const h = await setup();
  const stateId = await readyLogin(h, [{ id: "P1", name: "One", access_token: "t" }]);
  h.deps.fetchFn = async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 200, message: "Requires pages_manage_metadata permission" } }), text: async () => "" });
  const out = await connectPage(h.deps, SHOP, stateId, "P1");
  assert.equal(out.ok, false);
  if (!out.ok) assert.match(out.error, /pages_manage_metadata/);
  assert.equal(h.channels.channels.size, 0);
  assert.equal(h.channels.oauthStates.size, 1, "the owner can try again without logging in again");
});

test("disconnect: token deleted, Facebook told, waiting messages dropped unread, AI stops at once", async () => {
  const h = await setup({ withChannel: true });
  h.channels.secrets.set(CHANNEL_ID, await h.deps.encrypt("PAGE-TOKEN"));
  const conversation = await h.channels.findOrCreateConversation({ channelId: CHANNEL_ID, shopId: SHOP, customerRef: "u1" });
  await h.channels.insertEvent({ channelId: CHANNEL_ID, shopId: SHOP, conversationId: conversation.id, externalId: "m1", kind: "text", text: "private words", attachmentTypes: [], eventTime: null, status: "pending" });

  const out = await disconnectChannelFlow(h.deps, (await h.channels.getChannel(CHANNEL_ID))!);
  assert.deepEqual(out, { unsubscribed: true });
  assert.equal(h.channels.secrets.has(CHANNEL_ID), false);
  assert.equal(h.channels.channels.get(CHANNEL_ID)!.status, "disconnected");
  assert.equal(h.channels.channels.get(CHANNEL_ID)!.fbUserId, null);
  assert.equal(h.channels.events[0].status, "skipped");
  assert.equal(h.channels.events[0].text, null);
  assert.equal(await h.channels.findChannelByPage(PAGE_ID), null, "new messages for this Page are ignored");
});

test("disconnect: still completes when Facebook or the token fails", async () => {
  const h = await setup({ withChannel: true });
  h.channels.secrets.set(CHANNEL_ID, await h.deps.encrypt("T"));
  h.deps.fetchFn = async () => {
    throw new Error("offline");
  };
  assert.deepEqual(await disconnectChannelFlow(h.deps, (await h.channels.getChannel(CHANNEL_ID))!), { unsubscribed: false });
  assert.equal(h.channels.channels.get(CHANNEL_ID)!.status, "disconnected");

  const broken = await setup({ withChannel: true });
  broken.channels.secrets.set(CHANNEL_ID, "v1.garbage.garbage");
  await disconnectChannelFlow(broken.deps, (await broken.channels.getChannel(CHANNEL_ID))!);
  assert.equal(broken.channels.channels.get(CHANNEL_ID)!.status, "disconnected");
  assert.equal(broken.channels.secrets.has(CHANNEL_ID), false);
});

test("data deletion: disconnects every Page that Facebook user connected and records a code", async () => {
  const h = await setup({ withChannel: true });
  h.channels.secrets.set(CHANNEL_ID, await h.deps.encrypt("T"));
  const result = await handleDataDeletion(h.deps, "fbuser1", "deletion");
  assert.equal(result.removed, 1);
  assert.match(result.code, /^[0-9a-f]{24}$/);
  assert.equal(h.channels.channels.get(CHANNEL_ID)!.status, "disconnected");
  assert.equal(h.channels.secrets.size, 0);
  assert.deepEqual(await h.channels.getDeletionRequest(result.code), { kind: "deletion", channelsRemoved: 1, createdAt: T0.toISOString() });

  const none = await handleDataDeletion(h.deps, "unknown-user", "deauthorize");
  assert.equal(none.removed, 0);
});
