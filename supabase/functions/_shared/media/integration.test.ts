import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_AI_CONFIG } from "../ai/config.ts";
import { runTurn, type TurnDeps } from "../ai/pipeline.ts";
import { makeDb, PANJABI_ID, TEST_SHOP } from "../ai/testing/fixtures.ts";
import { ScriptedLlm, type ScriptStep } from "../ai/testing/scripted_llm.ts";
import { customerEvent, makeHarness, T0 } from "../channels/testing/harness.ts";
import { mediaNote, processConversation } from "../channels/worker.ts";
import { DEFAULT_MEDIA_CONFIG } from "./config.ts";
import { createMediaResolver } from "./process.ts";
import { compareJson, describeJson, FakeMediaFetch, jpegBytes, m4aBytes, MemoryMediaDb, metaUrl, SHOP_ID, transcribeJson } from "./testing/helpers.ts";

const PRICE_REPLY = "জি, কটন পাঞ্জাবি আছে। দাম ১৪৫০ টাকা।";

function setup(steps: ScriptStep[]) {
  const h = makeHarness({ steps });
  const files = new FakeMediaFetch();
  const mediaDb = new MemoryMediaDb().addPhoto(PANJABI_ID, `${SHOP_ID}/${PANJABI_ID}/front.jpg`, jpegBytes(400));
  h.deps.media = createMediaResolver({
    llm: h.llm,
    ai: h.db,
    mediaDb,
    embed: async () => null,
    fetchFn: files.fetch,
    config: DEFAULT_MEDIA_CONFIG,
    searchMinScore: DEFAULT_AI_CONFIG.searchMinScore,
  });
  return { h, files, mediaDb };
}

const pictureEvent = (mid: string, text: string | null = null) =>
  customerEvent(text, mid, { attachmentTypes: ["image"], attachments: [{ type: "image", url: metaUrl(mid) }] });
const voiceEvent = (mid: string) => customerEvent(null, mid, { attachmentTypes: ["audio"], attachments: [{ type: "audio", url: metaUrl(mid) }] });

test("a product picture: matched, looked up with search_items, answered with the real price, one reply counted", async () => {
  const { h, files } = setup([
    { text: describeJson({ search_queries: ["panjabi"] }) },
    { text: compareJson({ best: 1, confidence: "high" }) },
    { calls: [{ name: "search_items", args: { queries: ["Cotton Panjabi"] } }] },
    { text: PRICE_REPLY },
  ]);
  files.add(metaUrl("pic1"), jpegBytes(900));

  const r = await h.ingest([pictureEvent("pic1")]);
  const summary = await processConversation(h.deps, r.conversationIds[0]);

  assert.deepEqual(summary, { batches: 1, replied: 1, skipped: 0, failed: 0, retry: 0 });
  assert.equal(h.messenger.sent.length, 1);
  assert.equal(h.messenger.sent[0].text, PRICE_REPLY);

  // The chat keeps a readable line, not the instructions for the AI.
  assert.deepEqual(h.db.messages.map((m) => [m.role, m.text]), [
    ["customer", '[Picture] Product photo. It is the shop item "Cotton Panjabi".'],
    ["assistant", PRICE_REPLY],
  ]);

  // The chat request (third model call) carried the hint after the customer's message.
  const chat = h.llm.requests[2];
  const lastUser = chat.contents.filter((c) => c.role === "user")[0];
  assert.match(JSON.stringify(lastUser.parts), /call search_items for \\"Cotton Panjabi\\"/);

  // One AI reply is counted however many files were opened; the file work is logged as tokens.
  assert.equal(h.db.usage.get("2026-11-18")?.plan, 1);
  const run = h.db.runs[0];
  assert.deepEqual(run.tools, ["media:picture", "media:picture_matched", "search_items"]);
  assert.equal(run.llmCalls, 4);
  assert.equal(run.inputTokens, 400);

  // Meta's download link is dropped once the event is finished.
  assert.deepEqual(h.channels.events[0].attachments, []);
  assert.equal(h.channels.events[0].status, "done");
});

test("the hint is for one turn only: the next turn does not carry it", async () => {
  const { h, files } = setup([
    { text: describeJson({ search_queries: ["panjabi"] }) },
    { text: compareJson() },
    { text: "জি, আছে।" },
    { text: "জি, আছে।" },
  ]);
  files.add(metaUrl("pic1"), jpegBytes(900));
  const first = await h.ingest([pictureEvent("pic1")]);
  await processConversation(h.deps, first.conversationIds[0]);
  const second = await h.ingest([customerEvent("L size ache?", "m2")]);
  await processConversation(h.deps, second.conversationIds[0]);

  const lastRequest = JSON.stringify(h.llm.requests.at(-1)!.contents);
  assert.match(lastRequest, /\[Picture\] Product photo\. It is the shop item/);
  assert.doesNotMatch(lastRequest, /Before you say a price or stock number/);
});

