// S4 (strengthening plan, Release 4, M6 multimodal): a broken, tiny or too long file costs no model call, a picture
// that cannot be read or shows several products is never matched by guessing, and an order is never confirmed by a
// voice message that may have been misheard.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_AI_CONFIG } from "../ai/config.ts";
import { holdMessage, runTurn, type TurnDeps } from "../ai/pipeline.ts";
import { executeTool, newTurnState, type ToolContext } from "../ai/tools.ts";
import { makeDb, PANJABI_ID, TEST_SHOP } from "../ai/testing/fixtures.ts";
import { ScriptedLlm, type ScriptStep } from "../ai/testing/scripted_llm.ts";
import type { TurnMedia } from "../ai/types.ts";
import { DEFAULT_MEDIA_CONFIG, loadMediaConfig } from "./config.ts";
import { audioLength, checkAudio, checkImage, imageSize } from "./inspect.ts";
import { createMediaResolver, pictureNotes, voiceNotes } from "./process.ts";
import {
  describeJson,
  jpegBytes,
  m4aBytes,
  makeMediaHarness,
  metaUrl,
  oggBytes,
  pngBytes,
  RED_PANJABI_ID,
  SHOP_ID,
  transcribeJson,
} from "./testing/helpers.ts";

const ctx = { shopId: SHOP_ID, maxChars: 1500 };
const image = (name: string) => ({ type: "image", url: metaUrl(name) });
const audio = (name: string) => ({ type: "audio", url: metaUrl(name) });
const event = (...attachments: Array<{ type: string; url: string | null }>) => ({ attachmentTypes: attachments.map((a) => a.type), attachments });

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat());

// ---------------------------------------------------------------------------
// Pictures: size from the header
// ---------------------------------------------------------------------------

test("S4 picture size: JPEG, PNG and the three WebP kinds are read from the header", () => {
  assert.deepEqual(imageSize(jpegBytes(64, 321), "image/jpeg"), { width: 321, height: 321 });
  assert.deepEqual(imageSize(pngBytes(64, 480), "image/png"), { width: 480, height: 480 });

  const riff = (chunk: string, body: number[]) => bytes(ascii("RIFF"), le32(30), ascii("WEBP"), ascii(chunk), le32(body.length), body);
  // VP8X: width-1 and height-1 as 24 bit numbers after 4 flag bytes
  assert.deepEqual(imageSize(riff("VP8X", [0, 0, 0, 0, 0x7f, 0x02, 0, 0xdf, 0x01, 0, 0, 0]), "image/webp"), { width: 640, height: 480 });
  // VP8L: signature 0x2f, then 14 bits width-1 and 14 bits height-1
  const packed = (399 & 0x3fff) | ((299 & 0x3fff) << 14);
  assert.deepEqual(imageSize(riff("VP8L", [0x2f, ...le32(packed), 0, 0, 0, 0, 0]), "image/webp"), { width: 400, height: 300 });
  // VP8 (lossy): frame tag (3 bytes), start code, then 14 bit width and height
  assert.deepEqual(imageSize(riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(256), ...le16(128), 0, 0]), "image/webp"), { width: 256, height: 128 });
});

test("S4 picture size: a JPEG whose frame header comes after other segments and fill bytes is still read", () => {
  const withComment = bytes([0xff, 0xd8], [0xff, 0xfe, 0, 6, 1, 2, 3, 4], [0xff, 0xff, 0xc2, 0, 17, 8, 0x01, 0x90, 0x02, 0x58, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  assert.deepEqual(imageSize(withComment, "image/jpeg"), { width: 600, height: 400 });
});

test("S4 picture check: broken, cut-off and tiny pictures are told apart from a good one", () => {
  const config = DEFAULT_MEDIA_CONFIG;
  assert.deepEqual(checkImage(jpegBytes(64, 200), "image/jpeg", config), { ok: true, width: 200, height: 200 });
  assert.deepEqual(checkImage(jpegBytes(64, 63), "image/jpeg", config), { ok: false, reason: "too_small", width: 63, height: 63 });
  assert.equal(checkImage(jpegBytes(64, 64), "image/jpeg", config).ok, true, "64 is enough");
  // JPEG that ends before any frame header, a PNG without IHDR, a WebP with an unknown chunk
  assert.deepEqual(checkImage(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2]), "image/jpeg", config), { ok: false, reason: "malformed" });
  assert.deepEqual(checkImage(bytes([0xff, 0xd8, 0xff, 0xd9]), "image/jpeg", config), { ok: false, reason: "malformed" });
  assert.deepEqual(checkImage(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), "image/png", config), { ok: false, reason: "malformed" });
  assert.deepEqual(checkImage(new Uint8Array(10), "image/jpeg", config), { ok: false, reason: "malformed" });
  // A zero size is not a picture
  assert.equal(checkImage(jpegBytes(64, 0), "image/jpeg", config).ok, false);
  // A type that is not read here (HEIC, GIF) is trusted only for what the type check said
  assert.deepEqual(checkImage(new Uint8Array(40), "image/heic", config), { ok: true, width: null, height: null });
});

