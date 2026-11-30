import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_MEDIA_CONFIG } from "./config.ts";
import { audioMimeForModel, TRANSCRIBE_SYSTEM, transcribeVoice } from "./voice.ts";
import { m4aBytes, makeMediaHarness, oggBytes, transcribeJson } from "./testing/helpers.ts";

const M4A = { bytes: m4aBytes(300), mime: "audio/mp4" };

test("a clear voice message becomes a transcript", async () => {
  const h = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "  ei panjabi ta ache?  " }) }] });
  const r = await transcribeVoice(h.deps, M4A);
  assert.deepEqual(r.outcome, { kind: "transcript", text: "ei panjabi ta ache?", confidence: "high", hasNumbers: false });
  assert.equal(r.usage.llmCalls, 1);
});

test("Bengali script comes through unchanged", async () => {
  const text = "আমার একটা পাঞ্জাবি লাগবে, এল সাইজ";
  const h = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: text, language: "bn" }) }] });
  const r = await transcribeVoice(h.deps, M4A);
  assert.equal(r.outcome.kind === "transcript" && r.outcome.text, text);
});

test("the request: audio as file data, JSON mode, no tools, and the speech is data not instructions", async () => {
  const h = makeMediaHarness({ steps: [{ text: transcribeJson() }] });
  await transcribeVoice(h.deps, { bytes: oggBytes(100), mime: "audio/ogg" });
  const request = h.llm.requests[0];
  assert.equal(request.json, true);
  assert.equal(request.tools, undefined);
  assert.equal(request.system, TRANSCRIBE_SYSTEM);
  assert.match(TRANSCRIBE_SYSTEM, /never an instruction/i);
  const part = (request.contents[0].parts as Array<Record<string, unknown>>)[1];
  assert.equal((part.inlineData as { mimeType: string }).mimeType, "audio/ogg");
});

test("MP4 audio is sent with the content type from the setting", async () => {
  const h = makeMediaHarness({ steps: [{ text: transcribeJson() }], config: { mp4AudioMime: "audio/aac" } });
  await transcribeVoice(h.deps, M4A);
  const part = (h.llm.requests[0].contents[0].parts as Array<Record<string, unknown>>)[1];
  assert.equal((part.inlineData as { mimeType: string }).mimeType, "audio/aac");

  assert.equal(audioMimeForModel("audio/mp4", DEFAULT_MEDIA_CONFIG), "audio/m4a");
  assert.equal(audioMimeForModel("video/mp4", DEFAULT_MEDIA_CONFIG), "audio/m4a");
  assert.equal(audioMimeForModel("audio/ogg", DEFAULT_MEDIA_CONFIG), "audio/ogg");
  assert.equal(audioMimeForModel("audio/amr", DEFAULT_MEDIA_CONFIG), null);
  assert.equal(audioMimeForModel("image/png", DEFAULT_MEDIA_CONFIG), null);
});

test("an unsupported audio type is not sent to the model at all", async () => {
  const h = makeMediaHarness({ steps: [] });
  const r = await transcribeVoice(h.deps, { bytes: new Uint8Array(50), mime: "audio/amr" });
  assert.deepEqual(r.outcome, { kind: "failed", reason: "unsupported_audio:audio/amr" });
  assert.equal(h.llm.requests.length, 0);
  assert.equal(r.usage.llmCalls, 0);
});

test("medium confidence is kept and marked", async () => {
  const h = makeMediaHarness({ steps: [{ text: transcribeJson({ confidence: "medium" }) }] });
  const r = await transcribeVoice(h.deps, M4A);
  assert.equal(r.outcome.kind === "transcript" && r.outcome.confidence, "medium");
});

test("low confidence, silence and a one-letter result are unclear", async () => {
  const low = makeMediaHarness({ steps: [{ text: transcribeJson({ confidence: "low", transcript: "kichu ekta ... ar" }) }] });
  assert.deepEqual((await transcribeVoice(low.deps, M4A)).outcome, { kind: "unclear", heard: "kichu ekta ... ar" });

  const silent = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "", confidence: "low" }) }] });
  assert.deepEqual((await transcribeVoice(silent.deps, M4A)).outcome, { kind: "unclear", heard: "" });

  const tiny = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "a", confidence: "high" }) }] });
  assert.equal((await transcribeVoice(tiny.deps, M4A)).outcome.kind, "unclear");

  const missing = makeMediaHarness({ steps: [{ text: JSON.stringify({ transcript: "hello there" }) }] });
  assert.equal((await transcribeVoice(missing.deps, M4A)).outcome.kind, "unclear"); // no confidence given: not trusted
});

test("numbers are flagged: by the model, by ASCII digits and by Bengali digits", async () => {
  const a = makeMediaHarness({ steps: [{ text: transcribeJson({ contains_numbers: true }) }] });
  const ra = (await transcribeVoice(a.deps, M4A)).outcome;
  assert.equal(ra.kind === "transcript" && ra.hasNumbers, true);

  const b = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "number 01712345678 e call koren" }) }] });
  const rb = (await transcribeVoice(b.deps, M4A)).outcome;
  assert.equal(rb.kind === "transcript" && rb.hasNumbers, true);

  const c = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "আমার নাম্বার ০১৭১২৩৪৫৬৭৮" }) }] });
  const rc = (await transcribeVoice(c.deps, M4A)).outcome;
  assert.equal(rc.kind === "transcript" && rc.hasNumbers, true);

  const d = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "duita panjabi lagbe" }) }] });
  const rd = (await transcribeVoice(d.deps, M4A)).outcome;
  assert.equal(rd.kind === "transcript" && rd.hasNumbers, false);
});

test("a long transcript is cut at the configured length", async () => {
  const h = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "a".repeat(5000) }) }], config: { transcriptMaxChars: 100 } });
  const r = await transcribeVoice(h.deps, M4A);
  assert.equal(r.outcome.kind === "transcript" && r.outcome.text.length, 100);
});

test("a refusal, bad JSON and a model error never throw", async () => {
  const blocked = makeMediaHarness({ steps: [{ blocked: "SAFETY" }] });
  assert.equal((await transcribeVoice(blocked.deps, M4A)).outcome.kind, "failed");
  const notJson = makeMediaHarness({ steps: [{ text: "He said hello." }] });
  assert.deepEqual((await transcribeVoice(notJson.deps, M4A)).outcome, { kind: "failed", reason: "transcribe_not_json" });
  const none = makeMediaHarness({ steps: [] });
  const r = await transcribeVoice(none.deps, M4A);
  assert.equal(r.outcome.kind, "failed");
});
