import assert from "node:assert/strict";
import { test } from "node:test";
import { apiLimitsFromEnv, clientAddress, DEFAULT_API_LIMITS, rateHit, readJsonBody } from "./ratelimit.ts";

const headers = (h: Record<string, string>) => ({ get: (name: string) => h[name.toLowerCase()] ?? null });

test("limits come from settings, with safe fallbacks", () => {
  assert.deepEqual(apiLimitsFromEnv(() => undefined), DEFAULT_API_LIMITS);
  assert.equal(apiLimitsFromEnv((n) => ({ API_RATE_PER_KEY_PER_MINUTE: "30" })[n]).perKeyPerMinute, 30);
  assert.equal(apiLimitsFromEnv((n) => ({ API_RATE_PER_KEY_PER_MINUTE: "0" })[n]).perKeyPerMinute, DEFAULT_API_LIMITS.perKeyPerMinute);
  assert.equal(apiLimitsFromEnv((n) => ({ API_MAX_BODY_BYTES: "abc" })[n]).maxBodyBytes, DEFAULT_API_LIMITS.maxBodyBytes);
});

test("the address is the first forwarded address", () => {
  assert.equal(clientAddress(headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" })), "203.0.113.5");
  assert.equal(clientAddress(headers({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.1.1.1" })), "198.51.100.7");
  assert.equal(clientAddress(headers({})), "unknown");
});

test("a refused request carries the wait time", async () => {
  const sb = { rpc: async () => ({ data: { allowed: false, hits: 5, retry_after: 17 }, error: null }) };
  assert.deepEqual(await rateHit(sb, "key:1", 3), { allowed: false, retryAfter: 17 });
});

test("an allowed request passes", async () => {
  const sb = { rpc: async () => ({ data: { allowed: true, hits: 1, retry_after: 59 }, error: null }) };
  assert.equal((await rateHit(sb, "key:1", 3)).allowed, true);
});

test("a broken counter lets the request through instead of taking the API down", async () => {
  assert.equal((await rateHit({ rpc: async () => ({ data: null, error: { message: "down" } }) }, "k", 1)).allowed, true);
  assert.equal((await rateHit({ rpc: async () => { throw new Error("network"); } }, "k", 1)).allowed, true);
});

test("a body over the limit is refused by its header and by its real length", async () => {
  const big = "x".repeat(2000);
  const byHeader = await readJsonBody({ headers: headers({ "content-length": "2000" }), text: async () => big }, 1000);
  assert.deepEqual(byHeader, { ok: false, status: 413, error: "The request is larger than 1000 bytes." });
  const byLength = await readJsonBody({ headers: headers({}), text: async () => JSON.stringify({ a: big }) }, 1000);
  assert.equal(byLength.ok, false);
});

test("a small valid body is parsed and a broken one is a 400", async () => {
  const good = await readJsonBody({ headers: headers({}), text: async () => '{"a":1}' }, 1000);
  assert.deepEqual(good, { ok: true, value: { a: 1 } });
  const bad = await readJsonBody({ headers: headers({}), text: async () => "{nope" }, 1000);
  assert.deepEqual(bad, { ok: false, status: 400, error: "The body is not valid JSON." });
});