// ---------------------------------------------------------------------------
// Voice: length from the header
// ---------------------------------------------------------------------------

test("S4 voice length: MP4/M4A from the movie header, in both header versions", () => {
  assert.deepEqual(audioLength(m4aBytes(800, 12.5), "audio/mp4"), { kind: "seconds", seconds: 12.5 });
  assert.deepEqual(audioLength(m4aBytes(800, 12.5), "audio/m4a"), { kind: "seconds", seconds: 12.5 });
  // version 1 (64 bit times): box = size, 'mvhd', version 1 + flags, 2 x 8 bytes times, timescale, 8 byte duration
  const v1 = [...be32(8 + 4 + 16 + 4 + 8 + 60), ...ascii("mvhd"), 1, 0, 0, 0, ...new Array(16).fill(0), ...be32(1000), ...be32(0), ...be32(7000), ...new Array(60).fill(0)];
  const file = bytes(be32(16), ascii("ftyp"), ascii("M4A "), be32(0), be32(8 + v1.length), ascii("moov"), v1);
  assert.deepEqual(audioLength(file, "audio/mp4"), { kind: "seconds", seconds: 7 });
});

test("S4 voice length: a cut-off or headerless MP4 is malformed; a fragmented one says 'not said'", () => {
  const ftypOnly = bytes(be32(16), ascii("ftyp"), ascii("M4A "), be32(0));
  assert.deepEqual(audioLength(ftypOnly, "audio/mp4"), { kind: "malformed" });
  // moov announced but the file ends inside it
  assert.deepEqual(audioLength(m4aBytes(800, 5).subarray(0, 50), "audio/mp4"), { kind: "malformed" });
  assert.deepEqual(audioLength(m4aBytes(800, 0), "audio/mp4"), { kind: "unknown" });
});

test("S4 voice length: Ogg Opus from the last page, minus the pre-skip, and a cut-off last page does not hide the earlier ones", () => {
  const seconds = audioLength(oggBytes(500, 9), "audio/ogg");
  assert.equal(seconds.kind, "seconds");
  assert.ok(seconds.kind === "seconds" && Math.abs(seconds.seconds - 9) < 0.01, JSON.stringify(seconds));
  // Cut the file inside the last page: the header page alone gives no length
  const whole = oggBytes(0, 9);
  const cut = whole.subarray(0, whole.length - 4);
  assert.deepEqual(audioLength(cut, "audio/ogg"), { kind: "unknown" });
  assert.deepEqual(audioLength(new Uint8Array(100), "audio/ogg"), { kind: "malformed" });
});

test("S4 voice length: WAV and FLAC from their headers", () => {
  // 8000 Hz, 16 bit mono: 16000 bytes a second. 32000 data bytes are 2 seconds.
  const wav = bytes(ascii("RIFF"), le32(36 + 32000), ascii("WAVE"), ascii("fmt "), le32(16), le16(1), le16(1), le32(8000), le32(16000), le16(2), le16(16), ascii("data"), le32(32000), new Array(32000).fill(0));
  assert.deepEqual(audioLength(wav, "audio/wav"), { kind: "seconds", seconds: 2 });
  assert.deepEqual(audioLength(bytes(ascii("RIFF"), le32(4), ascii("WAVE")), "audio/wav"), { kind: "malformed" });

  // STREAMINFO: 44100 Hz, 1 channel, 16 bits, 441000 samples = 10 seconds
  const rate = 44100;
  const total = 441000;
  const packed = [(rate >> 12) & 0xff, (rate >> 4) & 0xff, ((rate & 0x0f) << 4) | (0 << 1) | (15 >> 4), ((15 & 0x0f) << 4) | ((total / 2 ** 32) & 0x0f), ...be32(total >>> 0)];
  const flac = bytes(ascii("fLaC"), [0, 0, 0, 34], [0, 16, 0, 16], [0, 0, 0], [0, 0, 0], packed, new Array(16).fill(0));
  assert.deepEqual(audioLength(flac, "audio/flac"), { kind: "seconds", seconds: 10 });
  assert.deepEqual(audioLength(bytes(ascii("fLaC")), "audio/flac"), { kind: "malformed" });
});

