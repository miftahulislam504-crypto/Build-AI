import assert from "node:assert/strict";
import { test } from "node:test";
import { configFromEnv, embedImage, embedTexts, type FetchLike } from "./embedding.ts";

const config = configFromEnv((n) => (n === "GEMINI_API_KEY" ? "k" : undefined))!;
const bodies: string[] = [];
const fake: FetchLike = async (_url, init) => {
  bodies.push(init.body);
  return { ok: true, status: 200, text: async () => "", json: async () => ({ embedding: { values: Array(1024).fill(0.1) } }) };
};

test("the Gemini key alone turns embeddings on, with query and document prefixes", async () => {
  assert.equal(config.model, "gemini-embedding-2");
  await embedTexts(["saree"], config, fake, "query");
  await embedTexts(["saree"], config, fake);
  assert.match(bodies[0], /task: search result \| query: saree/);
  assert.match(bodies[1], /title: none \| text: saree/);
});

test("a picture is sent inline", async () => {
  const vector = await embedImage({ bytes: new Uint8Array([1, 2, 3]), mime: "image/png" }, config, fake);
  assert.equal(vector?.length, 1024);
  assert.match(bodies.at(-1)!, /"data":"AQID"/);
});
