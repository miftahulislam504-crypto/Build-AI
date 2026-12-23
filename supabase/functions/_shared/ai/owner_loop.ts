// The owner loop: the owner answers a question in the app, the AI turns the one-line answer into a
// message in the customer's language, sends it and (optionally) saves it as knowledge.
import { dhakaDay, dhakaDateTimeLabel, type AiConfig } from "./config.ts";
import { checkReply, buildFixInstruction, type GuardFailure } from "./guard.ts";
import { toContents } from "./pipeline.ts";
import type { AiDb, ConversationRecord, LlmContent, LlmProvider, OwnerQuestionRecord, ShopContext } from "./types.ts";

export interface OwnerLoopDeps {
  db: AiDb;
  llm: LlmProvider;
  config: AiConfig;
  now: () => Date;
  /** Sends a message on a real channel (Phase 3 and 6). The test chat needs no sender: the stored message is the delivery. */
  deliver?: (conversation: ConversationRecord, text: string) => Promise<void>;
}

export type OwnerAnswerResult =
  | {
    status: "answered";
    message: string;
    /** The answer was saved and the AI uses it from now on. */
    saved: boolean;
    /** The shop already had a different answer to this question: the new one is saved but waits for the owner's decision (S3, B6). */
    needsReview?: boolean;
  }
  | { status: "expired" }
  | { status: "not_found" }
  | { status: "not_open"; current: OwnerQuestionRecord["status"] }
  | { status: "invalid"; reason: string }
  | { status: "error"; reason: string };

export function composeSystemPrompt(shop: ShopContext, now: Date): string {
  const language =
    shop.replyLanguage === "bn"
      ? "Write in Bengali script."
      : shop.replyLanguage === "en"
      ? "Write in English."
      : "Write in the customer's language: Bengali script for Bengali or Banglish, English for English.";
  return [
    `You write one short chat message to a customer of "${shop.name}", on behalf of the shop owner. Now: ${dhakaDateTimeLabel(now)} (Asia/Dhaka).`,
    "The customer asked something you could not answer. The owner has now answered in a few words.",
    `- ${language}`,
    `- ${shop.useEmoji ? "At most one simple emoji." : "Do not use emoji."} Plain text only, polite, one to three sentences.`,
    "- Use only the owner's answer for facts. Do not add prices, dates, promises or details the owner did not give.",
    "- Do not mention that the owner was asked. Write only the message to the customer, nothing else.",
  ].join("\n");
}

