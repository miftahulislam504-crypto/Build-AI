import assert from "node:assert/strict";
import { test } from "node:test";
import type { MetaConfig } from "../channels/config.ts";
import type { MediaFetch } from "../media/fetch.ts";
import { classifyWhatsAppFailure, createWhatsAppApi } from "./api.ts";
import type { HttpFetch } from "./types.ts";

const META = { appId: "APP1", appSecret: "SECRET1", verifyToken: "v", tokenKey: "k", graphVersion: "v25.0", loginConfigId: null } as unknown as MetaConfig;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function http(responses: Array<{ status: number; body: unknown } | "throw">) {
  const calls: Call[] = [];
  const fetchFn: HttpFetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift() ?? { status: 500, body: {} };
    if (next === "throw") throw new Error("network down");
    return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body, text: async () => JSON.stringify(next.body) };
  };
  return { calls, fetchFn };
}

const noMedia: MediaFetch = async () => {
  throw new Error("no media expected");
};

function make(responses: Array<{ status: number; body: unknown } | "throw">, maxChars = 1900, media: MediaFetch = noMedia) {
  const h = http(responses);
  const sleeps: number[] = [];
  const api = createWhatsAppApi(h.fetchFn, media, META, async (ms) => void sleeps.push(ms), maxChars);
  return { ...h, api, sleeps };
}

const ok = (id = "wamid.1") => ({ status: 200, body: { messages: [{ id }] } });
const err = (status: number, code: number, message = "boom") => ({ status, body: { error: { code, message } } });

test("sendText posts a plain text message with the token in the Authorization header", async () => {
  const { api, calls } = make([ok("wamid.77")]);
  const outcome = await api.sendText({ phoneNumberId: "PN1", token: "TOK", to: "8801712345678", text: "জি, আছে।" });
  assert.deepEqual(outcome, { ok: true, messageId: "wamid.77" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://graph.facebook.com/v25.0/PN1/messages");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.Authorization, "Bearer TOK");
  assert.ok(!calls[0].url.includes("TOK"));
  assert.deepEqual(calls[0].body, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: "8801712345678",
    type: "text",
    text: { preview_url: false, body: "জি, আছে।" },
  });
});

test("a long reply is split into several messages in order, and stops at the first failure", async () => {
  const text = "one two three. ".repeat(10).trim();
  const split = make([ok("a"), ok("b"), ok("c"), ok("d")], 60);
  const done = await split.api.sendText({ phoneNumberId: "PN1", token: "T", to: "1", text });
  assert.equal(done.ok, true);
  assert.ok(split.calls.length >= 2);
  const joined = split.calls.map((c) => (c.body as { text: { body: string } }).text.body).join(" ");
  assert.equal(joined.replace(/\s+/g, " "), text.replace(/\s+/g, " "));

  const stopped = make([ok("a"), err(400, 131026)], 60);
  const failed = await stopped.api.sendText({ phoneNumberId: "PN1", token: "T", to: "1", text });
  assert.equal(failed.ok, false);
  assert.equal(stopped.calls.length, 2);
});

test("failures are sorted into the kinds the worker knows", () => {
  const kind = (status: number, code: number | null) => classifyWhatsAppFailure(status, { code, subcode: null, message: "m" });
  assert.equal(kind(400, 131047).kind, "window_closed");
  assert.equal(kind(400, 131026).kind, "user_unavailable");
  assert.equal(kind(401, 190).kind, "token_invalid");
  assert.equal(kind(403, 200).kind, "permission");
  assert.equal(kind(403, 131031).kind, "permission");
  assert.equal(kind(400, 133010).kind, "permission");
  assert.equal(kind(429, 130429).kind, "rate_limited");
  assert.equal(kind(400, 131056).kind, "rate_limited");
  assert.equal(kind(500, null).kind, "transient");
  assert.equal(kind(400, 131000).kind, "transient");
  assert.equal(kind(400, 131009).kind, "rejected");
  assert.equal(kind(400, 131047).retryable, false);
  assert.equal(kind(429, 130429).retryable, true);
});

test("a temporary failure is retried after a short wait; a permanent one is not", async () => {
  const retry = make([err(500, 131016), ok("wamid.9")]);
  assert.deepEqual(await retry.api.sendText({ phoneNumberId: "PN1", token: "T", to: "1", text: "hi" }), { ok: true, messageId: "wamid.9" });
  assert.deepEqual(retry.sleeps, [600]);

  const gone = make([err(400, 131047, "Re-engagement message")]);
  const outcome = await gone.api.sendText({ phoneNumberId: "PN1", token: "T", to: "1", text: "hi" });
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.equal(outcome.kind, "window_closed");
  assert.equal(gone.calls.length, 1);

  const down = make(["throw", "throw", "throw"]);
  const failed = await down.api.sendText({ phoneNumberId: "PN1", token: "T", to: "1", text: "hi" });
  assert.equal(failed.ok, false);
  assert.equal(down.calls.length, 3);
});

test("an empty reply sends nothing", async () => {
  const { api, calls } = make([]);
  assert.deepEqual(await api.sendText({ phoneNumberId: "PN1", token: "T", to: "1", text: "   " }), { ok: true, messageId: null });
  assert.equal(calls.length, 0);
});

test("exchangeCode asks Meta for the business token and returns only the token", async () => {
  const good = make([{ status: 200, body: { access_token: "BIZ_TOKEN", token_type: "bearer" } }]);
  assert.deepEqual(await good.api.exchangeCode("CODE1"), { ok: true, value: "BIZ_TOKEN" });
  const url = new URL(good.calls[0].url);
  assert.equal(url.pathname, "/v25.0/oauth/access_token");
  assert.equal(url.searchParams.get("client_id"), "APP1");
  assert.equal(url.searchParams.get("client_secret"), "SECRET1");
  assert.equal(url.searchParams.get("code"), "CODE1");

  const bad = make([err(400, 100, "Invalid verification code")]);
  const r = await bad.api.exchangeCode("X");
  assert.equal(r.ok, false);
  const none = make([{ status: 200, body: {} }]);
  assert.equal((await none.api.exchangeCode("X")).ok, false);
  const down = make(["throw"]);
  assert.equal((await down.api.exchangeCode("X")).ok, false);
});

test("subscribe, unsubscribe and register use the right endpoints with the token in a header", async () => {
  const m = make([{ status: 200, body: { success: true } }, { status: 200, body: { success: true } }, { status: 200, body: { success: true } }]);
  assert.equal((await m.api.subscribeWaba("WABA1", "TOK")).ok, true);
  assert.equal((await m.api.registerPhone("PN1", "TOK", "123456")).ok, true);
  assert.equal((await m.api.unsubscribeWaba("WABA1", "TOK")).ok, true);
  assert.deepEqual(m.calls.map((c) => [c.method, c.url.replace("https://graph.facebook.com/v25.0", "")]), [
    ["POST", "/WABA1/subscribed_apps"],
    ["POST", "/PN1/register"],
    ["DELETE", "/WABA1/subscribed_apps"],
  ]);
  assert.deepEqual(m.calls[1].body, { messaging_product: "whatsapp", pin: "123456" });
  assert.ok(m.calls.every((c) => c.headers.Authorization === "Bearer TOK" && !c.url.includes("TOK")));

  const refused = make([err(400, 100, "Permissions error")]);
  const r = await refused.api.subscribeWaba("WABA1", "TOK");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, 100);
});

