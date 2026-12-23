// One AI turn: checks, context, the model and tool loop, the output guard, sending and metering.
// Everything outside the pipeline (database, model, embeddings, email) is injected, so the same code
// runs in the Edge Function, in unit tests with a scripted model and in the eval harness.
import { withDeadline } from "../timeouts.ts";
import { type AiConfig, dhakaDay } from "./config.ts";
import { buildFixInstruction, checkReply, type GuardFailure } from "./guard.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { executeTool, newTurnState, TOOL_DECLARATIONS, type TurnState } from "./tools.ts";
import { bengaliShare } from "./text.ts";
import type {
  AiDb,
  ConversationRecord,
  LlmContent,
  LlmProvider,
  OrderNotice,
  OwnerQuestionRecord,
  ShopContext,
  StoredMessage,
  TurnMedia,
} from "./types.ts";

export interface TurnDeps {
  db: AiDb;
  llm: LlmProvider;
  embed: (texts: string[]) => Promise<number[][] | null>;
  now: () => Date;
  config: AiConfig;
  /** Called after a real-channel reply when the AI queued questions for the owner (email). */
  onOwnerQuestions?: (shop: ShopContext, questions: OwnerQuestionRecord[]) => Promise<void>;
  /** Called once when the last reply of the day was just used. */
  onLimitReached?: (shop: ShopContext) => Promise<void>;
  /** Called after a real-channel reply when this turn saved an order (email to the owner). */
  onOrderPlaced?: (shop: ShopContext, order: OrderNotice) => Promise<void>;
}

export interface TurnInput {
  shopId: string;
  conversationId: string;
  /** What the customer typed. May be empty when the message is only a picture or a voice message. */
  text: string;
  /**
   * Pictures and voice messages of this message (Phase 5). They are opened only after the checks
   * have passed and only when the AI will really answer, so a paused shop, an empty daily limit,
   * a blocked customer or a chat the owner is handling never pays for them.
   */
  media?: TurnMedia;
  /**
   * A short instruction for this turn only (not saved in the chat). Used by WhatsApp to tell the AI which
   * ad a chat came from. It is added after the customer's message, like the hint of a picture.
   */
  turnHint?: string;
  /**
   * Stays the same when the same messages are tried again, so a retried turn does not save the customer's
   * message twice (R-05). The channel worker uses the ids of the waiting events.
   */
  messageKey?: string;
  /**
   * Asked once the reply is ready and before it is saved, counted or sent. A reason means "do not send": the
   * owner paused the channel or switched the schedule while the model was writing (R-03).
   */
  beforeSend?: () => Promise<string | null>;
}

export type TurnStatus = "replied" | "fallback_owner" | "skipped" | "limit_reached" | "busy" | "rejected" | "error";

export interface TurnResult {
  status: TurnStatus;
  reply: string | null;
  /** The saved reply (for marking whether it was delivered). */
  replyMessageId?: string | null;
  /** Why nothing was sent, for statuses other than replied. */
  reason?: string;
  orderId: string | null;
  orderPlaced: boolean;
  ownerQuestionCount: number;
  tools: string[];
  guardFailures: string[];
  usage: { inputTokens: number; outputTokens: number; llmCalls: number };
}

function emptyResult(status: TurnStatus, reason?: string): TurnResult {
  return {
    status,
    reply: null,
    reason,
    orderId: null,
    orderPlaced: false,
    ownerQuestionCount: 0,
    tools: [],
    guardFailures: [],
    usage: { inputTokens: 0, outputTokens: 0, llmCalls: 0 },
  };
}

/** Message shown to the customer when the AI cannot give a safe answer. */
export function holdMessage(shop: ShopContext, customerText: string): string {
  const bn = "আপনার প্রশ্নটি আমি দোকানের মালিককে জানিয়েছি। তিনি শীঘ্রই আপনাকে উত্তর দেবেন।";
  const en = "I have passed your question to the shop owner. They will reply to you soon.";
  if (shop.replyLanguage === "bn") return bn;
  if (shop.replyLanguage === "en") return en;
  return bengaliShare(customerText).share > 0.3 ? bn : `${bn}\n${en}`;
}

/**
 * The same, for the case that the order WAS saved in this turn but the reply failed the guard. The customer must not be
 * told that "a question was passed on" when the order is in: the words say only what is true (S3, B3).
 */
export function orderReceivedHoldMessage(shop: ShopContext, customerText: string): string {
  const bn = "আপনার অর্ডারের তথ্য আমরা পেয়েছি। দোকানের মালিক এটি দেখে শীঘ্রই আপনাকে জানাবেন।";
  const en = "We have your order details. The shop owner will check them and get back to you soon.";
  if (shop.replyLanguage === "bn") return bn;
  if (shop.replyLanguage === "en") return en;
  return bengaliShare(customerText).share > 0.3 ? bn : `${bn}\n${en}`;
}

