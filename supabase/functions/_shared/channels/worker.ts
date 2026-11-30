// The worker: takes the waiting messages of one conversation, runs one AI turn and sends the reply.
// It also sends owner answers and the optional reminders. Supabase Edge Functions replace the Cloud
// Tasks queue of the original plan: events wait in channel_events, the conversation lock keeps one
// worker per conversation, and a sweep (cron) picks up anything that was left behind.
import { bengaliShare } from "../ai/text.ts";
import { dhakaDay } from "../ai/config.ts";
import { runTurn, type TurnDeps } from "../ai/pipeline.ts";
import type { ConversationRecord, ShopContext } from "../ai/types.ts";
import type { MediaDownloader, MediaResolver } from "../media/process.ts";
import type { WhatsAppConfig } from "../whatsapp/config.ts";
import { adHint } from "../whatsapp/ad_hint.ts";
import { decideReply, enforceFreeLimit, type GuardDeps, recordWhatsAppSend, utcMonth } from "../whatsapp/gate.ts";
import type { WhatsAppApi, WhatsAppDb } from "../whatsapp/types.ts";
import type { ChannelConfig } from "./config.ts";
import { channelBlockReason, isNight } from "./controls.ts";
import type { ChannelDb, ChannelEventRecord, ChannelRecord, MessengerApi, SendOutcome } from "./types.ts";

/** What the worker needs to answer on WhatsApp (Phase 6). Without it WhatsApp channels are skipped. */
export interface WhatsAppWorkerDeps {
  api: WhatsAppApi;
  db: WhatsAppDb;
  config: WhatsAppConfig;
  /** Tells the owner about the free-limit warning and the switch-off. */
  notify?: GuardDeps["notify"];
}

export interface WorkerDeps {
  /** The AI pipeline's dependencies (database, model, embeddings, owner alerts). */
  turn: TurnDeps;
  channels: ChannelDb;
  messenger: MessengerApi;
  /** The decrypted Page token, or null when the channel has none. */
  getToken: (channelId: string) => Promise<string | null>;
  config: ChannelConfig;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Called when Meta says the Page token no longer works (the owner must connect again). */
  onChannelBroken?: (channel: ChannelRecord, reason: string) => Promise<void>;
  /** Opens pictures and voice messages (Phase 5). Without it they get the old "please write" note. */
  media?: MediaResolver;
  /** The WhatsApp API and rules (Phase 6). */
  whatsapp?: WhatsAppWorkerDeps;
}

/** What sending a message needs. The worker's dependencies are a superset of this. */
export type DeliverDeps = Pick<WorkerDeps, "channels" | "messenger" | "getToken" | "onChannelBroken" | "whatsapp"> & {
  now?: () => Date;
};

export type BatchOutcome = "replied" | "skipped" | "failed" | "retry" | "busy";

export interface ProcessSummary {
  batches: number;
  replied: number;
  skipped: number;
  failed: number;
  retry: number;
}

// Text for pictures and voice when they cannot be opened (media switched off, no model key, or a
// kind of file Phase 5 does not read, such as a video). The AI answers it like any message, so the
// shop's language, limits and guard rules all apply.
export function mediaNote(hasText: boolean): string {
  return hasText
    ? "[The customer also sent a picture, voice message or file that you cannot open yet. If it matters, ask them to describe it in writing.]"
    : "[The customer sent a picture, voice message or file that you cannot open yet. Politely ask them to write their message in text.]";
}

/** Joins the waiting events into the one customer message the AI answers. */
export function buildCustomerText(events: ChannelEventRecord[], maxChars: number): string {
  const texts = events.map((e) => (e.text ?? "").trim()).filter((t) => t !== "");
  const hasMedia = events.some((e) => e.attachmentTypes.length > 0);
  const note = hasMedia ? mediaNote(texts.length > 0) : "";
  const room = Math.max(maxChars - (note ? note.length + 1 : 0), 0);
  const body = texts.join("\n").slice(0, room).trim();
  return [body, note].filter((p) => p !== "").join("\n");
}