test("getPhoneInfo reads the shown number, the verified name and the display name status", async () => {
  const m = make([{ status: 200, body: { display_phone_number: "+880 1712-345678", verified_name: "Rongdhonu Shop", name_status: "PENDING_REVIEW", is_on_biz_app: true } }]);
  const r = await m.api.getPhoneInfo("PN1", "TOK");
  assert.deepEqual(r, { ok: true, value: { displayPhone: "+880 1712-345678", verifiedName: "Rongdhonu Shop", nameStatus: "PENDING_REVIEW", onBusinessApp: true } });
  assert.ok(m.calls[0].url.includes("fields="));
  assert.equal(m.calls[0].headers.Authorization, "Bearer TOK");
});

test("downloadMedia asks Meta for the link, then downloads it with the token", async () => {
  const requests: Array<{ url: string; headers?: Record<string, string> }> = [];
  const media: MediaFetch = async (url, init) => {
    requests.push({ url, headers: init?.headers });
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    return { ok: true, status: 200, headers: { get: (n: string) => ({ "content-type": "image/jpeg", "content-length": String(bytes.length) })[n.toLowerCase()] ?? null }, arrayBuffer: async () => bytes.buffer as ArrayBuffer };
  };
  const m = make([{ status: 200, body: { url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1", mime_type: "image/jpeg", file_size: 7 } }], 1900, media);
  const r = await m.api.downloadMedia({ token: "TOK", mediaId: "MEDIA1", maxBytes: 1000, timeoutMs: 1000 });
  assert.equal(r.ok, true);
  assert.equal(m.calls[0].url, "https://graph.facebook.com/v25.0/MEDIA1");
  assert.equal(m.calls[0].headers.Authorization, "Bearer TOK");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers?.Authorization, "Bearer TOK");
});

test("downloadMedia refuses a link on another host, a file that is too large and a failed lookup", async () => {
  let downloads = 0;
  const media: MediaFetch = async () => {
    downloads++;
    throw new Error("must not be called");
  };
  const evil = make([{ status: 200, body: { url: "https://evil.example.com/x", file_size: 5 } }], 1900, media);
  assert.deepEqual(await evil.api.downloadMedia({ token: "TOK", mediaId: "M", maxBytes: 1000, timeoutMs: 1000 }), { ok: false, reason: "bad_url" });

  const big = make([{ status: 200, body: { url: "https://lookaside.fbsbx.com/x", file_size: 5000 } }], 1900, media);
  assert.deepEqual(await big.api.downloadMedia({ token: "TOK", mediaId: "M", maxBytes: 1000, timeoutMs: 1000 }), { ok: false, reason: "too_large" });

  const missing = make([err(404, 100)], 1900, media);
  assert.deepEqual(await missing.api.downloadMedia({ token: "TOK", mediaId: "M", maxBytes: 1000, timeoutMs: 1000 }), { ok: false, reason: "http_error" });

  const down = make(["throw"], 1900, media);
  assert.deepEqual(await down.api.downloadMedia({ token: "TOK", mediaId: "M", maxBytes: 1000, timeoutMs: 1000 }), { ok: false, reason: "network" });
  assert.equal(downloads, 0);
});