test("S4 voice length: a type whose length cannot be read says so", () => {
  for (const mime of ["audio/mpeg", "audio/webm", "audio/amr", "audio/aac", "audio/aiff"]) {
    assert.deepEqual(audioLength(new Uint8Array(1000), mime), { kind: "unknown" }, mime);
  }
});

test("S4 voice check: too long, too short and broken files are refused; a file of unknown length only when it is small", () => {
  const config = DEFAULT_MEDIA_CONFIG;
  assert.deepEqual(checkAudio(m4aBytes(800, 30), "audio/mp4", config), { ok: true, seconds: 30 });
  assert.deepEqual(checkAudio(m4aBytes(800, 120), "audio/mp4", config), { ok: true, seconds: 120 }, "exactly the limit is fine");
  assert.deepEqual(checkAudio(m4aBytes(800, 121), "audio/mp4", config), { ok: false, reason: "too_long", seconds: 121 });
  assert.deepEqual(checkAudio(oggBytes(500, 600), "audio/ogg", config), { ok: false, reason: "too_long", seconds: 600 });
  assert.deepEqual(checkAudio(m4aBytes(800, 0.2), "audio/mp4", config), { ok: false, reason: "too_short", seconds: 0.2 });
  assert.deepEqual(checkAudio(new Uint8Array(100), "audio/ogg", config), { ok: false, reason: "malformed" });
  assert.deepEqual(checkAudio(new Uint8Array(500_000), "audio/mpeg", config), { ok: true, seconds: null });
  assert.deepEqual(checkAudio(new Uint8Array(600_001), "audio/mpeg", config), { ok: false, reason: "too_long", seconds: null });
  // The limit is a setting
  assert.equal(checkAudio(m4aBytes(800, 60), "audio/mp4", { ...config, maxAudioSeconds: 45 }).ok, false);
});

test("S4 settings: the new limits can be changed with function secrets and bad values are ignored", () => {
  const set = (values: Record<string, string>) => loadMediaConfig((name) => values[name]);
  assert.equal(set({}).maxAudioSeconds, 120);
  assert.equal(set({ MEDIA_MAX_AUDIO_SECONDS: "45" }).maxAudioSeconds, 45);
  assert.equal(set({ MEDIA_MIN_IMAGE_SIDE: "100" }).minImageSide, 100);
  assert.equal(set({ MEDIA_MAX_UNKNOWN_LENGTH_AUDIO_BYTES: "300000" }).maxUnknownLengthAudioBytes, 300_000);
  assert.equal(set({ MEDIA_MAX_AUDIO_SECONDS: "-5" }).maxAudioSeconds, 120);
  assert.equal(set({ MEDIA_MAX_AUDIO_SECONDS: "abc" }).maxAudioSeconds, 120);
});

// ---------------------------------------------------------------------------
// The resolver: a bad file costs no model call
// ---------------------------------------------------------------------------

async function resolve(h: ReturnType<typeof makeMediaHarness>, ...attachments: Array<{ type: string; url: string | null }>) {
  return await createMediaResolver(h.deps).prepare([event(...attachments)], ctx)!.resolve();
}

test("S4 resolver: a tiny picture is 'too small to see' with no model call and no owner question", async () => {
  const h = makeMediaHarness({ steps: [] });
  h.files.add(metaUrl("p"), jpegBytes(500, 30));
  const r = await resolve(h, image("p"));
  assert.equal(r.text, "[Picture] Too small to see.");
  assert.match(r.hint!, /clearer, closer photo/);
  assert.match(r.hint!, /do not call ask_owner/);
  assert.deepEqual(r.labels, ["media:picture", "media:picture_unclear"]);
  assert.equal(r.usage.llmCalls, 0);
  assert.equal(h.llm.requests.length, 0);
});

