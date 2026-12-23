import assert from "node:assert/strict";
import { test } from "node:test";
import { safeError } from "./log.ts";

test("a phone number, an e-mail and a key are hidden", () => {
  const text = safeError(new Error("Could not save for +8801712345678 a@b.com key sk_live_abcdefghijklmnopqrstuvwxyz0123456789"));
  assert.ok(!text.includes("01712345678"));
  assert.ok(!text.includes("a@b.com"));
  assert.ok(!text.includes("abcdefghijklmnopqrstuvwxyz"));
});

test("a token in a URL or a header is hidden", () => {
  assert.equal(safeError("failed: https://x.test/y?access_token=EAAB123&v=1"), "failed: https://x.test/y?access_token=[hidden]&v=1");
  assert.equal(safeError("Authorization: Bearer abc.def-ghi"), "Authorization: Bearer [hidden]");
});

test("an ordinary message stays readable and short", () => {
  assert.equal(safeError(new Error("Could not load the channel: timeout")), "Could not load the channel: timeout");
  assert.ok(safeError("x".repeat(500)).length <= 205);
});

test("something that is not an error gives a plain text", () => {
  assert.equal(safeError(undefined), "unknown error");
  assert.equal(safeError({ a: 1 }), "unknown error");
});

test("an error object that is not an Error (from the database client) is read too", () => {
  assert.equal(safeError({ message: "relation missing for +8801712345678" }), "relation missing for [number]");
});
