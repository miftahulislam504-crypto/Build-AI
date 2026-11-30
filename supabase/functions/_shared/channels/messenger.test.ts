import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLoginUrl,
  classifySendFailure,
  createMessengerApi,
  exchangeLoginCode,
  MetaApiError,
  splitMessage,
  subscribePage,
  unsubscribePage,
} from "./messenger.ts";
import type { HttpFetch } from "./types.ts";

type Reply = { status?: number; body?: unknown } | Error;

function fakeFetch(replies: Reply[]) {
  const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
  const fn: HttpFetch = async (url, init) => {
    calls.push({ url, init });
    const next = replies.shift();
    if (next === undefined) throw new Error("no reply prepared");
    if (next instanceof Error) throw next;
    const status = next.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => next.body ?? {}, text: async () => JSON.stringify(next.body ?? {}) };
  };
  return { fn, calls };
}

const noSleep = async () => {};
const err = (code: number, subcode?: number, message = "boom") => ({ error: { code, error_subcode: subcode, message } });

test("classifySendFailure: the kinds the worker acts on", () => {
  assert.equal(classifySendFailure(400, { code: 190, subcode: null, message: "" }).kind, "token_invalid");
  assert.equal(classifySendFailure(400, { code: 10, subcode: 2018278, message: "" }).kind, "window_closed");
  assert.equal(classifySendFailure(400, { code: 10, subcode: null, message: "" }).kind, "permission");
  assert.equal(classifySendFailure(400, { code: 200, subcode: null, message: "" }).kind, "permission");
  assert.equal(classifySendFailure(400, { code: 551, subcode: null, message: "" }).kind, "user_unavailable");
  assert.equal(classifySendFailure(400, { code: 100, subcode: 2018001, message: "" }).kind, "user_unavailable");
  const rate = classifySendFailure(400, { code: 613, subcode: null, message: "" });
  assert.equal(rate.kind, "rate_limited");
  assert.equal(rate.retryable, true);
  assert.equal(classifySendFailure(503, { code: null, subcode: null, message: "" }).retryable, true);
  assert.equal(classifySendFailure(400, { code: 100, subcode: null, message: "" }).kind, "rejected");
  assert.equal(classifySendFailure(400, { code: 100, subcode: null, message: "" }).retryable, false);
});

test("splitMessage: short text stays whole, long text is cut at natural places and loses nothing", () => {
  assert.deepEqual(splitMessage("  hello  ", 50), ["hello"]);
  assert.deepEqual(splitMessage("   ", 50), []);
  const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
  const parts = splitMessage(long, 200);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 200, `part too long: ${p.length}`);
  assert.equal(parts.join(" ").replace(/\s+/g, " "), long.replace(/\s+/g, " "));
  const bengali = Array.from({ length: 80 }, () => "আপনার অর্ডারটি গ্রহণ করা হয়েছে।").join(" ");
  const bp = splitMessage(bengali, 300);
  for (const p of bp) assert.ok(p.length <= 300);
  assert.equal(bp.join(" ").replace(/\s+/g, " "), bengali);
  const noSpaces = "x".repeat(450);
  assert.deepEqual(splitMessage(noSpaces, 200).map((p) => p.length), [200, 200, 50]);
});

test("sendText: body carries the token, not the URL; message type is RESPONSE", async () => {
  const { fn, calls } = fakeFetch([{ body: { recipient_id: "U1", message_id: "mid.1" } }]);
  const api = createMessengerApi(fn, "v26.0", noSleep);
  const out = await api.sendText({ pageId: "P1", token: "TOKEN", psid: "U1", text: "hello" });
  assert.deepEqual(out, { ok: true, messageId: "mid.1" });
  assert.equal(calls[0].url, "https://graph.facebook.com/v26.0/P1/messages");
  assert.ok(!calls[0].url.includes("TOKEN"));
  const body = JSON.parse(calls[0].init!.body!);
  assert.deepEqual(body, { recipient: { id: "U1" }, messaging_type: "RESPONSE", message: { text: "hello" }, access_token: "TOKEN" });
});