test("S4 resolver: a cut-off picture is 'could not be opened' with no model call", async () => {
  const h = makeMediaHarness({ steps: [] });
  h.files.add(metaUrl("p"), jpegBytes(64).subarray(0, 20)); // the header and the first segment, then nothing
  const r = await resolve(h, image("p"));
  assert.equal(r.text, "[Picture] Could not be opened.");
  assert.equal(h.llm.requests.length, 0);
  assert.ok(h.logs.some((line) => line.includes("malformed")));
});

test("S4 resolver: a long voice message is not opened; the customer is asked for a shorter one", async () => {
  const h = makeMediaHarness({ steps: [] });
  h.files.add(metaUrl("v"), m4aBytes(1000, 300));
  const r = await resolve(h, audio("v"));
  assert.equal(r.text, "[Voice message] Too long to open.");
  assert.match(r.hint!, /about 120 seconds/);
  assert.match(r.hint!, /shorter voice message/);
  assert.deepEqual(r.labels, ["media:voice", "media:voice_too_long"]);
  assert.equal(h.llm.requests.length, 0);
  assert.equal(r.needsWrittenConfirmation, false, "nothing was heard, so nothing needs confirming");
});

test("S4 resolver: a cut-off or almost empty voice file is answered without a model call", async () => {
  const h = makeMediaHarness({ steps: [] });
  h.files.add(metaUrl("cut"), m4aBytes(1000, 5).subarray(0, 40));
  h.files.add(metaUrl("blip"), m4aBytes(1000, 0.1));
  const cut = await resolve(h, audio("cut"));
  assert.equal(cut.text, "[Voice message] Could not be opened.");
  const blip = await resolve(h, audio("blip"));
  assert.equal(blip.text, "[Voice message] Could not be understood.");
  assert.equal(h.llm.requests.length, 0);
});

test("S4 resolver: a normal voice message still goes to the model", async () => {
  const h = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "duita panjabi lagbe" }) }] });
  h.files.add(metaUrl("v"), m4aBytes(1000, 8));
  const r = await resolve(h, audio("v"));
  assert.equal(r.text, '[Voice message] "duita panjabi lagbe"');
  assert.equal(r.usage.llmCalls, 1);
  const ogg = makeMediaHarness({ steps: [{ text: transcribeJson({ transcript: "ache?" }) }] });
  ogg.files.add(metaUrl("v"), oggBytes(1000, 8));
  assert.equal((await resolve(ogg, audio("v"))).usage.llmCalls, 1);
});

// ---------------------------------------------------------------------------
// Pictures: quality and several products
// ---------------------------------------------------------------------------

test("S4 picture: a blurry photo is not matched by guessing: no search, no comparison, the customer is asked again", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson({ quality: "poor" }) }], photos: { [RED_PANJABI_ID]: jpegBytes(300) } });
  h.files.add(metaUrl("p"), jpegBytes(900));
  const r = await resolve(h, image("p"));
  assert.equal(r.text, "[Picture] Too unclear to see.");
  assert.match(r.hint!, /clearer, closer photo/);
  assert.doesNotMatch(r.hint!, /search_items/);
  assert.deepEqual(r.labels, ["media:picture", "media:picture_unclear"]);
  assert.equal(h.llm.requests.length, 1, "only the first look");
});

test("S4 picture: several different products in one photo are not matched to one of them", async () => {
  const h = makeMediaHarness({ steps: [{ text: describeJson({ product_count: 2 }) }], photos: { [RED_PANJABI_ID]: jpegBytes(300) } });
  h.files.add(metaUrl("p"), jpegBytes(900));
  const r = await resolve(h, image("p"));
  assert.equal(r.text, "[Picture] Several different products in one photo.");
  assert.match(r.hint!, /which one they mean/);
  assert.deepEqual(r.labels, ["media:picture", "media:picture_multiple"]);
  assert.equal(h.llm.requests.length, 1);
});

test("S4 picture: one product, a good photo and a model that does not say anything new behave as before", async () => {
  const h = makeMediaHarness({
    steps: [{ text: describeJson({ quality: "good", product_count: 1 }) }, { text: JSON.stringify({ best: 1, confidence: "high", others: [], reason: "same" }) }],
    photos: { [RED_PANJABI_ID]: jpegBytes(300) },
  });
  h.files.add(metaUrl("p"), jpegBytes(900));
  const r = await resolve(h, image("p"));
  assert.match(r.text, /^\[Picture\] Product photo\./);
  assert.equal(pictureNotes({ kind: "unclear", reason: "poor_quality" }).line, "[Picture] Too unclear to see.");
});