export async function answerOwnerQuestion(
  deps: OwnerLoopDeps,
  args: { shopId: string; questionId: string; answer: string; remember: boolean },
): Promise<OwnerAnswerResult> {
  const { db, llm, config } = deps;
  const answer = args.answer.trim();
  if (answer === "") return { status: "invalid", reason: "Write an answer first." };
  if (answer.length > 1000) return { status: "invalid", reason: "Keep the answer under 1000 characters." };

  const question = await db.getOwnerQuestion(args.questionId);
  if (!question || question.shopId !== args.shopId) return { status: "not_found" };
  if (question.status !== "open") return { status: "not_open", current: question.status };

  const shop = await db.getShop(args.shopId);
  const conversation = await db.getConversation(question.conversationId);
  if (!shop || !conversation) return { status: "not_found" };

  const now = deps.now();
  const playground = conversation.channel === "playground";

  // Messenger and WhatsApp only allow a reply within a window after the customer's last message.
  if (!playground && conversation.lastCustomerMsgAt) {
    const age = now.getTime() - new Date(conversation.lastCustomerMsgAt).getTime();
    if (age > config.replyWindowHours * 3600_000) {
      await db.updateOwnerQuestion(question.id, { status: "expired" });
      return { status: "expired" };
    }
  }
  if (!playground && !deps.deliver) return { status: "error", reason: "This channel cannot send messages yet." };

  const history = await db.loadMessages(conversation.id, 8);
  const customerTexts = history.filter((m) => m.role === "customer").map((m) => m.text);
  const priorAssistantTexts = history.filter((m) => m.role === "assistant").map((m) => m.text);
  const transcript = toContents(history)
    .map((c) => `${c.role === "user" ? "Customer" : "Shop"}: ${c.parts.map((p) => p.text ?? "").join(" ")}`)
    .join("\n");

  const prompt = [
    `Conversation so far:\n${transcript}`,
    `Question asked of the owner: ${question.question}`,
    `Owner's answer: ${answer}`,
  ].join("\n\n");

  let message: string | null = null;
  let viaAi = true;
  let tokensIn = 0;
  let tokensOut = 0;
  const failures: GuardFailure[] = [];
  const contents: LlmContent[] = [{ role: "user", parts: [{ text: prompt }] }];

  for (let attempt = 0; attempt <= config.guardRetries && message === null; attempt++) {
    const response = await llm.generate({
      system: composeSystemPrompt(shop, now),
      contents,
      maxOutputTokens: config.maxOutputTokens,
      temperature: config.temperature,
    });
    tokensIn += response.usage.inputTokens;
    tokensOut += response.usage.outputTokens;
    if (response.blocked) break;
    const checked = checkReply({ reply: response.text, shop, customerTexts, priorAssistantTexts, toolResults: [], ownerAnswer: answer });
    if (checked.ok) {
      message = checked.text;
    } else {
      failures.push(...checked.failures);
      contents.push({ role: "model", parts: [{ text: response.text || "(no reply)" }] });
      contents.push({ role: "user", parts: [{ text: buildFixInstruction(checked.failures) }] });
    }
  }

  // The model could not produce a safe message: send the owner's own words.
  if (message === null) {
    message = answer;
    viaAi = false;
  }

  let role: "assistant" | "owner" = viaAi ? "assistant" : "owner";
  if (viaAi) {
    const consumed = await db.consumeReply({
      shopId: shop.id,
      day: dhakaDay(now),
      playground,
      inputTokens: tokensIn,
      outputTokens: tokensOut,
      playgroundCap: config.playgroundDailyCap * 2,
    });
    // Out of replies: the owner's answer still goes out, as the owner's own message.
    if (consumed.source === "denied") {
      message = answer;
      role = "owner";
    }
  }

  if (!playground && deps.deliver) {
    try {
      await deps.deliver(conversation, message);
    } catch (error) {
      // The message was not delivered, so the question stays open and the owner can try again.
      return { status: "error", reason: error instanceof Error ? error.message : "The message could not be sent." };
    }
  }

  await db.addMessage({
    conversationId: conversation.id,
    shopId: shop.id,
    role,
    text: message,
    meta: { via: "owner_answer", question_id: question.id, guard_failures: failures.map((f) => f.code) },
  });
  await db.updateOwnerQuestion(question.id, { status: "answered", answer, answeredAt: now.toISOString() });

  let saved = false;
  let needsReview = false;
  if (args.remember && question.reason === "unknown_info") {
    // The answer is already sent and recorded. Saving it as knowledge is a bonus and must not fail
    // the request (the knowledge table limits a question to 500 characters).
    try {
      const outcome = await db.addKnowledge({ shopId: shop.id, question: question.question.slice(0, 500), answer });
      saved = outcome === "saved";
      needsReview = outcome === "needs_review";
    } catch (_error) {
      saved = false;
    }
  }

  await db.logRun({
    shopId: shop.id,
    conversationId: conversation.id,
    channel: conversation.channel,
    model: llm.model,
    status: "replied",
    llmCalls: viaAi ? 1 : 0,
    inputTokens: tokensIn,
    outputTokens: tokensOut,
    tools: ["owner_answer"],
    guardFailures: failures.map((f) => f.code),
    latencyMs: 0,
  });

  return needsReview ? { status: "answered", message, saved, needsReview } : { status: "answered", message, saved };
}

export async function dismissOwnerQuestion(
  db: AiDb,
  args: { shopId: string; questionId: string },
): Promise<{ status: "dismissed" | "not_found" | "not_open" }> {
  const question = await db.getOwnerQuestion(args.questionId);
  if (!question || question.shopId !== args.shopId) return { status: "not_found" };
  if (question.status !== "open") return { status: "not_open" };
  await db.updateOwnerQuestion(question.id, { status: "dismissed" });
  return { status: "dismissed" };
}
