// S3, workstream B6: an answer the owner chooses to remember never silently replaces an earlier answer to the same
// question. A different answer is saved NOT approved (the AI does not use it) and waits for the owner's decision.
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, TEST_SHOP } from "./testing/fixtures.ts";
import { MemoryDb } from "./testing/memory_db.ts";
import { DEFAULT_AI_CONFIG } from "./config.ts";
import { answerOwnerQuestion, type OwnerLoopDeps } from "./owner_loop.ts";
import { ScriptedLlm } from "./testing/scripted_llm.ts";

const NOW = new Date("2026-11-18T08:00:00Z");
const Q = "What is the delivery charge outside Dhaka?";

test("B6 a first answer is saved and used at once", async () => {
  const db = makeDb();
  assert.equal(await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q, answer: "120 taka" }), "saved");
  const found = (await db.searchKnowledge(TEST_SHOP.id, Q, null, 5)).filter((k) => k.question === Q); // the fixture has other saved answers
  assert.equal(found.length, 1);
});

test("B6 the same answer again is a duplicate, not a second copy", async () => {
  const db = makeDb();
  await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q, answer: "120 taka" });
  assert.equal(await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q, answer: " 120 taka " }), "duplicate");
  assert.equal(db.knowledge.filter((k) => k.question === Q).length, 1);
});

test("B6 a different answer to the same question waits for the owner; the old one stays in use", async () => {
  const db = makeDb();
  await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q, answer: "120 taka" });
  const outcome = await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q.toLowerCase().replace("?", " ?"), answer: "150 taka" });
  assert.equal(outcome, "needs_review");
  const used = await db.searchKnowledge(TEST_SHOP.id, Q, null, 5);
  assert.deepEqual(used.filter((k) => k.answer.endsWith("taka")).map((k) => k.answer), ["120 taka"], "the AI still gives the answer the owner approved");
  assert.equal(db.knowledge.find((k) => k.answer === "150 taka")?.approved, false);
  assert.deepEqual((await db.listKnowledge(TEST_SHOP.id, 10)).map((k) => k.answer).filter((a) => a.endsWith("taka")), ["120 taka"]);
});

test("B6 a question that only looks similar is a new question", async () => {
  const db = makeDb();
  await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q, answer: "120 taka" });
  assert.equal(await db.addKnowledge({ shopId: TEST_SHOP.id, question: "What is the delivery charge inside Dhaka?", answer: "60 taka" }), "saved");
});

test("B6 the owner loop reports the conflict and still sends the answer", async () => {
  const db: MemoryDb = makeDb();
  await db.addKnowledge({ shopId: TEST_SHOP.id, question: Q, answer: "120 taka" });
  const conversation = await db.createConversation({ shopId: TEST_SHOP.id, channel: "playground", customerRef: null });
  await db.updateConversation(conversation.id, { lastCustomerMsgAt: NOW.toISOString() });
  await db.addMessage({ conversationId: conversation.id, shopId: TEST_SHOP.id, role: "customer", text: "dhaka er baire koto?" });
  const question = await db.createOwnerQuestion({ shopId: TEST_SHOP.id, conversationId: conversation.id, reason: "unknown_info", question: Q, customerMessage: "dhaka er baire koto?" });
  const deps: OwnerLoopDeps = {
    db,
    llm: new ScriptedLlm([{ text: "ঢাকার বাইরে ডেলিভারি চার্জ ১৫০ টাকা।" }]),
    config: DEFAULT_AI_CONFIG,
    now: () => NOW,
    deliver: async () => {},
  };
  const result = await answerOwnerQuestion(deps, { shopId: TEST_SHOP.id, questionId: question.id, answer: "150 taka", remember: true });
  assert.equal(result.status, "answered");
  if (result.status === "answered") {
    assert.equal(result.saved, false, "not saved as the AI's answer");
    assert.equal(result.needsReview, true);
  }
  assert.equal(db.messages.at(-1)?.role, "assistant", "the customer still gets the answer");
});