/** Only what the customer typed, without any note about files. */
export function joinTypedText(events: ChannelEventRecord[], maxChars: number): string {
  return events
    .map((e) => (e.text ?? "").trim())
    .filter((t) => t !== "")
    .join("\n")
    .slice(0, maxChars)
    .trim();
}

async function finish(deps: WorkerDeps, events: ChannelEventRecord[], status: "done" | "skipped" | "failed", reason?: string) {
  await deps.channels.finishEvents(events.map((e) => e.id), status, reason);
}

async function handleBrokenToken(deps: DeliverDeps, channel: ChannelRecord, message: string) {
  await deps.channels.setChannelError(channel.id, message, true);
  if (channel.status === "connected" && deps.onChannelBroken) await deps.onChannelBroken(channel, message).catch(() => {});
}

/**
 * Sends one message through the channel (Messenger or WhatsApp). Returns the outcome; records token
 * problems on the channel. On WhatsApp a sent message outside a free window is counted for the monthly
 * free allowance.
 */
async function sendThroughChannel(
  deps: DeliverDeps,
  channel: ChannelRecord,
  to: string,
  text: string,
  conversationId: string,
): Promise<SendOutcome> {
  const token = await deps.getToken(channel.id);
  if (!token) {
    const failure: SendOutcome = { ok: false, kind: "token_invalid", retryable: false, code: null, message: "This channel has no token. Connect it again." };
    await handleBrokenToken(deps, channel, failure.message);
    return failure;
  }
  let outcome: SendOutcome;
  if (channel.type === "whatsapp") {
    if (!deps.whatsapp) {
      return { ok: false, kind: "rejected", retryable: false, code: null, message: "WhatsApp is not set up on the server." };
    }
    outcome = await deps.whatsapp.api.sendText({ phoneNumberId: channel.externalId, token, to, text });
  } else {
    outcome = await deps.messenger.sendText({ pageId: channel.externalId, token, psid: to, text });
  }
  if (!outcome.ok) {
    if (outcome.kind === "token_invalid" || outcome.kind === "permission") {
      await handleBrokenToken(deps, channel, outcome.message);
    } else if (outcome.kind === "rejected" || outcome.kind === "rate_limited" || outcome.kind === "transient") {
      await deps.channels.setChannelError(channel.id, outcome.message, false).catch(() => {});
    }
  } else if (channel.type === "whatsapp" && deps.whatsapp) {
    // Bookkeeping must never turn a delivered message into a failure.
    try {
      await recordWhatsAppSend(
        { db: deps.whatsapp.db, config: deps.whatsapp.config, now: deps.now ?? (() => new Date()), notify: deps.whatsapp.notify },
        channel,
        conversationId,
      );
    } catch (error) {
      console.error("whatsapp usage bookkeeping failed", error instanceof Error ? error.message : error);
    }
  }
  return outcome;
}

/** Why the AI may not answer this WhatsApp chat now (mode, free window, free allowance), or null. */
async function whatsappBlockReason(deps: WorkerDeps, channel: ChannelRecord, conversationId: string): Promise<string | null> {
  const wa = deps.whatsapp;
  if (!wa) return "whatsapp_not_configured";
  const now = deps.now();
  const [state, usage] = await Promise.all([wa.db.getConversationState(conversationId), wa.db.getUsage(channel.id, utcMonth(now))]);
  const decision = decideReply({ channel, state, usage, config: wa.config, now });
  if (decision.allow) return null;
  if (decision.reason === "free_limit") {
    await enforceFreeLimit({ db: wa.db, config: wa.config, now: deps.now, notify: wa.notify }, channel, usage).catch(() => {});
  }
  return decision.reason;
}

