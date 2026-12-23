// In-memory ChannelDb and a fake Messenger API for tests. The channel database shares its
// conversations with the AI test database, so the worker, the pipeline and the ingest step all see
// the same data, like they do with the real database.
import type { MemoryDb } from "../../ai/testing/memory_db.ts";
import type { ConversationRecord } from "../../ai/types.ts";
import type { ChannelSettingsPatch } from "../controls.ts";
import {
  type ChannelConversationRef,
  type ChannelDb,
  type ChannelEventRecord,
  type ChannelRecord,
  type DeadLetterEvent,
  type DueReminder,
  type EventStatus,
  type MessengerApi,
  type NewChannelEvent,
  type OAuthStateRecord,
  PageAlreadyConnectedError,
  type SendOutcome,
} from "../types.ts";

export const PAGE_ID = "100000000000001";
export const OUR_APP_ID = "5550001";
export const CHANNEL_ID = "20000000-0000-4000-8000-000000000001";
export const CUSTOMER_PSID = "7000000000000001";

export function makeChannel(shopId: string, over: Partial<ChannelRecord> = {}): ChannelRecord {
  return {
    id: CHANNEL_ID,
    shopId,
    type: "messenger",
    externalId: PAGE_ID,
    name: "Rongdhonu Page",
    status: "connected",
    paused: false,
    pauseUntil: null,
    schedule: null,
    silenceMinutes: 30,
    reminderDelayMinutes: null,
    fbUserId: "fbuser1",
    ...over,
  };
}

interface StoredEvent extends ChannelEventRecord {
  status: EventStatus;
  error: string | null;
  claimedAt: number | null;
  processedAt: number | null;
  nextAttemptAt: number | null;
}

export class MemoryChannelDb implements ChannelDb {
  channels = new Map<string, ChannelRecord>();
  secrets = new Map<string, string>();
  events: StoredEvent[] = [];
  channelErrors: Array<{ channelId: string; error: string | null; needsReconnect: boolean }> = [];
  reminderSent = new Map<string, string>();
  private seq = 0;

  readonly ai: MemoryDb;
  clock: () => Date;

  constructor(ai: MemoryDb, channel?: ChannelRecord, clock: () => Date = () => new Date()) {
    this.ai = ai;
    this.clock = clock;
    if (channel) this.channels.set(channel.id, channel);
  }

  private id(): string {
    this.seq++;
    return `30000000-0000-4000-8000-${String(this.seq).padStart(12, "0")}`;
  }

  async findChannelByPage(pageId: string): Promise<ChannelRecord | null> {
    for (const c of this.channels.values()) {
      if (c.externalId === pageId && c.status !== "disconnected") return { ...c };
    }
    return null;
  }

  async getChannel(channelId: string): Promise<ChannelRecord | null> {
    const c = this.channels.get(channelId);
    return c ? { ...c } : null;
  }

  async getChannelSecret(channelId: string): Promise<string | null> {
    return this.secrets.get(channelId) ?? null;
  }

  async setChannelError(channelId: string, error: string | null, needsReconnect: boolean): Promise<void> {
    this.channelErrors.push({ channelId, error, needsReconnect });
    const c = this.channels.get(channelId);
    if (c && needsReconnect && c.status === "connected") c.status = "needs_reconnect";
  }

  async findOrCreateConversation(args: {
    channelId: string;
    shopId: string;
    customerRef: string;
    channelType?: "messenger" | "whatsapp";
  }): Promise<ChannelConversationRef> {
    let found: ConversationRecord | undefined;
    for (const c of this.ai.conversations.values()) {
      if (c.channelId === args.channelId && c.customerRef === args.customerRef) found = c;
    }
    if (!found) {
      const created = await this.ai.createConversation({
        shopId: args.shopId,
        channel: args.channelType ?? "messenger",
        customerRef: args.customerRef,
      });
      found = this.ai.conversations.get(created.id)!;
      found.channelId = args.channelId;
    }
    return { id: found.id, blocked: found.blocked, silentUntil: found.silentUntil, customerName: found.customerName };
  }

  async setSilentUntil(conversationId: string, untilIso: string): Promise<void> {
    const c = this.ai.conversations.get(conversationId);
    if (c) c.silentUntil = untilIso;
  }