/** Messages become model turns. Neighbouring turns of the same role are merged. */
export function toContents(messages: StoredMessage[]): LlmContent[] {
  const contents: LlmContent[] = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    const role: "user" | "model" = m.role === "customer" ? "user" : "model";
    const text = m.role === "owner" ? `[The owner replied by hand] ${m.text}` : m.text;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push({ text });
    else contents.push({ role, parts: [{ text }] });
  }
  return contents;
}

export async function runTurn(deps: TurnDeps, input: TurnInput): Promise<TurnResult> {
  const { db, config } = deps;
  const started = Date.now();
  const now = deps.now();
  const day = dhakaDay(now);

  const shop = await db.getShop(input.shopId);
  if (!shop) return emptyResult("error", "shop_not_found");
  const conversation = await db.getConversation(input.conversationId);
  if (!conversation || conversation.shopId !== shop.id) return emptyResult("error", "conversation_not_found");

  const text = input.text.trim();
  if (text === "" && !input.media) return emptyResult("rejected", "empty_message");
  if (text.length > config.maxCustomerMessageChars) return emptyResult("rejected", "message_too_long");

  const playground = conversation.channel === "playground";

  // Pre-checks. When one fails nothing is read, answered or counted.
  if (conversation.blocked) return emptyResult("skipped", "blocked");
  if (playground) {
    const used = await db.getPlaygroundReplies(shop.id, day);
    if (used >= config.playgroundDailyCap) return emptyResult("limit_reached", "playground_cap");
  } else {
    if (shop.aiState === "off" || shop.aiState === "paused") return emptyResult("skipped", "ai_not_active");
    // R-12: one chat cannot use up the plan, or loop with another bot, by itself.
    const hourAgo = new Date(now.getTime() - 3600_000).toISOString();
    const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString();
    if (
      (await db.countAssistantReplies(conversation.id, hourAgo)) >= config.maxRepliesPerConversationPerHour ||
      (await db.countAssistantReplies(conversation.id, dayAgo)) >= config.maxRepliesPerConversationPerDay
    ) {
      // The owner still sees what the customer wrote.
      await db
        .addMessage({
          conversationId: conversation.id,
          shopId: shop.id,
          role: "customer",
          text,
          ...(input.messageKey ? { externalKey: input.messageKey } : {}),
        })
        .catch(() => {});
      return emptyResult("skipped", "conversation_rate_limited");
    }
    const remaining = await db.getRemainingReplies(shop.id, day);
    if (remaining === null) return emptyResult("skipped", "no_plan");
    if (remaining <= 0) {
      if (shop.aiState !== "limit_reached") await db.setAiState(shop.id, "limit_reached");
      return emptyResult("limit_reached", "daily_limit");
    }
    // The day rolled over (or credits were added) since the state was set: wake up again.
    if (shop.aiState === "limit_reached") {
      await db.setAiState(shop.id, "active");
      shop.aiState = "active";
    }
  }

  if (!(await db.claimConversation(conversation.id, config.claimTtlSeconds))) return emptyResult("busy", "conversation_busy");

  try {
    return await answer(deps, shop, conversation, text, input.media ?? null, started, now, day, playground, input.turnHint ?? null, input);
  } catch (error) {
    await db
      .logRun({
        shopId: shop.id,
        conversationId: conversation.id,
        channel: conversation.channel,
        model: deps.llm.model,
        status: "error",
        llmCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        tools: [],
        guardFailures: [],
        latencyMs: Date.now() - started,
      })
      .catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    return emptyResult("error", message.slice(0, 300));
  } finally {
    await db.releaseConversation(conversation.id).catch(() => {});
  }
}

/**
 * Looks again, right before a reply is saved and sent, at what may have changed while the model was writing.
 * Returns the reason not to send, or null. The test chat is never blocked.
 */
async function sendBlockReason(
  deps: TurnDeps,
  shopId: string,
  conversationId: string,
  playground: boolean,
  beforeSend: (() => Promise<string | null>) | undefined,
): Promise<string | null> {
  if (playground) return null;
  const { db } = deps;
  const shop = await db.getShop(shopId);
  if (!shop || shop.aiState === "off" || shop.aiState === "paused") return "ai_not_active";
  const conversation = await db.getConversation(conversationId);
  if (!conversation || conversation.blocked) return "blocked";
  if (conversation.silentUntil && new Date(conversation.silentUntil).getTime() > deps.now().getTime()) return "owner_is_chatting";
  return beforeSend ? await beforeSend() : null;
}