// ---------------------------------------------------------------------------
// Voice: what must be confirmed in writing
// ---------------------------------------------------------------------------

test("S4 voice: the written-confirmation flag is set for a partly clear message and for numbers, not for a clear one", async () => {
  const cases: Array<[Record<string, unknown>, boolean]> = [
    [{ confidence: "high", contains_numbers: false }, false],
    [{ confidence: "medium", contains_numbers: false }, true],
    [{ confidence: "high", contains_numbers: true }, true],
    [{ confidence: "high", transcript: "pachta ta nibo" }, false],
    [{ confidence: "high", transcript: "amar number 01712345678" }, true],
  ];
  for (const [over, expected] of cases) {
    const h = makeMediaHarness({ steps: [{ text: transcribeJson(over) }] });
    h.files.add(metaUrl("v"), m4aBytes(1000, 6));
    assert.equal((await resolve(h, audio("v"))).needsWrittenConfirmation, expected, JSON.stringify(over));
  }
  const low = makeMediaHarness({ steps: [{ text: transcribeJson({ confidence: "low" }) }] });
  low.files.add(metaUrl("v"), m4aBytes(1000, 6));
  assert.equal((await resolve(low, audio("v"))).needsWrittenConfirmation, false, "a message that was not understood has nothing to confirm");
});

test("S4 voice: the notes name what to confirm in writing and say that no order is placed from the message", () => {
  const partly = voiceNotes({ kind: "transcript", text: "ok", confidence: "medium", hasNumbers: false });
  assert.match(partly.hint!, /variant \(size or colour\), quantity, name, phone number or address/);
  assert.match(partly.hint!, /in writing/);
  assert.match(partly.hint!, /order is not submitted/);
  const digits = voiceNotes({ kind: "transcript", text: "01712", confidence: "high", hasNumbers: true });
  assert.match(digits.hint!, /repeat it to the customer and ask them to confirm it in writing/);
  assert.match(digits.hint!, /wait for their written reply/);
  assert.equal(voiceNotes({ kind: "transcript", text: "ok", confidence: "high", hasNumbers: false }).hint, null);
});

// ---------------------------------------------------------------------------
// submit_order: the guard that does not depend on the model
// ---------------------------------------------------------------------------

const NOW = new Date("2026-11-18T08:00:00Z");

async function toolContext(over: Partial<ToolContext> = {}): Promise<ToolContext> {
  const db = makeDb();
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  return { db, shop: TEST_SHOP, conversation, config: DEFAULT_AI_CONFIG, embed: async () => null, now: NOW, customerMessage: "hi", customerMessageId: "m1", state: newTurnState({}), ...over };
}

const DRAFT = { lines: [{ item_id: PANJABI_ID, quantity: 1, variant: "M" }], customer_name: "Rahim", phone: "01712345678", address: "House 4, Road 2, Mirpur, Dhaka" };

test("S4 submit_order: a confirmation that came by a partly clear voice message is refused; the same words typed are accepted", async () => {
  const first = await toolContext();
  await executeTool("update_order_draft", DRAFT, first);
  const summary = await executeTool("submit_order", { customer_confirmed: false }, first);
  assert.equal(summary.status, "awaiting_customer_confirmation");

  // Next message: a voice message that was only partly clear
  const voice: ToolContext = { ...first, customerMessageId: "m2", state: newTurnState(first.state.draft), writtenConfirmationNeeded: true };
  const refused = await executeTool("submit_order", { customer_confirmed: true }, voice);
  assert.match(String(refused.error), /voice message that may have been misheard/);
  assert.match(String(refused.error), /confirm in writing/);
  assert.equal(voice.state.orderPlaced, false);
  assert.equal((first.db as ReturnType<typeof makeDb>).orders.length, 0);

  // The customer then types it
  const typed: ToolContext = { ...first, customerMessageId: "m3", state: newTurnState(first.state.draft), writtenConfirmationNeeded: false };
  const placed = await executeTool("submit_order", { customer_confirmed: true }, typed);
  assert.equal(placed.error, undefined, JSON.stringify(placed));
  assert.equal(typed.state.orderPlaced, true);
  assert.equal((first.db as ReturnType<typeof makeDb>).orders.length, 1);
});

