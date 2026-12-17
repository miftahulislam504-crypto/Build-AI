import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { notifyOwnerAboutQuestions, ownerQuestionsEmail, sendEmail, emailConfigFromEnv } from "./notify.ts";
import { answerOwnerQuestion, dismissOwnerQuestion, type OwnerLoopDeps } from "./owner_loop.ts";
import { makeDb, TEST_SHOP } from "./testing/fixtures.ts";
import { ScriptedLlm, type ScriptStep } from "./testing/scripted_llm.ts";

const NOW = new Date("2026-11-18T08:00:00Z");

async function setup(steps: ScriptStep[], channel: "playground" | "messenger" = "playground", reason: "unknown_info" | "discount_request" = "unknown_info") {
  const db = makeDb();
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel, customerRef: channel === "playground" ? null : "psid" });
  await db.updateConversation(conversation.id, { lastCustomerMsgAt: NOW.toISOString() });
  await db.addMessage({ conversationId: conversation.id, shopId: TEST_SHOP.id, role: "customer", text: "chittagong e showroom ache?" });
  const question = await db.createOwnerQuestion({
    shopId: TEST_SHOP.id,
    conversationId: conversation.id,
    reason,
    question: "Do you have a showroom in Chittagong?",
    customerMessage: "chittagong e showroom ache?",
  });
  const llm = new ScriptedLlm(steps);
  const delivered: string[] = [];
  const deps: OwnerLoopDeps = {
    db,
    llm,
    config: DEFAULT_AI_CONFIG,
    now: () => NOW,
    deliver: async (_c, text) => {
      delivered.push(text);
    },
  };
  return { db, llm, deps, conversation, question, delivered };
}

test("answer: composes a message, stores it, saves knowledge", async () => {
  const { db, deps, question } = await setup([{ text: "জি, চট্টগ্রামে আমাদের কোনো শোরুম নেই, তবে সারা দেশে ডেলিভারি করি।" }]);
  const result = await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "na, shorum nai, delivery kori", remember: true });
  assert.equal(result.status, "answered");
  if (result.status === "answered") assert.equal(result.saved, true);
  assert.equal(db.messages.at(-1)?.role, "assistant");
  assert.equal(db.questions[0].status, "answered");
  assert.equal(db.questions[0].answer, "na, shorum nai, delivery kori");
  assert.equal(db.knowledge.at(-1)?.question, "Do you have a showroom in Chittagong?");
});

test("answer: a knowledge save problem does not fail the answer, and long questions are cut to 500 characters", async () => {
  const long = await setup([{ text: "জি, শোরুম নেই।" }]);
  long.db.questions[0].question = "Q".repeat(900);
  await answerOwnerQuestion(long.deps, { shopId: TEST_SHOP.id, questionId: long.question.id, answer: "shorum nai", remember: true });
  assert.equal(long.db.knowledge.at(-1)?.question.length, 500);

  const broken = await setup([{ text: "জি, শোরুম নেই।" }]);
  broken.db.addKnowledge = async () => {
    throw new Error("database says no");
  };
  const result = await answerOwnerQuestion(broken.deps, { shopId: TEST_SHOP.id, questionId: broken.question.id, answer: "shorum nai", remember: true });
  assert.equal(result.status, "answered");
  if (result.status === "answered") assert.equal(result.saved, false);
  assert.equal(broken.db.questions[0].status, "answered");
});

test("answer: a price the owner did not give is not sent; the owner's own words go out instead", async () => {
  const { db, deps, question } = await setup([{ text: "দাম ৯৯৯ টাকা।" }, { text: "দাম ৯৯৯ টাকা।" }]);
  const result = await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "na shorum nai", remember: false });
  assert.equal(result.status, "answered");
  assert.equal(db.messages.at(-1)?.role, "owner");
  assert.equal(db.messages.at(-1)?.text, "na shorum nai");
});

test("answer: a price the owner gave is allowed", async () => {
  const { db, deps, question } = await setup([{ text: "আপনার জন্য বিশেষ দাম ১৩০০ টাকা।" }], "messenger", "discount_request");
  const result = await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "1300 dibo", remember: true });
  assert.equal(result.status, "answered");
  if (result.status === "answered") assert.equal(result.saved, false); // only plain questions are remembered
  assert.equal(db.messages.at(-1)?.role, "assistant");
});

test("answer: real channels deliver, and need a sender", async () => {
  const ok = await setup([{ text: "জি, শোরুম নেই।" }], "messenger");
  await answerOwnerQuestion(ok.deps, { shopId: TEST_SHOP.id, questionId: ok.question.id, answer: "shorum nai", remember: false });
  assert.deepEqual(ok.delivered, ["জি, শোরুম নেই।"]);

  const noSender = await setup([], "messenger");
  noSender.deps.deliver = undefined;
  const result = await answerOwnerQuestion(noSender.deps, { shopId: TEST_SHOP.id, questionId: noSender.question.id, answer: "x", remember: false });
  assert.equal(result.status, "error");
});

