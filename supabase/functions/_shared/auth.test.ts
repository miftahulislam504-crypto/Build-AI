import test from "node:test";
import assert from "node:assert/strict";
import { API_KEY_PREFIX, looksLikeApiKey, readApiKey, sha256Hex } from "./auth.ts";

const headers = (init: Record<string, string>) => ({
  get: (name: string) => init[name.toLowerCase()] ?? null,
});

test("readApiKey reads Bearer and x-api-key", () => {
  assert.equal(readApiKey(headers({ authorization: "Bearer bai_live_abc" })), "bai_live_abc");
  assert.equal(readApiKey(headers({ authorization: "bearer   bai_live_abc  " })), "bai_live_abc");
  assert.equal(readApiKey(headers({ "x-api-key": " bai_live_abc " })), "bai_live_abc");
  assert.equal(readApiKey(headers({})), null);
  assert.equal(readApiKey(headers({ authorization: "Basic abc" })), null);
});

test("looksLikeApiKey checks prefix and length", () => {
  assert.equal(looksLikeApiKey(API_KEY_PREFIX + "a".repeat(32)), true);
  assert.equal(looksLikeApiKey("a".repeat(40)), false);
  assert.equal(looksLikeApiKey(API_KEY_PREFIX + "short"), false);
});

test("sha256Hex matches the known value", async () => {
  assert.equal(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});