test("text with a picture: both are kept in one customer message", async () => {
  const { h, files } = setup([
    { text: describeJson({ search_queries: ["panjabi"] }) },
    { text: compareJson() },
    { text: "জি, আছে।" },
  ]);
  files.add(metaUrl("pic1"), jpegBytes(900));
  const r = await h.ingest([pictureEvent("pic1", "eta ki ache?")]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.db.messages[0].text, 'eta ki ache?\n[Picture] Product photo. It is the shop item "Cotton Panjabi".');
});

test("a voice message: transcribed, answered like typed text, the transcript is in the chat", async () => {
  const { h, files } = setup([
    { text: transcribeJson({ transcript: "panjabi ache? dam koto?" }) },
    { calls: [{ name: "search_items", args: { queries: ["panjabi"] } }] },
    { text: PRICE_REPLY },
  ]);
  files.add(metaUrl("v1"), m4aBytes(800));
  const r = await h.ingest([voiceEvent("v1")]);
  await processConversation(h.deps, r.conversationIds[0]);

  assert.equal(h.messenger.sent[0].text, PRICE_REPLY);
  assert.equal(h.db.messages[0].text, '[Voice message] "panjabi ache? dam koto?"');
  assert.deepEqual(h.db.runs[0].tools, ["media:voice", "media:voice_transcript", "search_items"]);
  assert.equal(h.db.usage.get("2026-11-18")?.plan, 1);
});

test("an unclear voice message: the AI asks the customer to say it again, and the AI is not given a guess", async () => {
  const { h, files } = setup([
    { text: transcribeJson({ transcript: "", confidence: "low" }) },
    { text: "দুঃখিত, বুঝতে পারিনি। আবার বলবেন বা লিখে জানাবেন?" },
  ]);
  files.add(metaUrl("v1"), m4aBytes(800));
  const r = await h.ingest([voiceEvent("v1")]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.db.messages[0].text, "[Voice message] Could not be understood.");
  assert.match(JSON.stringify(h.llm.requests[1].contents), /Do not guess what they said/);
  assert.equal(h.messenger.sent.length, 1);
});

test("a picture that cannot be downloaded: the AI still answers and asks for a new one", async () => {
  const { h } = setup([{ text: "ছবিটি খুলতে পারিনি। আবার পাঠাবেন?" }]);
  const r = await h.ingest([pictureEvent("expired")]);
  const summary = await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(summary.replied, 1);
  assert.equal(h.db.messages[0].text, "[Picture] Could not be opened.");
  assert.match(JSON.stringify(h.llm.requests[0].contents), /send it again/);
});

test("a video is not opened: the old note is used", async () => {
  const { h, files } = setup([{ text: "দুঃখিত, ভিডিও দেখতে পারছি না। লিখে জানান।" }]);
  const r = await h.ingest([customerEvent(null, "vid", { attachmentTypes: ["video"], attachments: [{ type: "video", url: metaUrl("vid") }] })]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.db.messages[0].text, mediaNote(false));
  assert.equal(files.calls.length, 0);
});

test("media switched off: pictures get the old note and nothing is downloaded", async () => {
  const { h, files } = setup([{ text: "দুঃখিত, ছবি দেখতে পারছি না।" }]);
  h.deps.media = createMediaResolver(offDeps(h, files));
  const r = await h.ingest([pictureEvent("pic1")]);
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(h.db.messages[0].text, mediaNote(false));
  assert.equal(files.calls.length, 0);
});

function offDeps(h: ReturnType<typeof makeHarness>, files: FakeMediaFetch) {
  return {
    llm: h.llm,
    ai: h.db,
    mediaDb: new MemoryMediaDb(),
    embed: async () => null,
    fetchFn: files.fetch,
    config: { ...DEFAULT_MEDIA_CONFIG, enabled: false },
    searchMinScore: DEFAULT_AI_CONFIG.searchMinScore,
  };
}

// ---------------------------------------------------------------------------
// Nothing is read, downloaded or paid for when the AI will not answer
// ---------------------------------------------------------------------------

