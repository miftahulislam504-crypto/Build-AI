// The WhatsApp webhook's first step: decide for every incoming event whether it may be read at all, and
// if so store it for the worker. Pause, schedule, a switched-off AI, an empty daily limit, a blocked
// customer and the WhatsApp mode rules (ads only / free limit) all stop here, before any message text is
// saved. Also: echoes from the WhatsApp Business app (the owner writing by hand) silence the AI, and
// delivery statuses feed the free-limit guard. Pure logic around interfaces.
import type { AiDb } from "../ai/types.ts";
import type { ChannelConfig } from "../channels/config.ts";
import { channelBlockReason } from "../channels/controls.ts";
import { type IngestResult, shopGateReason } from "../channels/ingest.ts";
import type { ChannelDb, ChannelRecord } from "../channels/types.ts";
import type { WhatsAppConfig } from "./config.ts";
import { decideReply, enforceFreeLimit, type GuardDeps, isFreeWindowOpen, newFreeWindow, utcMonth } from "./gate.ts";
import type { WaCustomerEvent, WaEvent, WhatsAppDb } from "./types.ts";

export interface WaIngestDeps {
  ai: AiDb;
  channels: ChannelDb;
  wa: WhatsAppDb;
  config: ChannelConfig;
  waConfig: WhatsAppConfig;
  now: () => Date;
  /** Called for the free-limit notices (warning and switch-off). */
  guard: Pick<GuardDeps, "notify">;
}

const NOT_CONTENT = new Set(["like", "sticker"]);

export async function ingestWhatsApp(deps: WaIngestDeps, events: WaEvent[]): Promise<IngestResult & { nameUpdates: string[] }> {
  const result: IngestResult & { nameUpdates: string[] } = { conversationIds: [], stored: 0, silenced: 0, skipped: {}, nameUpdates: [] };
  const skip = (reason: string) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
  };

  const now = deps.now();
  const channelCache = new Map<string, ChannelRecord | null>();
  const gateCache = new Map<string, string | null>();
  const guardDeps: GuardDeps = { db: deps.wa, config: deps.waConfig, now: deps.now, notify: deps.guard.notify };

  async function channelFor(phoneNumberId: string): Promise<ChannelRecord | null> {
    if (!channelCache.has(phoneNumberId)) channelCache.set(phoneNumberId, await deps.wa.findChannelByPhone(phoneNumberId));
    return channelCache.get(phoneNumberId) ?? null;
  }

  async function shopGate(shopId: string): Promise<string | null> {
    if (!gateCache.has(shopId)) gateCache.set(shopId, await shopGateReason(deps.ai, shopId, now));
    return gateCache.get(shopId) ?? null;
  }

  const touched = new Set<string>();

  for (const event of events) {
    if (event.kind === "name_update") {
      if (!result.nameUpdates.includes(event.wabaId)) result.nameUpdates.push(event.wabaId);
      continue;
    }

    const channel = await channelFor(event.phoneNumberId);
    if (!channel) {
      skip("no_channel");
      continue;
    }

    // Delivery statuses: only the billing information is used. One billed service message means the
    // free allowance is used up, so direct chats stop at once.
    if (event.kind === "status") {
      const p = event.pricing;
      if (p && p.billable === true && p.category === "service") {
        const usage = await deps.wa.addUsage(channel.id, utcMonth(now), { billed: 1 });
        const mode = await enforceFreeLimit(guardDeps, channel, usage);
        channelCache.set(event.phoneNumberId, { ...channel, waMode: mode });
        skip("billed_service_message");
      } else {
        skip("status");
      }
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

    if (event.kind === "echo") {
      // A message the owner sent from the WhatsApp Business app. Messages sent through the API (ours) are
      // not echoed, so every echo is the owner writing by hand: the AI stays quiet in that chat.
      const conversation = await deps.channels.findOrCreateConversation({
        channelId: channel.id,
        shopId: channel.shopId,
        customerRef: event.waId,
        channelType: "whatsapp",
      });
      const inserted = await deps.channels.insertEvent({
        channelId: channel.id,
        shopId: channel.shopId,
        conversationId: conversation.id,
        externalId: event.externalId,
        kind: "echo",
        text: null,
        attachmentTypes: [],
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
          meta: { via: "whatsapp_business_app" },
        });
      }
      result.silenced++;
      continue;
    }

    await ingestCustomer(event, channel);
  }

  async function ingestCustomer(event: WaCustomerEvent, channel: ChannelRecord) {
    // Likes and stickers carry no request, so they are not answered.
    const attachments = event.attachments.filter((a) => !NOT_CONTENT.has(a.type));
    if (event.text === null && attachments.length === 0) {
      skip("no_content");
      return;
    }

    const conversation = await deps.channels.findOrCreateConversation({
      channelId: channel.id,
      shopId: channel.shopId,
      customerRef: event.waId,
      channelType: "whatsapp",
    });
    if (conversation.blocked) {
      skip("blocked");
      return;
    }

    // The free window: a message from an ad starts one (unless one is already open).
    let state = await deps.wa.getConversationState(conversation.id);
    let startWindow: { startedAt: string; expiresAt: string } | null = null;
    if (event.referral && !isFreeWindowOpen(state, deps.waConfig, now)) {
      startWindow = newFreeWindow(event.timestamp ?? now.getTime(), deps.waConfig);
      state = { adRef: event.referral, fepStartedAt: startWindow.startedAt, fepExpiresAt: startWindow.expiresAt, fepRepliedAt: null };
    }

    // The mode rules decide before anything is saved.
    const usage = await deps.wa.getUsage(channel.id, utcMonth(now));
    const decision = decideReply({ channel, state, usage, config: deps.waConfig, now });
    if (!decision.allow) {
      if (decision.reason === "free_limit") await enforceFreeLimit({ db: deps.wa, config: deps.waConfig, now: deps.now, notify: deps.guard.notify }, channel, usage);
      skip(decision.reason);
      return;
    }

    const inserted = await deps.channels.insertEvent({
      channelId: channel.id,
      shopId: channel.shopId,
      conversationId: conversation.id,
      externalId: event.externalId,
      kind: attachments.length > 0 && event.text === null ? "attachment" : "text",
      text: event.text,
      attachmentTypes: attachments.map((a) => a.type),
      attachments,
      eventTime: event.timestamp ? new Date(event.timestamp).toISOString() : null,
      status: "pending",
    });
    if (inserted === "duplicate") {
      skip("duplicate");
      return;
    }
    if (startWindow && event.referral) {
      await deps.wa.startFreeWindow(conversation.id, { adRef: event.referral, ...startWindow });
    }
    if (event.profileName && !conversation.customerName) {
      await deps.ai.updateConversation(conversation.id, { customerName: event.profileName }).catch(() => {});
    }
    result.stored++;
    touched.add(conversation.id);
  }

  result.conversationIds = [...touched];
  return result;
}
