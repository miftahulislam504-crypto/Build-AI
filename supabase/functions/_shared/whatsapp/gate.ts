// The WhatsApp rules about when the AI may answer, kept as plain functions.
//
// Why they exist: Meta does not charge for replies inside the "free entry point" window that opens when a
// customer starts a chat from a Click-to-WhatsApp ad or a Page button (and the business answers within
// 24 hours). Every other reply inside the 24 hour service window counts against a free monthly allowance
// per number and is billed after that. So:
//   ads_only        the AI answers only chats whose free window is open (the safe default)
//   ads_and_direct  the AI also answers direct chats, but only while the monthly allowance (minus a buffer) lasts
import type { ChannelRecord } from "../channels/types.ts";
import type { WhatsAppConfig } from "./config.ts";
import type { AdRef, WaConversationState, WaUsage, WhatsAppDb } from "./types.ts";

const HOUR_MS = 3600_000;

/** Meta counts the allowance per calendar month. We use the UTC month and keep a buffer for the difference. */
export function utcMonth(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export const EMPTY_STATE: WaConversationState = { adRef: null, fepStartedAt: null, fepExpiresAt: null, fepRepliedAt: null };

/**
 * Is Meta's free window open for this chat? It needs a start, an end in the future, and an answer from
 * us within the first-reply deadline (before the answer, the window only counts while that deadline lasts).
 */
export function isFreeWindowOpen(state: WaConversationState, config: WhatsAppConfig, now: Date): boolean {
  if (!state.fepStartedAt || !state.fepExpiresAt) return false;
  const nowMs = now.getTime();
  if (new Date(state.fepExpiresAt).getTime() <= nowMs) return false;
  if (state.fepRepliedAt) return true;
  return nowMs < new Date(state.fepStartedAt).getTime() + config.firstReplyHours * HOUR_MS;
}

/** The window an ad message starts: from the message time, for the configured length. */
export function newFreeWindow(startedAtMs: number, config: WhatsAppConfig): { startedAt: string; expiresAt: string } {
  return {
    startedAt: new Date(startedAtMs).toISOString(),
    expiresAt: new Date(startedAtMs + config.fepWindowHours * HOUR_MS).toISOString(),
  };
}

/** Messages that may still go out in direct chats before the usable allowance is reached. */
export function usableAllowance(config: WhatsAppConfig): number {
  return Math.max(config.freeServiceMessages - config.freeBuffer, 0);
}

export function directRemaining(usage: WaUsage, config: WhatsAppConfig): number {
  return Math.max(usableAllowance(config) - usage.serviceSent, 0);
}

/** Direct chats are allowed while the buffer holds and Meta has not reported a billed service message. */
export function directAllowed(usage: WaUsage, config: WhatsAppConfig): boolean {
  return usage.billedSeen === 0 && usage.serviceSent < usableAllowance(config);
}

export function nearLimit(usage: WaUsage, config: WhatsAppConfig): boolean {
  return usage.serviceSent >= Math.floor(usableAllowance(config) * config.nearRatio);
}

export type ReplyDecision =
  | { allow: true; free: boolean }
  | { allow: false; reason: "not_ad_chat" | "free_limit" };

/** Whether the AI may answer a chat now, and whether the answer is free of charge. */
export function decideReply(args: {
  channel: Pick<ChannelRecord, "waMode">;
  state: WaConversationState;
  usage: WaUsage;
  config: WhatsAppConfig;
  now: Date;
}): ReplyDecision {
  if (isFreeWindowOpen(args.state, args.config, args.now)) return { allow: true, free: true };
  if ((args.channel.waMode ?? "ads_only") !== "ads_and_direct") return { allow: false, reason: "not_ad_chat" };
  if (!directAllowed(args.usage, args.config)) return { allow: false, reason: "free_limit" };
  return { allow: true, free: false };
}

export function adRefJson(ad: AdRef): Record<string, string | null> {
  return { source_type: ad.sourceType, source_id: ad.sourceId, source_url: ad.sourceUrl, headline: ad.headline, ctwa_clid: ad.clickId };
}

// ---------------------------------------------------------------------------
// The guard that switches direct chats off by itself
// ---------------------------------------------------------------------------

export type FreeLimitNotice = "near" | "stopped";

export interface GuardDeps {
  db: WhatsAppDb;
  config: WhatsAppConfig;
  now: () => Date;
  /** Tells the owner (the app list and an email). Called once per month and kind. */
  notify?: (channel: ChannelRecord, kind: FreeLimitNotice, usage: WaUsage) => Promise<void>;
}

/**
 * Looks at this month's usage of a number in direct mode. When the usable allowance is reached (or Meta
 * reported a billed message) the channel goes back to ads_only and the owner is told once. Near the
 * limit the owner is warned once. Returns the mode the channel has afterwards.
 */
export async function enforceFreeLimit(deps: GuardDeps, channel: ChannelRecord, usage?: WaUsage): Promise<"ads_only" | "ads_and_direct"> {
  const mode = channel.waMode ?? "ads_only";
  if (mode !== "ads_and_direct") return mode;
  const month = utcMonth(deps.now());
  const current = usage ?? (await deps.db.getUsage(channel.id, month));

  if (!directAllowed(current, deps.config)) {
    await deps.db.setMode(channel.id, "ads_only");
    if (deps.notify && (await deps.db.markNotice(channel.id, month, "stopped"))) {
      await deps.notify({ ...channel, waMode: "ads_only" }, "stopped", current).catch(() => {});
    }
    return "ads_only";
  }
  if (nearLimit(current, deps.config) && deps.notify && (await deps.db.markNotice(channel.id, month, "near"))) {
    await deps.notify(channel, "near", current).catch(() => {});
  }
  return mode;
}

/** Bookkeeping after a message was sent on a WhatsApp channel. Free-window messages are not counted. */
export async function recordWhatsAppSend(deps: GuardDeps, channel: ChannelRecord, conversationId: string): Promise<void> {
  const now = deps.now();
  const state = await deps.db.getConversationState(conversationId);
  if (isFreeWindowOpen(state, deps.config, now)) {
    if (!state.fepRepliedAt) await deps.db.markFreeWindowReplied(conversationId, now.toISOString());
    return;
  }
  const usage = await deps.db.addUsage(channel.id, utcMonth(now), { sent: 1 });
  await enforceFreeLimit(deps, channel, usage);
}