async function handleBatch(deps: WorkerDeps, events: ChannelEventRecord[]): Promise<BatchOutcome> {
  const first = events[0];
  const channel = await deps.channels.getChannel(first.channelId);
  const now = deps.now();

  // The owner may have paused, switched the schedule or disconnected since the message arrived.
  const blocked = channel ? channelBlockReason(channel, now) : "not_connected";
  if (!channel || blocked) {
    await finish(deps, events, "skipped", blocked ?? "not_connected");
    return "skipped";
  }

  // WhatsApp: the mode and the free window decide whether the AI answers this chat at all.
  if (channel.type === "whatsapp") {
    const reason = await whatsappBlockReason(deps, channel, first.conversationId);
    if (reason) {
      await finish(deps, events, "skipped", reason);
      return "skipped";
    }
  }

  // WhatsApp files come with a media id; the link is asked for (with the channel's token) when opened.
  const download: MediaDownloader | undefined = channel.type === "whatsapp" && deps.whatsapp
    ? async (attachment, maxBytes, timeoutMs) => {
      const token = await deps.getToken(channel.id);
      if (!token || !attachment.mediaId) return { ok: false, reason: "bad_url" };
      return await deps.whatsapp!.api.downloadMedia({ token, mediaId: attachment.mediaId, maxBytes, timeoutMs });
    }
    : undefined;

  // Pictures and voice messages are opened inside the AI turn, after its pre-checks. Without a
  // resolver (or with nothing it can open) the old note is added to the text instead.
  const media =
    deps.media?.prepare(events, { shopId: first.shopId, maxChars: deps.turn.config.maxCustomerMessageChars, ...(download ? { download } : {}) }) ??
      null;
  const text = media
    ? joinTypedText(events, deps.turn.config.maxCustomerMessageChars)
    : buildCustomerText(events, deps.turn.config.maxCustomerMessageChars);
  if (text === "" && !media) {
    await finish(deps, events, "skipped", "nothing_to_answer");
    return "skipped";
  }

  // WhatsApp ad chat: until we have answered once, the AI is told which ad the customer came from.
  let turnHint: string | null = null;
  if (channel.type === "whatsapp" && deps.whatsapp) {
    const state = await deps.whatsapp.db.getConversationState(first.conversationId).catch(() => null);
    if (state && !state.fepRepliedAt) turnHint = adHint(state.adRef);
  }

  const result = await runTurn(deps.turn, {
    shopId: first.shopId,
    conversationId: first.conversationId,
    text,
    ...(media ? { media } : {}),
    ...(turnHint ? { turnHint } : {}),
  });

  if (result.status === "busy") {
    await deps.channels.releaseEvents(events, false);
    return "busy";
  }

  if (result.status === "error") {
    if (events.some((e) => e.attempts >= deps.config.maxAttempts)) {
      await finish(deps, events, "failed", result.reason ?? "error");
      return "failed";
    }
    await deps.channels.releaseEvents(events, true);
    return "retry";
  }

  if ((result.status !== "replied" && result.status !== "fallback_owner") || result.reply === null) {
    await finish(deps, events, "skipped", result.reason ?? result.status);
    return "skipped";
  }

  const conversation = await deps.turn.db.getConversation(first.conversationId);
  if (!conversation || !conversation.customerRef) {
    await finish(deps, events, "failed", "conversation_has_no_customer");
    return "failed";
  }

  // The reply is already saved and counted by the pipeline. If Meta refuses it, the owner can see
  // the failed event in the logs and the channel shows the error.
  const outcome = await sendThroughChannel(deps, channel, conversation.customerRef, result.reply, conversation.id);
  if (!outcome.ok) {
    await finish(deps, events, "failed", `${outcome.kind}: ${outcome.message}`);
    return "failed";
  }
  await finish(deps, events, "done");

  // Best effort, after the reply is out: remember the customer's name for the owner's lists.
  // (WhatsApp sends the name with the message, so it is saved when the message is received.)
  if (!conversation.customerName && channel.type === "messenger") {
    try {
      const token = await deps.getToken(channel.id);
      const name = token ? await deps.messenger.fetchName({ token, psid: conversation.customerRef }) : null;
      if (name) await deps.turn.db.updateConversation(conversation.id, { customerName: name });
    } catch {
      // The name is optional.
    }
  }
  return "replied";
}