test("sendText: retries a temporary failure, stops at a final one, gives up after three tries", async () => {
  const a = fakeFetch([{ status: 503, body: err(2) }, { body: { message_id: "ok" } }]);
  const ra = await createMessengerApi(a.fn, "v26.0", noSleep).sendText({ pageId: "P", token: "T", psid: "U", text: "x" });
  assert.equal(ra.ok, true);
  assert.equal(a.calls.length, 2);

  const b = fakeFetch([{ status: 400, body: err(190, undefined, "Invalid OAuth access token") }, { body: {} }]);
  const rb = await createMessengerApi(b.fn, "v26.0", noSleep).sendText({ pageId: "P", token: "T", psid: "U", text: "x" });
  assert.equal(rb.ok, false);
  if (!rb.ok) assert.equal(rb.kind, "token_invalid");
  assert.equal(b.calls.length, 1);

  const c = fakeFetch([new Error("network"), new Error("network"), new Error("network")]);
  const rc = await createMessengerApi(c.fn, "v26.0", noSleep).sendText({ pageId: "P", token: "T", psid: "U", text: "x" });
  assert.equal(rc.ok, false);
  assert.equal(c.calls.length, 3);
});

test("sendText: a long reply goes out as several messages in order; the first failure stops it", async () => {
  const { fn, calls } = fakeFetch([{ body: { message_id: "1" } }, { body: { message_id: "2" } }]);
  const api = createMessengerApi(fn, "v26.0", noSleep, 100);
  const out = await api.sendText({ pageId: "P", token: "T", psid: "U", text: `${"a".repeat(90)}\n\n${"b".repeat(90)}` });
  assert.deepEqual(out, { ok: true, messageId: "2" });
  assert.deepEqual(calls.map((c) => JSON.parse(c.init!.body!).message.text[0]), ["a", "b"]);

  const failing = fakeFetch([{ body: { message_id: "1" } }, { status: 400, body: err(100) }]);
  const out2 = await createMessengerApi(failing.fn, "v26.0", noSleep, 100).sendText({ pageId: "P", token: "T", psid: "U", text: `${"a".repeat(90)}\n\n${"b".repeat(90)}` });
  assert.equal(out2.ok, false);
});

test("fetchName: uses a header for the token, returns null on any problem", async () => {
  const ok = fakeFetch([{ body: { name: "  Rahim Uddin  " } }]);
  assert.equal(await createMessengerApi(ok.fn, "v26.0", noSleep).fetchName({ token: "T", psid: "U1" }), "Rahim Uddin");
  assert.equal(ok.calls[0].init!.headers!.Authorization, "Bearer T");
  assert.ok(!ok.calls[0].url.includes("T&"));
  assert.equal(await createMessengerApi(fakeFetch([{ status: 400, body: err(100) }]).fn, "v26.0", noSleep).fetchName({ token: "T", psid: "U" }), null);
  assert.equal(await createMessengerApi(fakeFetch([new Error("x")]).fn, "v26.0", noSleep).fetchName({ token: "T", psid: "U" }), null);
  assert.equal(await createMessengerApi(fakeFetch([{ body: {} }]).fn, "v26.0", noSleep).fetchName({ token: "T", psid: "U" }), null);
});

test("buildLoginUrl: scopes by default, config_id for Facebook Login for Business", () => {
  const base = { appId: "123", redirectUri: "https://x.supabase.co/functions/v1/facebook-callback", state: "abc", graphVersion: "v26.0" };
  const classic = new URL(buildLoginUrl({ ...base, loginConfigId: null }));
  assert.equal(classic.origin + classic.pathname, "https://www.facebook.com/v26.0/dialog/oauth");
  assert.equal(classic.searchParams.get("client_id"), "123");
  assert.equal(classic.searchParams.get("state"), "abc");
  assert.equal(classic.searchParams.get("response_type"), "code");
  assert.equal(classic.searchParams.get("scope"), "pages_show_list,pages_messaging,pages_manage_metadata");
  assert.equal(classic.searchParams.get("config_id"), null);
  assert.equal(classic.searchParams.get("redirect_uri"), base.redirectUri);
  const business = new URL(buildLoginUrl({ ...base, loginConfigId: "cfg9" }));
  assert.equal(business.searchParams.get("config_id"), "cfg9");
  assert.equal(business.searchParams.get("scope"), null);
});

