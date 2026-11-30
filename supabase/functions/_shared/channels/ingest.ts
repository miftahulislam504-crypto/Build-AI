// The webhook's first step: decide for every incoming event whether it may be read at all, and if so
// store it for the worker. Pause, schedule, a switched-off AI, an empty daily limit and a blocked
// customer all stop here, before any message text is saved. Pure logic around two interfaces.
import { dhakaDay } from "../ai/config.ts";
import type { AiDb } from "../ai/types.ts";
import type { ChannelConfig } from "./config.ts";
import { channelBlockReason } from "./controls.ts";
import type { ChannelDb, ChannelRecord } from "./types.ts";
import type { MessengerEvent } from "./webhook.ts";

export interface IngestDeps {
  ai: AiDb;
  channels: ChannelDb;
  config: ChannelConfig;
  /** Our own Facebook app id. Echoes from this app are our own replies. */
  ourAppId: string;
  now: () => Date;
}

export interface IngestResult {
  /** Conversations that now have events waiting. */
  conversationIds: string[];
  stored: number;
  silenced: number;
  /** Why events were dropped, counted per reason (for logs). */
  skipped: Record<string, number>;
}

const NOT_CONTENT = new Set(["like", "sticker"]);

/**
 * Mirrors the checks in the AI pipeline, so a message that would be ignored there is never stored.
 * Null means the shop's AI may answer. Shared with the WhatsApp ingest step.
 */
export async function shopGateReason(ai: AiDb, shopId: string, now: Date): Promise<string | null> {
  const shop = await ai.getShop(shopId);
  if (!shop) return "no_shop";
  if (shop.aiState === "off" || shop.aiState === "paused") return "ai_not_active";
  const remaining = await ai.getRemainingReplies(shopId, dhakaDay(now));
  if (remaining === null) return "no_plan";
  if (remaining <= 0) return "daily_limit";
  return null;
}

export async function ingestEvents(deps: IngestDeps, events: MessengerEvent[]): Promise<IngestResult> {
  const result: IngestResult = { conversationIds: [], stored: 0, silenced: 0, skipped: {} };
  const skip = (reason: string) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
  };

  const channelCache = new Map<string, ChannelRecord | null>();
  const gateCache = new Map<string, string | null>();
  const now = deps.now();

  async function channelFor(pageId: string): Promise<ChannelRecord | null> {
    if (!channelCache.has(pageId)) channelCache.set(pageId, await deps.channels.findChannelByPage(pageId));
    return channelCache.get(pageId) ?? null;
  }

  async function shopGate(shopId: string): Promise<string | null> {
    if (gateCache.has(shopId)) return gateCache.get(shopId) ?? null;
    const reason = await shopGateReason(deps.ai, shopId, now);
    gateCache.set(shopId, reason);
    return reason;
  }

  const touched = new Set<string>();

  for (const event of events) {
    const channel = await channelFor(event.pageId);
    if (!channel) {
      skip("no_channel");
      continue;
    }
    const blocked = channelBlockReason(channel, now);
    if (blocked) {
      skip(blocked);
      continue;
    }
    const gate = await shopGate(channel.shopId);
    if (gate) {
      skip(gate);
      continue;
    }

    if (event.direction === "echo") {
      // A message the Page sent. Ours carry our app id; anything else is the owner (or another tool)
      // writing by hand. Without an app id we cannot tell, so we do nothing rather than silence ourselves.
      if (!event.appId) {
        skip("echo_without_app_id");
        continue;
      }
      if (event.appId === deps.ourAppId) {
        skip("own_echo");
        continue;
      }
      const conversation = await deps.channels.findOrCreateConversation({
        channelId: channel.id,
        shopId: channel.shopId,
        customerRef: event.psid,
      });
      const inserted = await deps.channels.insertEvent({
        channelId: channel.id,
        shopId: channel.shopId,
        conversationId: conversation.id,
        externalId: event.externalId,
        kind: "echo",
        text: null,
        attachmentTypes: event.attachmentTypes,
        eventTime: event.timestamp ? new Date(event.timestamp).toISOString() : null,
        status: "done",
      });
      if (inserted === "duplicate") {
        skip("duplicate");
        continue;
      }
      await deps.channels.setSilentUntil(conversation.id, new Date(now.getTime() + channel.silenceMinutes * 60_000).toISOString());
      if (event.text) {
        await deps.ai.addMessage({
          conversationId: conversation.id,
          shopId: channel.shopId,
          role: "owner",
          text: event.text,
          meta: { via: "page_inbox", app_id: event.appId },
        });
      }
      result.silenced++;
      continue;
    }

    // A customer wrote. Likes and stickers carry no request, so they are not answered. Events that
    // only know the types (no download links) are kept working: the links are then missing.
    const attachments = (event.attachments ?? event.attachmentTypes.map((type) => ({ type, url: null }))).filter(
      (a) => !NOT_CONTENT.has(a.type),
    );
    const content = attachments.map((a) => a.type);
    if (event.text === null && content.length === 0) {
      skip("no_content");
      continue;
    }

    const conversation = await deps.channels.findOrCreateConversation({
      channelId: channel.id,
      shopId: channel.shopId,
      customerRef: event.psid,
    });
    if (conversation.blocked) {
      skip("blocked");
      continue;
    }
    const inserted = await deps.channels.insertEvent({
      channelId: channel.id,
      shopId: channel.shopId,
      conversationId: conversation.id,
      externalId: event.externalId,
      kind: event.kind,
      text: event.text === null ? null : event.text.slice(0, 4000),
      attachmentTypes: content,
      attachments,
      eventTime: event.timestamp ? new Date(event.timestamp).toISOString() : null,
      status: "pending",
    });
    if (inserted === "duplicate") {
      skip("duplicate");
      continue;
    }
    result.stored++;
    touched.add(conversation.id);
  }

  result.conversationIds = [...touched];
  return result;
}