test("S4 submit_order: the summary can still be built from a voice message; only the confirmation needs writing", async () => {
  const ctx = await toolContext({ writtenConfirmationNeeded: true });
  await executeTool("update_order_draft", DRAFT, ctx);
  const summary = await executeTool("submit_order", { customer_confirmed: false }, ctx);
  assert.equal(summary.status, "awaiting_customer_confirmation");
});

test("S4 submit_order: the other refusals come first, so the answer says what is really missing", async () => {
  const ctx = await toolContext({ writtenConfirmationNeeded: true });
  await executeTool("update_order_draft", DRAFT, ctx);
  const early = await executeTool("submit_order", { customer_confirmed: true }, ctx);
  assert.match(String(early.error), /Show the summary first/);
});

// ---------------------------------------------------------------------------
// The whole turn
// ---------------------------------------------------------------------------

const draftCall = { calls: [{ name: "update_order_draft", args: DRAFT }] };
const summaryCall = { calls: [{ name: "submit_order", args: { customer_confirmed: false } }] };
const confirmCall = { calls: [{ name: "submit_order", args: { customer_confirmed: true } }] };

function voiceTurn(needsWrittenConfirmation: boolean, transcript: string): TurnMedia {
  return {
    placeholder: "[Voice message]",
    resolve: async () => ({
      text: `[Voice message${needsWrittenConfirmation ? ", partly unclear" : ""}] "${transcript}"`,
      hint: null,
      usage: { inputTokens: 10, outputTokens: 5, llmCalls: 1 },
      labels: ["media:voice", "media:voice_transcript"],
      needsWrittenConfirmation,
    }),
  };
}

test("S4 whole turn: 'yes' by a partly clear voice message places no order; typed 'confirm' does", async () => {
  const db = makeDb();
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  const steps: ScriptStep[] = [
    draftCall,
    summaryCall,
    { text: "অর্ডার: কটন পাঞ্জাবি (M) ১টি, ১৪৫০ টাকা, ডেলিভারি ৬০ টাকা, মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
    confirmCall, // the model tries to place the order from the voice message
    { text: "ভয়েস মেসেজটি ভালোভাবে বুঝতে পারিনি। দয়া করে লিখে কনফার্ম করুন।" },
    confirmCall,
    { text: "আপনার অর্ডার গ্রহণ করা হয়েছে।" },
  ];
  const llm = new ScriptedLlm(steps);
  const deps: TurnDeps = { db, llm, embed: async () => null, now: () => NOW, config: DEFAULT_AI_CONFIG };
  const run = (text: string, media?: TurnMedia) => runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text, media });

  await run("M size, Rahim, 01712345678, House 4, Road 2, Mirpur, Dhaka");
  const voice = await run("", voiceTurn(true, "ji ji confirm"));
  assert.equal(voice.orderPlaced, false);
  assert.equal(db.orders.length, 0, "no order from the voice message");
  assert.match(voice.reply ?? "", /লিখে কনফার্ম/);
  assert.equal(voice.status, "replied");

  const typed = await run("ji confirm");
  assert.equal(typed.orderPlaced, true);
  assert.equal(db.orders.length, 1);
  assert.notEqual(typed.reply, holdMessage(TEST_SHOP, "ji confirm"));
});

test("S4 whole turn: a clear voice 'yes' without numbers is accepted like a typed one", async () => {
  const db = makeDb();
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  const llm = new ScriptedLlm([
    draftCall,
    summaryCall,
    { text: "অর্ডার: কটন পাঞ্জাবি (M) ১টি, ১৪৫০ টাকা, ডেলিভারি ৬০ টাকা, মোট ১৫১০ টাকা। কনফার্ম করবেন?" },
    confirmCall,
    { text: "আপনার অর্ডার গ্রহণ করা হয়েছে।" },
  ]);
  const deps: TurnDeps = { db, llm, embed: async () => null, now: () => NOW, config: DEFAULT_AI_CONFIG };
  await runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text: "M size, Rahim, 01712345678, House 4, Road 2, Mirpur, Dhaka" });
  const result = await runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text: "", media: voiceTurn(false, "ji confirm") });
  assert.equal(result.orderPlaced, true);
  assert.equal(db.orders.length, 1);
});