test("paused after the picture arrived: not downloaded, not sent to the model", async () => {
  const { h, files } = setup([]);
  const r = await h.ingest([pictureEvent("pic1")]);
  h.channels.channels.get(h.channelId)!.paused = true;
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(files.calls.length, 0);
  assert.equal(h.llm.requests.length, 0);
  assert.equal(h.db.messages.length, 0);
  assert.deepEqual(h.channels.events[0].attachments, []);
});

test("daily limit used up after the picture arrived: not downloaded, not sent to the model", async () => {
  const { h, files } = setup([]);
  const r = await h.ingest([pictureEvent("pic1")]);
  h.db.dailyLimit = 0;
  const summary = await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(summary.replied, 0);
  assert.equal(files.calls.length, 0);
  assert.equal(h.llm.requests.length, 0);
});

test("the owner is chatting: the AI stays quiet, the files are not opened, a plain marker is saved", async () => {
  const { h, files } = setup([]);
  const r = await h.ingest([pictureEvent("pic1"), voiceEvent("v1")]);
  const conversation = h.db.conversations.get(r.conversationIds[0])!;
  conversation.silentUntil = new Date(T0.getTime() + 600_000).toISOString();
  await processConversation(h.deps, r.conversationIds[0]);
  assert.equal(files.calls.length, 0);
  assert.equal(h.llm.requests.length, 0);
  assert.equal(h.messenger.sent.length, 0);
  assert.equal(h.db.messages[0].text, "[Picture]\n[Voice message]");
});

// ---------------------------------------------------------------------------
// The pipeline on its own
// ---------------------------------------------------------------------------

async function pipelineSetup(steps: ScriptStep[]) {
  const db = makeDb();
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "messenger", customerRef: "psid-1" });
  const llm = new ScriptedLlm(steps);
  const deps: TurnDeps = { db, llm, embed: async () => null, now: () => T0, config: DEFAULT_AI_CONFIG };
  return { db, llm, deps, conversation };
}

test("pipeline: a picture-only message is not 'empty', and a message with nothing at all still is", async () => {
  const { deps, conversation } = await pipelineSetup([{ text: "জি, বলুন।" }]);
  const withMedia = await runTurn(deps, {
    shopId: TEST_SHOP.id,
    conversationId: conversation.id,
    text: "",
    media: {
      placeholder: "[Picture]",
      resolve: async () => ({ text: "[Picture] Not a product.", hint: null, usage: { inputTokens: 10, outputTokens: 5, llmCalls: 1 }, labels: ["media:picture"] }),
    },
  });
  assert.equal(withMedia.status, "replied");
  assert.equal(withMedia.usage.inputTokens, 110); // 10 for the picture + 100 for the chat call
  assert.equal(withMedia.usage.llmCalls, 2);
  assert.deepEqual(withMedia.tools, ["media:picture"]);

  const none = await runTurn(deps, { shopId: TEST_SHOP.id, conversationId: conversation.id, text: "  " });
  assert.equal(none.status, "rejected");
  assert.equal(none.reason, "empty_message");
});

test("pipeline: if opening the files fails unexpectedly, the placeholder is saved and the AI still answers", async () => {
  const { db, deps, conversation } = await pipelineSetup([{ text: "জি, বলুন।" }]);
  const result = await runTurn(deps, {
    shopId: TEST_SHOP.id,
    conversationId: conversation.id,
    text: "dekhen",
    media: {
      placeholder: "[Picture]",
      resolve: async () => {
        throw new Error("boom");
      },
    },
  });
  assert.equal(result.status, "replied");
  assert.equal(db.messages[0].text, "dekhen\n[Picture]");
});

test("pipeline: the media step is not run for a blocked customer or a paused shop", async () => {
  let opened = 0;
  const media = {
    placeholder: "[Picture]",
    resolve: async () => {
      opened++;
      return { text: "x", hint: null, usage: { inputTokens: 0, outputTokens: 0, llmCalls: 0 }, labels: [] };
    },
  };
  const blocked = await pipelineSetup([]);
  blocked.conversation.blocked = true;
  blocked.db.conversations.get(blocked.conversation.id)!.blocked = true;
  assert.equal((await runTurn(blocked.deps, { shopId: TEST_SHOP.id, conversationId: blocked.conversation.id, text: "", media })).status, "skipped");

  const paused = await pipelineSetup([]);
  paused.db.shop.aiState = "paused";
  assert.equal((await runTurn(paused.deps, { shopId: TEST_SHOP.id, conversationId: paused.conversation.id, text: "", media })).status, "skipped");
  assert.equal(opened, 0);
});
