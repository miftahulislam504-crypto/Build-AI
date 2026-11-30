import test from "node:test";
import assert from "node:assert/strict";
import {
  buildItemText,
  buildKnowledgeText,
  chunk,
  configFromEnv,
  EMBEDDING_DIMENSIONS,
  embedTexts,
  toPgVector,
} from "./embedding.ts";

test("buildItemText includes searchable fields and leaves out price and stock", () => {
  const text = buildItemText({
    name: "  Cotton Panjabi ",
    category: "Fashion",
    description: "Soft cotton, Eid collection",
    attributes: { color: "White", size: "", fabric: null },
    variants: [{ name: "M" }, { name: "L" }, { price: 5 }],
  });
  assert.match(text, /Cotton Panjabi/);
  assert.match(text, /Category: Fashion/);
  assert.match(text, /color: White/);
  assert.doesNotMatch(text, /size:/);
  assert.match(text, /Variants: M, L/);
});

test("buildItemText works for Bengali text", () => {
  const text = buildItemText({ name: "সুতির পাঞ্জাবি", category: "পোশাক" });
  assert.match(text, /সুতির পাঞ্জাবি/);
  assert.match(text, /পোশাক/);
});

test("buildKnowledgeText joins question and answer", () => {
  assert.equal(buildKnowledgeText({ question: " Return? ", answer: " 7 days " }), "Return?\n7 days");
});

test("chunk and toPgVector", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(toPgVector([0.5, 1, -2]), "[0.5,1,-2]");
});

test("configFromEnv needs a key and applies defaults", () => {
  assert.equal(configFromEnv(() => undefined), null);
  const cfg = configFromEnv((n) => (n === "EMBEDDING_API_KEY" ? "k" : undefined));
  assert.deepEqual(cfg, { apiKey: "k", baseUrl: "https://api.openai.com/v1", model: "text-embedding-3-small" });
  const custom = configFromEnv((n) =>
    ({ EMBEDDING_API_KEY: "k", EMBEDDING_BASE_URL: "https://x.test/v1/", EMBEDDING_MODEL: "m" } as Record<string, string>)[n]
  );
  assert.equal(custom?.baseUrl, "https://x.test/v1");
});

const cfg = { baseUrl: "https://x.test/v1", apiKey: "k", model: "m" };
const vec = (fill: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, () => fill);

test("embedTexts returns vectors in input order and sends the right request", async () => {
  let seen: { url: string; body: Record<string, unknown> } | null = null;
  const out = await embedTexts(["a", "b"], cfg, async (url, init) => {
    seen = { url, body: JSON.parse(init.body) };
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [{ index: 1, embedding: vec(2) }, { index: 0, embedding: vec(1) }] }),
      text: async () => "",
    };
  });
  assert.equal(out[0][0], 1);
  assert.equal(out[1][0], 2);
  assert.equal(seen!.url, "https://x.test/v1/embeddings");
  assert.equal(seen!.body.dimensions, EMBEDDING_DIMENSIONS);
  assert.deepEqual(seen!.body.input, ["a", "b"]);
});

test("embedTexts rejects provider errors, wrong counts and wrong sizes", async () => {
  await assert.rejects(
    embedTexts(["a"], cfg, async () => ({ ok: false, status: 429, json: async () => ({}), text: async () => "slow down" })),
    /429/,
  );
  await assert.rejects(
    embedTexts(["a", "b"], cfg, async () => ({ ok: true, status: 200, json: async () => ({ data: [{ embedding: vec(1) }] }), text: async () => "" })),
    /unexpected number/,
  );
  await assert.rejects(
    embedTexts(["a"], cfg, async () => ({ ok: true, status: 200, json: async () => ({ data: [{ embedding: [1, 2, 3] }] }), text: async () => "" })),
    /expected 1024/,
  );
  assert.deepEqual(await embedTexts([], cfg, async () => { throw new Error("no call"); }), []);
});
