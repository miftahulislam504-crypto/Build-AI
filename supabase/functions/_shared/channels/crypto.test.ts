import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptText,
  encryptText,
  importTokenKey,
  parseSignedRequest,
  randomHex,
  safeEqual,
  signMetaBody,
  signRequestForTest,
  verifyMetaSignature,
} from "./crypto.ts";

const KEY_B64 = Buffer.alloc(32, 7).toString("base64");

test("token encryption: round trip, fresh IV every time", async () => {
  const key = await importTokenKey(KEY_B64);
  const a = await encryptText(key, "EAAB-page-token");
  const b = await encryptText(key, "EAAB-page-token");
  assert.notEqual(a, b);
  assert.ok(a.startsWith("v1."));
  assert.ok(!a.includes("EAAB"));
  assert.equal(await decryptText(key, a), "EAAB-page-token");
  assert.equal(await decryptText(key, b), "EAAB-page-token");
});

test("token encryption: wrong key, damaged data and bad key size are errors without the data in them", async () => {
  const key = await importTokenKey(KEY_B64);
  const other = await importTokenKey(Buffer.alloc(32, 9).toString("base64"));
  const stored = await encryptText(key, "secret-token");
  await assert.rejects(() => decryptText(other, stored), (e: Error) => !e.message.includes("secret-token"));
  const parts = stored.split(".");
  await assert.rejects(() => decryptText(key, `${parts[0]}.${parts[1]}.AAAA${parts[2]}`));
  await assert.rejects(() => decryptText(key, "garbage"));
  await assert.rejects(() => importTokenKey(Buffer.alloc(16, 1).toString("base64")), /32 random bytes/);
});

test("Meta signature: accepts the right one, rejects wrong secret, changed body and bad formats", async () => {
  const body = JSON.stringify({ object: "page", entry: [] });
  const header = await signMetaBody(body, "app-secret");
  assert.equal(await verifyMetaSignature(body, header, "app-secret"), true);
  assert.equal(await verifyMetaSignature(body, header, "other-secret"), false);
  assert.equal(await verifyMetaSignature(body + " ", header, "app-secret"), false);
  assert.equal(await verifyMetaSignature(body, null, "app-secret"), false);
  assert.equal(await verifyMetaSignature(body, "sha256=abc", "app-secret"), false);
  assert.equal(await verifyMetaSignature(body, header.replace("sha256=", "sha1="), "app-secret"), false);
  assert.equal(await verifyMetaSignature(body, header, ""), false);
});

test("signed_request: valid payload is read, tampering and wrong secret are refused", async () => {
  const signed = await signRequestForTest({ user_id: "12345", algorithm: "HMAC-SHA256" }, "app-secret");
  assert.deepEqual(await parseSignedRequest(signed, "app-secret"), { user_id: "12345", algorithm: "HMAC-SHA256" });
  assert.equal(await parseSignedRequest(signed, "other"), null);
  const [sig, payload] = signed.split(".");
  const forged = Buffer.from(JSON.stringify({ user_id: "99999" })).toString("base64url");
  assert.equal(await parseSignedRequest(`${sig}.${forged}`, "app-secret"), null);
  assert.equal(await parseSignedRequest(payload, "app-secret"), null);
  assert.equal(await parseSignedRequest("", "app-secret"), null);
});

test("safeEqual and randomHex", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.match(randomHex(32), /^[0-9a-f]{64}$/);
  assert.notEqual(randomHex(), randomHex());
});