  async setBlocked(shopId: string, conversationId: string, blocked: boolean): Promise<boolean> {
    const c = this.ai.conversations.get(conversationId);
    if (!c || c.shopId !== shopId || c.channel === "playground") return false;
    c.blocked = blocked;
    return true;
  }

  async markReminderSent(conversationId: string, atIso: string): Promise<void> {
    this.reminderSent.set(conversationId, atIso);
  }

  async insertEvent(event: NewChannelEvent): Promise<"inserted" | "duplicate"> {
    if (this.events.some((e) => e.channelId === event.channelId && e.externalId === event.externalId)) return "duplicate";
    this.events.push({
      id: this.id(),
      channelId: event.channelId,
      shopId: event.shopId,
      conversationId: event.conversationId,
      externalId: event.externalId,
      kind: event.kind,
      text: event.text,
      attachmentTypes: event.attachmentTypes,
      attachments: event.attachments ?? [],
      eventTime: event.eventTime,
      createdAt: this.clock().toISOString(),
      attempts: 0,
      status: event.status,
      error: null,
      claimedAt: null,
      processedAt: event.status === "done" ? this.clock().getTime() : null,
      nextAttemptAt: null,
    });
    return "inserted";
  }

  async claimEvents(conversationId: string, staleSeconds: number): Promise<ChannelEventRecord[]> {
    const now = this.clock().getTime();
    const taken = this.events.filter(
      (e) =>
        e.conversationId === conversationId &&
        (e.status === "pending" || (e.status === "processing" && e.claimedAt !== null && e.claimedAt < now - staleSeconds * 1000)),
    );
    for (const e of taken) {
      e.status = "processing";
      e.claimedAt = now;
      e.nextAttemptAt = null;
      e.attempts++;
    }
    return taken
      .map((e) => ({ ...e }))
      .sort((a, b) => (a.eventTime ?? a.createdAt).localeCompare(b.eventTime ?? b.createdAt));
  }

  async finishEvents(ids: string[], status: "done" | "skipped" | "failed", error?: string): Promise<void> {
    for (const e of this.events) {
      if (ids.includes(e.id)) {
        e.status = status;
        e.text = null;
        e.attachments = [];
        e.error = error ?? null;
        e.processedAt = this.clock().getTime();
      }
    }
  }

  async releaseEvents(events: ChannelEventRecord[], countAttempt: boolean, retryAt?: string | null): Promise<void> {
    for (const released of events) {
      const e = this.events.find((x) => x.id === released.id);
      if (!e) continue;
      e.status = "pending";
      e.claimedAt = null;
      e.nextAttemptAt = retryAt ? new Date(retryAt).getTime() : null;
      e.attempts = countAttempt ? released.attempts : Math.max(released.attempts - 1, 0);
    }
  }

  async stuckConversations(limit: number, maxAttempts = 6): Promise<string[]> {
    const now = this.clock().getTime();
    const ids = new Set<string>();
    for (const e of this.events) {
      const open = e.status === "pending" || (e.status === "processing" && e.claimedAt !== null && e.claimedAt < now - 120_000);
      if (open && e.attempts < Math.max(maxAttempts, 1) && (e.nextAttemptAt === null || e.nextAttemptAt <= now)) ids.add(e.conversationId);
    }
    return [...ids].slice(0, limit);
  }

  async deadLetterEvents(args: { maxAttempts: number; expireMinutes: number }): Promise<DeadLetterEvent[]> {
    const now = this.clock().getTime();
    const out: DeadLetterEvent[] = [];
    for (const e of this.events) {
      if (e.kind === "echo") continue;
      const open = e.status === "pending" || (e.status === "processing" && e.claimedAt !== null && e.claimedAt < now - 120_000);
      if (!open) continue;
      const exhausted = e.attempts >= Math.max(args.maxAttempts, 1);
      const expired = new Date(e.createdAt).getTime() < now - Math.max(args.expireMinutes, 5) * 60_000;
      if (!exhausted && !expired) continue;
      out.push({
        id: e.id,
        shopId: e.shopId,
        channelId: e.channelId,
        conversationId: e.conversationId,
        attempts: e.attempts,
        text: e.text,
        reason: exhausted ? `gave_up: ${e.attempts} tries without an answer` : `gave_up: waited more than ${Math.max(args.expireMinutes, 5)} minutes`,
      });
      e.status = "failed";
      e.text = null;
      e.attachments = [];
      e.error = out[out.length - 1].reason;
      e.nextAttemptAt = null;
      e.processedAt = now;
    }
    return out;
  }