test("exchangeLoginCode: code, long-lived token, user id, pages with tokens (paged)", async () => {
  const { fn, calls } = fakeFetch([
    { body: { access_token: "short" } },
    { body: { access_token: "long" } },
    { body: { id: "fbu1" } },
    { body: { data: [{ id: "P1", name: "Page One", access_token: "pt1" }, { id: "P2", name: "No token" }], paging: { next: "https://graph.facebook.com/v26.0/me/accounts?after=x" } } },
    { body: { data: [{ id: "P3", name: "Page Three", access_token: "pt3" }] } },
  ]);
  const out = await exchangeLoginCode(fn, { appId: "A", appSecret: "S", graphVersion: "v26.0" }, "CODE", "https://r");
  assert.equal(out.fbUserId, "fbu1");
  assert.deepEqual(out.pages, [
    { id: "P1", name: "Page One", accessToken: "pt1" },
    { id: "P3", name: "Page Three", accessToken: "pt3" },
  ]);
  assert.ok(calls[0].url.includes("code=CODE") && calls[0].url.includes("redirect_uri="));
  assert.ok(calls[1].url.includes("grant_type=fb_exchange_token") && calls[1].url.includes("fb_exchange_token=short"));
  assert.equal(calls[2].init!.headers!.Authorization, "Bearer long");
});

test("exchangeLoginCode: Meta errors become MetaApiError; a foreign paging URL is not followed", async () => {
  const bad = fakeFetch([{ status: 400, body: err(100, undefined, "Invalid verification code format.") }]);
  await assert.rejects(
    () => exchangeLoginCode(bad.fn, { appId: "A", appSecret: "S", graphVersion: "v26.0" }, "x", "https://r"),
    (e: unknown) => e instanceof MetaApiError && e.code === 100,
  );
  const evil = fakeFetch([
    { body: { access_token: "s" } },
    { body: { access_token: "l" } },
    { body: { id: "u" } },
    { body: { data: [{ id: "P1", name: "One", access_token: "t" }], paging: { next: "https://evil.example/steal" } } },
  ]);
  const out = await exchangeLoginCode(evil.fn, { appId: "A", appSecret: "S", graphVersion: "v26.0" }, "c", "https://r");
  assert.equal(out.pages.length, 1);
  assert.equal(evil.calls.length, 4);
});

test("subscribePage and unsubscribePage", async () => {
  const ok = fakeFetch([{ body: { success: true } }]);
  await subscribePage(ok.fn, "v26.0", "P1", "TOK");
  assert.equal(ok.calls[0].url, "https://graph.facebook.com/v26.0/P1/subscribed_apps");
  const sent = JSON.parse(ok.calls[0].init!.body!);
  assert.equal(sent.subscribed_fields, "messages,messaging_postbacks,message_echoes");
  assert.equal(sent.access_token, "TOK");

  await assert.rejects(() => subscribePage(fakeFetch([{ status: 400, body: err(200, undefined, "Permissions error") }]).fn, "v26.0", "P1", "T"), /Permissions error/);

  const del = fakeFetch([{ body: { success: true } }]);
  assert.deepEqual(await unsubscribePage(del.fn, "v26.0", "P1", "TOK"), { ok: true });
  assert.equal(del.calls[0].init!.method, "DELETE");
  const failed = await unsubscribePage(fakeFetch([{ status: 400, body: err(190, undefined, "expired") }]).fn, "v26.0", "P1", "T");
  assert.equal(failed.ok, false);
  const thrown = await unsubscribePage(fakeFetch([new Error("offline")]).fn, "v26.0", "P1", "T");
  assert.deepEqual(thrown, { ok: false, error: "offline" });
});