async function answer(
  deps: TurnDeps,
  shop: ShopContext,
  conversation: ConversationRecord,
  typedText: string,
  media: TurnMedia | null,
  started: number,
  now: Date,
  day: string,
  playground: boolean,
  turnHint: string | null,
  input: TurnInput,
): Promise<TurnResult> {
  const { db, llm, config } = deps;

  // Pictures and voice messages are opened here, after the pre-checks. When the owner is chatting
  // the AI stays quiet, so the files are not opened (and not paid for): a plain marker is saved.
  let text = typedText;
  let hint: string | null = null;
  const mediaLabels: string[] = [];
  const mediaUsage = { inputTokens: 0, outputTokens: 0, llmCalls: 0 };
  let writtenConfirmationNeeded = false;
  if (media) {
    const ownerIsChatting = conversation.silentUntil !== null && new Date(conversation.silentUntil).getTime() > now.getTime();
    const resolved = ownerIsChatting ? null : await media.resolve().catch(() => null);
    if (resolved) {
      text = [typedText, resolved.text].filter((part) => part !== "").join("\n");
      hint = resolved.hint;
      writtenConfirmationNeeded = resolved.needsWrittenConfirmation === true;
      mediaLabels.push(...resolved.labels);
      mediaUsage.inputTokens = resolved.usage.inputTokens;
      mediaUsage.outputTokens = resolved.usage.outputTokens;
      mediaUsage.llmCalls = resolved.usage.llmCalls;
    } else {
      text = [typedText, media.placeholder].filter((part) => part !== "").join("\n");
    }
  }

  if (turnHint) hint = [hint, turnHint].filter((part) => part !== null && part !== "").join("\n");

  const customerMessage = await db.addMessage({
    conversationId: conversation.id,
    shopId: shop.id,
    role: "customer",
    text,
    ...(input.messageKey ? { externalKey: input.messageKey } : {}),
  });
  await db.updateConversation(conversation.id, { lastCustomerMsgAt: now.toISOString() });

  if (conversation.silentUntil && new Date(conversation.silentUntil).getTime() > now.getTime()) {
    return emptyResult("skipped", "owner_is_chatting");
  }

  const history = await db.loadMessages(conversation.id, config.historyMessages + 1);
  const contents = toContents(history);
  if (hint) {
    // For this turn only: what the pictures and voice messages mean and what to do next.
    const last = contents[contents.length - 1];
    if (last && last.role === "user") last.parts.push({ text: hint });
    else contents.push({ role: "user", parts: [{ text: hint }] });
  }
  const customerTexts = history.filter((m) => m.role === "customer").map((m) => m.text);
  const priorAssistantTexts = history.filter((m) => m.role === "assistant").map((m) => m.text);

  const earlier = history.length > config.historyMessages ? await db.loadSummary?.(conversation.id, shop.id) : null;
  const system = buildSystemPrompt(shop, now, earlier);
  const state: TurnState = newTurnState(conversation.orderDraft);
  const toolCtx = {
    db,
    shop,
    conversation,
    config,
    embed: deps.embed,
    now,
    customerMessage: text,
    customerMessageId: customerMessage.id,
    writtenConfirmationNeeded,
    state,
  };

  let inputTokens = mediaUsage.inputTokens;
  let outputTokens = mediaUsage.outputTokens;
  let cachedTokens = 0;
  let llmCalls = mediaUsage.llmCalls;
  let toolRounds = 0;
  let retriesLeft = config.guardRetries;
  const guardFailures: GuardFailure[] = [];
  let finalText: string | null = null;

  while (finalText === null) {
    // R-07: the whole turn has a budget below the conversation lock. Past it, stop and let the worker try again
    // later: the same customer message is found again, so nothing is saved twice.
    const remaining = config.turnBudgetMs - (Date.now() - started);
    if (remaining < 2000) throw new Error("turn_budget_exceeded");
    const response = await withDeadline(
      llm.generate({
        system,
        contents,
        tools: TOOL_DECLARATIONS,
        maxOutputTokens: config.maxOutputTokens,
        temperature: config.temperature,
      }),
      remaining,
      "turn_budget_exceeded",
    );
    llmCalls++;
    inputTokens += response.usage.inputTokens;
    outputTokens += response.usage.outputTokens;
    cachedTokens += response.usage.cachedTokens ?? 0;

    if (response.blocked) {
      guardFailures.push({ code: "empty", detail: `The model refused: ${response.blocked}` });
      break;
    }

    if (response.functionCalls.length > 0) {
      if (toolRounds >= config.maxToolRounds) break;
      toolRounds++;
      contents.push(response.content);
      const parts = [];
      for (const call of response.functionCalls) {
        const result = await executeTool(call.name, call.args, toolCtx);
        parts.push({ functionResponse: { name: call.name, response: result } });
      }
      contents.push({ role: "user", parts });
      continue;
    }

    const checked = checkReply({
      reply: response.text,
      shop,
      customerTexts,
      priorAssistantTexts,
      toolResults: state.toolResults,
      draft: state.draft,
      summaryTotal: state.summaryTotal,
      orderPlaced: state.orderPlaced,
      alreadyOrdered: conversation.state === "ordered",
    });
    if (checked.ok) {
      finalText = checked.text;
      break;
    }
    guardFailures.push(...checked.failures);
    if (retriesLeft <= 0) break;
    retriesLeft--;
    contents.push(response.content.parts.length > 0 ? response.content : { role: "model", parts: [{ text: "(no reply)" }] });
    contents.push({ role: "user", parts: [{ text: buildFixInstruction(checked.failures) }] });
  }

  let status: TurnStatus = "replied";
  if (finalText === null) {
    // The model could not give a correct answer: hold message to the customer, question to the owner.
    status = "fallback_owner";
    finalText = state.orderPlaced ? orderReceivedHoldMessage(shop, text) : holdMessage(shop, text);
    if (state.ownerQuestions.length === 0) {
      const open = await db.listOpenQuestions(conversation.id);
      if (open.length < 3) {
        const record = await db.createOwnerQuestion({
          shopId: shop.id,
          conversationId: conversation.id,
          reason: "other",
          question: `The AI could not answer safely. Please reply to the customer: ${text.slice(0, 400)}`,
          customerMessage: text.slice(0, 1000),
        });
        state.ownerQuestions.push(record);
      }
    }
  }

  // R-03: the model may have taken a while. Ask again whether this reply may still go out: the owner may have
  // paused the AI, switched the schedule, blocked the customer or started writing in the Page inbox.
  const stop = await sendBlockReason(deps, shop.id, conversation.id, playground, input.beforeSend);
  if (stop) {
    const skippedTools = [...mediaLabels, ...state.toolNames];
    await db
      .logRun({
        shopId: shop.id,
        conversationId: conversation.id,
        channel: conversation.channel,
        model: llm.model,
        status: "skipped",
        llmCalls,
        inputTokens,
        outputTokens,
        cachedTokens,
        tools: skippedTools,
        guardFailures: guardFailures.map((f) => f.code),
        latencyMs: Date.now() - started,
      })
      .catch(() => {});
    return { ...emptyResult("skipped", stop), tools: skippedTools, guardFailures: guardFailures.map((f) => f.code), usage: { inputTokens, outputTokens, llmCalls } };
  }

  // Count the reply. On a real channel the plan limit decides whether it may be sent at all.
  const consumed = await db.consumeReply({
    shopId: shop.id,
    day,
    playground,
    inputTokens,
    outputTokens,
    playgroundCap: config.playgroundDailyCap,
  });
  const tools = [...mediaLabels, ...state.toolNames];
  const failureCodes = guardFailures.map((f) => f.code);

  if (consumed.source === "denied") {
    await db.logRun({
      shopId: shop.id,
      conversationId: conversation.id,
      channel: conversation.channel,
      model: llm.model,
      status: "limit_reached",
      llmCalls,
      inputTokens,
      outputTokens,
      cachedTokens,
      tools,
      guardFailures: failureCodes,
      latencyMs: Date.now() - started,
    });
    return { ...emptyResult("limit_reached", "daily_limit"), tools, guardFailures: failureCodes };
  }

  const replyMessage = await db.addMessage({
    conversationId: conversation.id,
    shopId: shop.id,
    role: "assistant",
    text: finalText,
    meta: { via: "ai", tools, input_tokens: inputTokens, output_tokens: outputTokens, llm_calls: llmCalls, status },
  });

  if (consumed.limitReachedNow && deps.onLimitReached) await deps.onLimitReached(shop).catch(() => {});
  if (!playground && state.ownerQuestions.length > 0 && deps.onOwnerQuestions) {
    await deps.onOwnerQuestions(shop, state.ownerQuestions).catch(() => {});
  }
  if (!playground && state.newOrder && deps.onOrderPlaced) {
    await deps.onOrderPlaced(shop, state.newOrder).catch(() => {});
  }

  await db.logRun({
    shopId: shop.id,
    conversationId: conversation.id,
    channel: conversation.channel,
    model: llm.model,
    status,
    llmCalls,
    inputTokens,
    outputTokens,
    cachedTokens,
    tools,
    guardFailures: failureCodes,
    latencyMs: Date.now() - started,
  });

  return {
    status,
    reply: finalText,
    replyMessageId: replyMessage.id,
    orderId: state.orderId,
    orderPlaced: state.orderPlaced,
    ownerQuestionCount: state.ownerQuestions.length,
    tools,
    guardFailures: failureCodes,
    usage: { inputTokens, outputTokens, llmCalls },
  };
}