/**
 * Answers everything that is waiting in one conversation. With debounce on, it first waits a few
 * seconds so a customer who sends three short messages gets one answer. When the conversation is
 * busy (another worker, or an owner answer being written) it waits and tries again.
 */
export async function processConversation(
  deps: WorkerDeps,
  conversationId: string,
  options: { debounce: boolean } = { debounce: true },
): Promise<ProcessSummary> {
  const summary: ProcessSummary = { batches: 0, replied: 0, skipped: 0, failed: 0, retry: 0 };
  if (options.debounce) await deps.sleep(deps.config.debounceMs);

  let rounds = 0;
  let busyWaits = 0;
  while (rounds < deps.config.maxRounds) {
    const events = await deps.channels.claimEvents(conversationId, deps.config.staleClaimSeconds);
    if (events.length === 0) break;

    const outcome = await handleBatch(deps, events);
    if (outcome === "busy") {
      if (++busyWaits > deps.config.busyRetries) break;
      await deps.sleep(deps.config.busyRetryMs);
      continue;
    }
    rounds++;
    summary.batches++;
    summary[outcome]++;
    // After an error the model is probably down. Leave the events for the next sweep.
    if (outcome === "retry") break;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Owner answers
// ---------------------------------------------------------------------------

/** Sends the owner's answer to the customer. Throws a readable error when it cannot be delivered. */
export async function deliverToConversation(deps: DeliverDeps, conversation: ConversationRecord, text: string): Promise<void> {
  if (conversation.channel === "playground" || !conversation.channelId || !conversation.customerRef) {
    throw new Error("This conversation is not on Messenger or WhatsApp.");
  }
  const channel = await deps.channels.getChannel(conversation.channelId);
  const whatsapp = channel?.type === "whatsapp";
  const where = whatsapp ? "number" : "Page";
  if (!channel || channel.status === "disconnected") throw new Error(`This ${where} is disconnected. Connect it again to send messages.`);
  if (channel.status === "needs_reconnect") throw new Error(`The connection to this ${where} needs to be renewed. Connect the ${where} again.`);

  const outcome = await sendThroughChannel(deps, channel, conversation.customerRef, text, conversation.id);
  if (outcome.ok) return;
  const platform = whatsapp ? "WhatsApp" : "Facebook";
  switch (outcome.kind) {
    case "window_closed":
      throw new Error(`${platform} only allows a reply within 24 hours of the customer's last message. Write to them directly on ${platform}.`);
    case "user_unavailable":
      throw new Error(`${platform} says this customer cannot be reached.`);
    case "token_invalid":
    case "permission":
      throw new Error(`The connection to this ${where} needs to be renewed. Connect the ${where} again.`);
    default:
      throw new Error(`${platform} did not accept the message (${outcome.message}). Try again in a moment.`);
  }
}

// ---------------------------------------------------------------------------
// Reminders for half-finished orders
// ---------------------------------------------------------------------------

export function reminderText(shop: ShopContext, lastCustomerText: string): string {
  const bn = "আপনার অর্ডারটি এখনো সম্পূর্ণ হয়নি। চাইলে বাকি তথ্য পাঠিয়ে অর্ডারটি শেষ করতে পারেন।";
  const en = "Your order is not finished yet. You can send the remaining details whenever you like to complete it.";
  if (shop.replyLanguage === "bn") return bn;
  if (shop.replyLanguage === "en") return en;
  return bengaliShare(lastCustomerText).share > 0.3 ? bn : `${bn}\n${en}`;
}

export interface ReminderSummary {
  sent: number;
  skipped: number;
}

/**
 * Sends the one reminder a conversation may get. Rules: the owner turned reminders on and chose the
 * delay (the database query handles that), never between 22:00 and 08:00 Dhaka time, only inside the
 * 24 hour window, and only when the AI spoke last. At night a due reminder simply waits for the
 * morning, as long as the window is still open.
 */
export async function sendDueReminders(deps: WorkerDeps, limit = 50): Promise<ReminderSummary> {
  const summary: ReminderSummary = { sent: 0, skipped: 0 };
  const now = deps.now();
  if (isNight(now, deps.config.nightStartHour, deps.config.nightEndHour)) return summary;

  const ai = deps.turn.db;
  const day = dhakaDay(now);
  const due = await deps.channels.dueReminders(now, limit);

  for (const item of due) {
    const channel = await deps.channels.getChannel(item.channelId);
    if (!channel || channelBlockReason(channel, now)) {
      summary.skipped++;
      continue;
    }
    if (channel.type === "whatsapp" && (await whatsappBlockReason(deps, channel, item.conversationId))) {
      summary.skipped++;
      continue;
    }
    const shop = await ai.getShop(item.shopId);
    if (!shop || shop.aiState === "off" || shop.aiState === "paused") {
      summary.skipped++;
      continue;
    }
    const remaining = await ai.getRemainingReplies(shop.id, day);
    if (remaining === null || remaining <= 0) {
      summary.skipped++;
      continue;
    }
    if (shop.aiState === "limit_reached") await ai.setAiState(shop.id, "active");

    const conversation = await ai.getConversation(item.conversationId);
    if (!conversation || conversation.blocked || !conversation.customerRef || !conversation.lastCustomerMsgAt) {
      summary.skipped++;
      continue;
    }
    const windowMs = 24 * 3600_000 - deps.config.reminderWindowMarginMinutes * 60_000;
    if (now.getTime() - new Date(conversation.lastCustomerMsgAt).getTime() > windowMs) {
      summary.skipped++;
      continue;
    }
    const history = await ai.loadMessages(conversation.id, 6);
    const last = history[history.length - 1];
    if (!last || last.role !== "assistant") {
      summary.skipped++;
      continue;
    }
    const lastCustomer = [...history].reverse().find((m) => m.role === "customer")?.text ?? "";

    if (!(await ai.claimConversation(conversation.id, 60))) {
      summary.skipped++;
      continue;
    }
    try {
      const consumed = await ai.consumeReply({
        shopId: shop.id,
        day,
        playground: false,
        inputTokens: 0,
        outputTokens: 0,
        playgroundCap: 0,
      });
      if (consumed.source === "denied") {
        summary.skipped++;
        continue;
      }
      if (consumed.limitReachedNow && deps.turn.onLimitReached) await deps.turn.onLimitReached(shop).catch(() => {});

      const text = reminderText(shop, lastCustomer);
      const outcome = await sendThroughChannel(deps, channel, conversation.customerRef, text, conversation.id);
      // One try only: a reminder is never repeated, whether or not Meta accepted it.
      await deps.channels.markReminderSent(conversation.id, now.toISOString());
      if (outcome.ok) {
        await ai.addMessage({
          conversationId: conversation.id,
          shopId: shop.id,
          role: "assistant",
          text,
          meta: { via: "reminder" },
        });
        summary.sent++;
      } else {
        summary.skipped++;
      }
    } finally {
      await ai.releaseConversation(conversation.id).catch(() => {});
    }
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Sweep: the safety net that cron runs every minute
// ---------------------------------------------------------------------------

export interface SweepSummary {
  conversations: number;
  reminders: ReminderSummary;
  cleaned: { states: number; events: number };
}

export async function runSweep(deps: WorkerDeps): Promise<SweepSummary> {
  const stuck = await deps.channels.stuckConversations(10);
  await Promise.allSettled(stuck.map((id) => processConversation(deps, id, { debounce: false })));
  const reminders = await sendDueReminders(deps);
  const cleaned = await deps.channels.cleanup(deps.now(), deps.config.keepDoneEventsHours);
  return { conversations: stuck.length, reminders, cleaned };
}