  async dueReminders(now: Date, limit: number): Promise<DueReminder[]> {
    const out: DueReminder[] = [];
    for (const c of this.ai.conversations.values()) {
      if (!c.channelId) continue;
      const channel = this.channels.get(c.channelId);
      if (!channel || c.channel !== channel.type || channel.status !== "connected" || channel.reminderDelayMinutes === null) continue;
      if (c.state !== "open" || c.blocked || this.reminderSent.has(c.id) || !c.lastCustomerMsgAt) continue;
      const last = new Date(c.lastCustomerMsgAt).getTime();
      if (last + channel.reminderDelayMinutes * 60_000 > now.getTime()) continue;
      if (last + (23 * 60 + 30) * 60_000 <= now.getTime()) continue;
      if (!c.orderDraft.lines || c.orderDraft.lines.length === 0) continue;
      if (c.silentUntil && new Date(c.silentUntil).getTime() > now.getTime()) continue;
      if (this.ai.questions.some((q) => q.conversationId === c.id && q.status === "open")) continue;
      out.push({ conversationId: c.id, channelId: c.channelId, shopId: c.shopId });
    }
    return out.slice(0, limit);
  }

  async cleanup(now: Date, keepDoneHours: number, keepFailedHours: number): Promise<{ states: number; events: number }> {
    const cutoff = now.getTime() - keepDoneHours * 3600_000;
    const failedCutoff = now.getTime() - keepFailedHours * 3600_000;
    const before = this.events.length;
    this.events = this.events.filter((e) => e.processedAt === null || e.processedAt >= (e.status === "failed" ? failedCutoff : cutoff));
    const statesBefore = this.oauthStates.size;
    for (const [id, st] of this.oauthStates) if (new Date(st.expiresAt).getTime() < now.getTime()) this.oauthStates.delete(id);
    return { states: statesBefore - this.oauthStates.size, events: before - this.events.length };
  }

  // ---- Facebook login, connect and disconnect ----

  oauthStates = new Map<string, OAuthStateRecord>();
  deletionRequests = new Map<string, { kind: "deletion" | "deauthorize"; channelsRemoved: number; createdAt: string }>();
  /** Plan limit for channels. */
  channelLimit = 1;
  /** Page ids that another shop already has (a clash the real database would report). */
  takenPages = new Set<string>();

  async createOAuthState(args: { shopId: string; nonce: string; expiresAt: string; kind?: "facebook" | "whatsapp" }): Promise<OAuthStateRecord> {
    const record: OAuthStateRecord = {
      id: this.id(),
      nonce: args.nonce,
      shopId: args.shopId,
      status: "waiting",
      error: null,
      fbUserId: null,
      pagesCiphertext: null,
      expiresAt: args.expiresAt,
      kind: args.kind ?? "facebook",
      resultChannelId: null,
    };
    this.oauthStates.set(record.id, record);
    return { ...record };
  }

  async getOAuthStateByNonce(nonce: string): Promise<OAuthStateRecord | null> {
    for (const s of this.oauthStates.values()) if (s.nonce === nonce) return { ...s };
    return null;
  }

  async getOAuthState(id: string, shopId: string): Promise<OAuthStateRecord | null> {
    const s = this.oauthStates.get(id);
    return s && s.shopId === shopId ? { ...s } : null;
  }

  async updateOAuthState(
    id: string,
    patch: {
      status?: "waiting" | "ready" | "error";
      error?: string | null;
      fbUserId?: string | null;
      pagesCiphertext?: string | null;
      resultChannelId?: string | null;
    },
  ): Promise<void> {
    const s = this.oauthStates.get(id);
    if (!s) return;
    if (patch.status !== undefined) s.status = patch.status;
    if (patch.error !== undefined) s.error = patch.error;
    if (patch.fbUserId !== undefined) s.fbUserId = patch.fbUserId;
    if (patch.pagesCiphertext !== undefined) s.pagesCiphertext = patch.pagesCiphertext;
    if (patch.resultChannelId !== undefined) s.resultChannelId = patch.resultChannelId;
  }

