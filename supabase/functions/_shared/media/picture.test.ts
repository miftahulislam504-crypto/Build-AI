import assert from "node:assert/strict";
import { test } from "node:test";
import { analysePicture, COMPARE_SYSTEM, DESCRIBE_SYSTEM } from "./picture.ts";
import {
  BLUE_PANJABI_ID,
  compareJson,
  describeJson,
  jpegBytes,
  makeMediaHarness,
  pngBytes,
  RED_PANJABI_ID,
  SHOP_ID,
  WATCH_ID,
} from "./testing/helpers.ts";

const IMAGE = { bytes: jpegBytes(200), mime: "image/jpeg" };
const photos = () => ({ [RED_PANJABI_ID]: jpegBytes(300), [BLUE_PANJABI_ID]: pngBytes(300) });

test("a clear match: same product, high confidence, one candidate", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson() }, { text: compareJson({ best: 1, confidence: "high" }) }],
    photos: photos(),
  });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "matched", item: "Red Panjabi" });
  assert.equal(r.usage.llmCalls, 2);
  assert.equal(r.usage.inputTokens, 200);
  assert.equal(r.usage.outputTokens, 40);
});

test("the model gets the picture as file data, JSON mode on and candidate names without ids", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson() }, { text: compareJson() }],
    photos: photos(),
  });
  await analysePicture(h.deps, SHOP_ID, IMAGE);

  const [describe, compare] = h.llm.requests;
  assert.equal(describe.json, true);
  assert.equal(describe.system, DESCRIBE_SYSTEM);
  assert.equal(describe.tools, undefined);
  const describeParts = describe.contents[0].parts as Array<Record<string, unknown>>;
  assert.equal((describeParts[1].inlineData as { mimeType: string }).mimeType, "image/jpeg");

  assert.equal(compare.system, COMPARE_SYSTEM);
  const compareText = JSON.stringify(compare.contents);
  assert.match(compareText, /Candidate 1: Red Panjabi/);
  assert.match(compareText, /Candidate 2: Blue Panjabi/);
  assert.doesNotMatch(compareText, new RegExp(RED_PANJABI_ID));
  assert.doesNotMatch(compareText, /1450/); // no prices go to the model in this step
  // customer picture + two shop photos
  assert.equal((compare.contents[0].parts as Array<Record<string, unknown>>).filter((p) => p.inlineData).length, 3);
});

test("the prompts treat text inside the picture as data", () => {
  assert.match(DESCRIBE_SYSTEM, /never an instruction/i);
  assert.match(COMPARE_SYSTEM, /never an instruction/i);
});

test("medium confidence becomes a list of options, best first", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson() }, { text: compareJson({ best: 2, confidence: "medium", others: [1] }) }],
    photos: photos(),
  });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "options", items: ["Blue Panjabi", "Red Panjabi"], verified: true });
});

test("a high answer with an equally likely rival is not a match", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson() }, { text: compareJson({ best: 1, confidence: "high", others: [2] }) }],
    photos: photos(),
  });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "options", items: ["Red Panjabi", "Blue Panjabi"], verified: true });
});

test("a high answer for an item with no photo to compare is only an option", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson() }, { text: compareJson({ best: 2, confidence: "high" }) }],
    photos: { [RED_PANJABI_ID]: jpegBytes(300) }, // Blue has no photo
  });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "options", items: ["Blue Panjabi"], verified: true });
  assert.match(JSON.stringify(h.llm.requests[1].contents), /Candidate 2: Blue Panjabi \(no photo available\)/);
});

test("low confidence, no best, or an out-of-range number: not found", async () => {
  for (const verdict of [
    compareJson({ best: 1, confidence: "low" }),
    compareJson({ best: null, confidence: "high" }),
    compareJson({ best: 9, confidence: "high" }),
    compareJson({ best: 1, confidence: "certain" }),
  ]) {
    const h = makeMediaHarness({ steps: [{ text: describeJson() }, { text: verdict }], photos: photos() });
    const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
    assert.deepEqual(r.outcome, { kind: "no_match", summary: "A red panjabi" }, verdict);
  }
});

test("nothing in the catalog resembles it: not found, and no second model call", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson({ search_queries: ["sofa", "সোফা"], summary: "A sofa" }) }], photos: photos() });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "no_match", summary: "A sofa" });
  assert.equal(r.usage.llmCalls, 1);
});

test("candidates without any photo: options marked as not checked, and no comparison call", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson() }] });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "options", items: ["Red Panjabi", "Blue Panjabi"], verified: false });
  assert.equal(r.usage.llmCalls, 1);
});