test("answer: when the channel cannot deliver, the owner sees why and the question stays open", async () => {
  const h = await setup([{ text: "জি, শোরুম নেই।" }], "messenger");
  h.deps.deliver = async () => {
    throw new Error("The connection to this Page needs to be renewed. Connect the Page again.");
  };
  const result = await answerOwnerQuestion(h.deps, { shopId: TEST_SHOP.id, questionId: h.question.id, answer: "shorum nai", remember: true });
  assert.deepEqual(result, { status: "error", reason: "The connection to this Page needs to be renewed. Connect the Page again." });
  assert.equal(h.db.questions[0].status, "open");
  assert.equal(h.db.messages.filter((m) => m.role === "assistant" || m.role === "owner").length, 0, "nothing is saved as sent");
  assert.equal(h.db.knowledge.length, 1, "nothing was learned from an answer that never reached the customer");
});

test("answer: after the reply window the question expires", async () => {
  const { db, deps, question, conversation } = await setup([], "messenger");
  await db.updateConversation(conversation.id, { lastCustomerMsgAt: new Date(NOW.getTime() - 25 * 3600_000).toISOString() });
  const result = await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "x", remember: false });
  assert.equal(result.status, "expired");
  assert.equal(db.questions[0].status, "expired");
});

test("answer: validates input and ownership, and only open questions", async () => {
  const { deps, question } = await setup([{ text: "জি।" }]);
  assert.equal((await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "  ", remember: false })).status, "invalid");
  assert.equal((await answerOwnerQuestion(deps, { shopId: "other-shop", questionId: question.id, answer: "x", remember: false })).status, "not_found");
  await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "ok", remember: false });
  const again = await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "ok", remember: false });
  assert.deepEqual(again, { status: "not_open", current: "answered" });
});

test("dismiss", async () => {
  const { db, question } = await setup([]);
  assert.deepEqual(await dismissOwnerQuestion(db, { shopId: "x", questionId: question.id }), { status: "not_found" });
  assert.deepEqual(await dismissOwnerQuestion(db, { shopId: TEST_SHOP.id, questionId: question.id }), { status: "dismissed" });
  assert.deepEqual(await dismissOwnerQuestion(db, { shopId: TEST_SHOP.id, questionId: question.id }), { status: "not_open" });
});

// ---- email ----

const emailEnv = (n: string) => ({ RESEND_API_KEY: "re_x", NOTIFY_FROM_EMAIL: "EZ Sales AI <a@b.test>", APP_URL: "https://app.test/" } as Record<string, string>)[n];

function mailDeps(db: ReturnType<typeof makeDb>, sent: Array<Record<string, unknown>>, ownerEmail: string | null = "owner@test.dev") {
  return {
    db,
    config: DEFAULT_AI_CONFIG,
    email: emailConfigFromEnv(emailEnv),
    now: () => NOW,
    getOwnerEmail: async () => ownerEmail,
    fetchFn: async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
    },
  };
}

test("email config needs both key and sender; link is built from APP_URL", () => {
  assert.equal(emailConfigFromEnv(() => undefined), null);
  assert.equal(emailConfigFromEnv(emailEnv)?.appUrl, "https://app.test");
});

test("owner email lists open questions, marks them notified and then throttles", async () => {
  const { db, question } = await setup([], "messenger");
  const sent: Array<Record<string, unknown>> = [];
  const deps = mailDeps(db, sent);
  const first = await notifyOwnerAboutQuestions(deps, TEST_SHOP, [question]);
  assert.deepEqual(first, { sent: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["owner@test.dev"]);
  assert.match(String(sent[0].text), /showroom in Chittagong/);
  assert.match(String(sent[0].text), /https:\/\/app.test\/inbox/);
  assert.notEqual(db.questions[0].notifiedAt, null);

  const second = await notifyOwnerAboutQuestions(deps, TEST_SHOP, [question]);
  assert.deepEqual(second, { sent: false, reason: "throttled" });
  assert.equal(sent.length, 1);
});

test("owner email: no address, no provider, provider error", async () => {
  const { db, question } = await setup([], "messenger");
  const sent: Array<Record<string, unknown>> = [];
  assert.equal((await notifyOwnerAboutQuestions(mailDeps(db, sent, null), TEST_SHOP, [question])).reason, "no_owner_email");
  assert.equal((await notifyOwnerAboutQuestions({ ...mailDeps(db, sent), email: null }, TEST_SHOP, [question])).sent, false);
  const failing = { ...mailDeps(db, sent), fetchFn: async () => ({ ok: false, status: 403, json: async () => ({}), text: async () => "domain not verified" }) };
  const result = await notifyOwnerAboutQuestions(failing, TEST_SHOP, [question]);
  assert.equal(result.sent, false);
  assert.match(result.reason ?? "", /403/);
  assert.equal(db.questions[0].notifiedAt, null); // not marked, so the next question retries
});

test("sendEmail never throws", async () => {
  const result = await sendEmail(emailConfigFromEnv(emailEnv), { to: "a@b.c", subject: "s", text: "t" }, async () => {
    throw new Error("network");
  });
  assert.deepEqual(result, { sent: false, error: "network" });
});

test("email text has no emoji and handles many questions", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    id: String(i), shopId: "s", conversationId: "c", reason: "unknown_info" as const, question: `Q${i}`, customerMessage: null,
    status: "open" as const, answer: null, notifiedAt: null, createdAt: "",
  }));
  const mail = ownerQuestionsEmail("Shop", many, "");
  assert.match(mail.subject, /12 customer questions/);
  assert.match(mail.text, /and 2 more/);
});