  async deleteOAuthState(id: string): Promise<void> {
    this.oauthStates.delete(id);
  }

  async countActiveChannels(shopId: string): Promise<number> {
    return [...this.channels.values()].filter((c) => c.shopId === shopId && c.status !== "disconnected").length;
  }

  async getChannelLimit(): Promise<number> {
    return this.channelLimit;
  }

  async findReusableChannel(shopId: string, pageId: string): Promise<ChannelRecord | null> {
    for (const c of this.channels.values()) {
      if (c.shopId === shopId && c.externalId === pageId && c.status === "disconnected") return { ...c };
    }
    return null;
  }

  async saveConnectedChannel(args: {
    reuseId: string | null;
    shopId: string;
    pageId: string;
    name: string;
    fbUserId: string;
    ciphertext: string;
  }): Promise<ChannelRecord> {
    const clash = this.takenPages.has(args.pageId) ||
      [...this.channels.values()].some((c) => c.externalId === args.pageId && c.status !== "disconnected" && c.id !== args.reuseId);
    if (clash) throw new PageAlreadyConnectedError();
    let channel = args.reuseId ? this.channels.get(args.reuseId) : undefined;
    if (channel) {
      Object.assign(channel, { name: args.name, status: "connected", paused: false, pauseUntil: null, fbUserId: args.fbUserId });
    } else {
      channel = makeChannel(args.shopId, { id: this.id(), externalId: args.pageId, name: args.name, fbUserId: args.fbUserId });
      this.channels.set(channel.id, channel);
    }
    this.secrets.set(channel.id, args.ciphertext);
    return { ...channel };
  }

  async updateChannelSettings(channelId: string, shopId: string, patch: ChannelSettingsPatch): Promise<ChannelRecord | null> {
    const c = this.channels.get(channelId);
    if (!c || c.shopId !== shopId || c.status === "disconnected") return null;
    if (patch.paused !== undefined) c.paused = patch.paused;
    if (patch.pause_until !== undefined) c.pauseUntil = patch.pause_until;
    if (patch.schedule !== undefined) c.schedule = patch.schedule;
    if (patch.silence_minutes !== undefined) c.silenceMinutes = patch.silence_minutes;
    if (patch.reminder_delay_minutes !== undefined) c.reminderDelayMinutes = patch.reminder_delay_minutes;
    return { ...c };
  }

  async disconnectChannel(channelId: string): Promise<void> {
    const c = this.channels.get(channelId);
    if (!c) return;
    this.secrets.delete(channelId);
    Object.assign(c, { status: "disconnected", paused: false, pauseUntil: null, fbUserId: null });
    for (const e of this.events) {
      if (e.channelId === channelId && (e.status === "pending" || e.status === "processing")) {
        e.status = "skipped";
        e.text = null;
        e.error = "disconnected";
      }
    }
  }

  async listChannelsByFbUser(fbUserId: string): Promise<ChannelRecord[]> {
    return [...this.channels.values()].filter((c) => c.fbUserId === fbUserId && c.status !== "disconnected").map((c) => ({ ...c }));
  }

  async recordDeletionRequest(args: { code: string; kind: "deletion" | "deauthorize"; channelsRemoved: number }): Promise<void> {
    this.deletionRequests.set(args.code, { kind: args.kind, channelsRemoved: args.channelsRemoved, createdAt: this.clock().toISOString() });
  }

  async getDeletionRequest(code: string) {
    return this.deletionRequests.get(code) ?? null;
  }
}

export interface SentMessage {
  pageId: string;
  token: string;
  psid: string;
  text: string;
}

export class FakeMessenger implements MessengerApi {
  sent: SentMessage[] = [];
  /** Set to make the next sends fail. */
  failWith: Extract<SendOutcome, { ok: false }> | null = null;
  name: string | null = "Test Customer";

  async sendText(args: SentMessage): Promise<SendOutcome> {
    if (this.failWith) return this.failWith;
    this.sent.push({ ...args });
    return { ok: true, messageId: `m_${this.sent.length}` };
  }

  async fetchName(): Promise<string | null> {
    return this.name;
  }
}