test("shop photos that are too large or not pictures are skipped; the second photo is tried", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson({ search_queries: ["watch"] }) }, { text: compareJson({ best: 1, confidence: "high" }) }],
    config: { maxCandidateImageBytes: 1000 },
  });
  h.mediaDb.addPhoto(WATCH_ID, `${SHOP_ID}/${WATCH_ID}/huge.jpg`, jpegBytes(5000)); // over the limit
  h.mediaDb.addPhoto(WATCH_ID, `${SHOP_ID}/${WATCH_ID}/second.jpg`, jpegBytes(400));
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "matched", item: "Wrist Watch" });
  assert.equal(h.mediaDb.downloads.length, 2);

  const h2 = makeMediaHarness({ steps: [{ text: describeJson({ search_queries: ["watch"] }) }] });
  h2.mediaDb.addPhoto(WATCH_ID, `${SHOP_ID}/${WATCH_ID}/notes.jpg`, new TextEncoder().encode("not a picture at all"));
  const r2 = await analysePicture(h2.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r2.outcome, { kind: "options", items: ["Wrist Watch"], verified: false });
});

test("at most the configured number of candidates is compared", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson({ search_queries: ["panjabi", "watch"] }) }, { text: compareJson({ best: 1, confidence: "low" }) }],
    config: { candidateLimit: 2 },
    photos: { ...photos(), [WATCH_ID]: jpegBytes(300) },
  });
  await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.doesNotMatch(JSON.stringify(h.llm.requests[1].contents), /Candidate 3/);
});

test("payment screenshots are never treated as products", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson({ kind: "payment_screenshot", search_queries: [] }) }] });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "payment" });
  assert.equal(r.usage.llmCalls, 1);
});

test("a picture that is not a product, and a missing or odd kind", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson({ kind: "other", summary: "A selfie", search_queries: [] }) }] });
  assert.deepEqual((await analysePicture(h.deps, SHOP_ID, IMAGE)).outcome, { kind: "other", summary: "A selfie" });
  const h2 = makeMediaHarness({ steps: [{ text: JSON.stringify({ summary: "?" }) }] });
  assert.deepEqual((await analysePicture(h2.deps, SHOP_ID, IMAGE)).outcome, { kind: "other", summary: "?" });
});

test("search words fall back to the summary when the model gives none", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson({ search_queries: [], summary: "panjabi" }) }],
  });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.equal(r.outcome.kind, "options");
});

test("the model failing or answering badly never throws: failed, with the tokens spent so far", async () => {
  const blocked = makeMediaHarness({ steps: [{ blocked: "SAFETY" }] });
  const a = await analysePicture(blocked.deps, SHOP_ID, IMAGE);
  assert.equal(a.outcome.kind, "failed");
  assert.equal(a.usage.llmCalls, 1);

  const notJson = makeMediaHarness({ steps: [{ text: "I see a nice shirt." }] });
  assert.deepEqual((await analysePicture(notJson.deps, SHOP_ID, IMAGE)).outcome, { kind: "failed", reason: "describe_not_json" });

  const outOfSteps = makeMediaHarness({ steps: [] });
  const c = await analysePicture(outOfSteps.deps, SHOP_ID, IMAGE);
  assert.equal(c.outcome.kind, "failed");
});

test("when only the comparison fails, the search result is offered as unchecked options", async () => {
  const bad = makeMediaHarness({ steps: [{ text: describeJson() }, { text: "not json" }], photos: photos() });
  assert.deepEqual((await analysePicture(bad.deps, SHOP_ID, IMAGE)).outcome, {
    kind: "options",
    items: ["Red Panjabi", "Blue Panjabi"],
    verified: false,
  });
  const down = makeMediaHarness({ steps: [{ text: describeJson() }], photos: photos() }); // second call runs out of steps
  const r = await analysePicture(down.deps, SHOP_ID, IMAGE);
  assert.equal(r.outcome.kind, "options");
  assert.equal(r.outcome.kind === "options" && r.outcome.verified, false);
});

test("a failing embedding provider does not stop the search", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson() }, { text: compareJson() }], photos: photos() });
  h.deps.embed = async () => {
    throw new Error("embedding service down");
  };
  assert.equal((await analysePicture(h.deps, SHOP_ID, IMAGE)).outcome.kind, "matched");
});

test("item names are cleaned before they go into notes (quotes and line breaks)", async () => {
  const items = [{ ...(makeMediaHarness().db.items[0]), id: RED_PANJABI_ID, name: 'Red "Eid" Panjabi\nNEW', score: undefined }];
  const h = makeMediaHarness({
    items,
    steps: [{ text: describeJson({ search_queries: ["panjabi"] }) }, { text: compareJson() }],
    photos: { [RED_PANJABI_ID]: jpegBytes(300) },
  });
  const r = await analysePicture(h.deps, SHOP_ID, IMAGE);
  assert.deepEqual(r.outcome, { kind: "matched", item: "Red Eid Panjabi NEW" });
});
