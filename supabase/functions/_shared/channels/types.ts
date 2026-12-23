// Types for the channel layer (Messenger now, WhatsApp in Phase 6).
import type { ChannelSettingsPatch, ScheduleWindow } from "./controls.ts";

/** The part of fetch the channel code needs. The real fetch fits; tests pass a fake. */
export type HttpFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export type ChannelStatus = "connected" | "needs_reconnect" | "disconnected";

export interface ChannelRecord {
  id: string;
  shopId: string;
  type: "messenger" | "whatsapp";
  /** Facebook Page id. */
  externalId: string;
  name: string;
  status: ChannelStatus;
  paused: boolean;
  pauseUntil: string | null;
  schedule: ScheduleWindow[] | null;
  silenceMinutes: number;
  reminderDelayMinutes: number | null;
  fbUserId: string | null;
  // WhatsApp only (Phase 6). Left out for Facebook Pages.
  /** The WhatsApp Business account the number belongs to. */
  wabaId?: string | null;
  /** The number as people know it. */
  displayPhone?: string | null;
  /** ads_only (default) answers chats that start from an ad; ads_and_direct also answers direct messages. */
  waMode?: WhatsAppMode;
  /** Meta's display name review (approved, pending, declined ...), when known. */
  nameStatus?: string | null;
  /** The number also runs in the WhatsApp Business app. */
  waCoexistence?: boolean;
}

export type WhatsAppMode = "ads_only" | "ads_and_direct";

export type EventKind = "text" | "attachment" | "postback" | "echo";

/** One file a customer sent. The url is Meta's short-lived download link; likes and stickers have none. */
export interface ChannelAttachment {
  type: string;
  url: string | null;
  /** WhatsApp sends a media id instead of a link; the link is asked for when the file is opened. */
  mediaId?: string | null;
  /** The content type WhatsApp reported for the file (a hint; the bytes decide). */
  mime?: string | null;
}
export type EventStatus = "pending" | "processing" | "done" | "skipped" | "failed";

export interface NewChannelEvent {
  channelId: string;
  shopId: string;
  conversationId: string;
  externalId: string;
  kind: EventKind;
  text: string | null;
  attachmentTypes: string[];
  /** The files behind attachmentTypes (same order). Missing means no download links are known. */
  attachments?: ChannelAttachment[];
  eventTime: string | null;
  /** Echo events are stored as done: they only exist to dedupe Meta's retries. */
  status: "pending" | "done";
}

export interface ChannelEventRecord {
  id: string;
  channelId: string;
  shopId: string;
  conversationId: string;
  externalId: string;
  kind: EventKind;
  text: string | null;
  attachmentTypes: string[];
  /** Download links for the pictures and voice messages. Cleared when the event is finished. */
  attachments?: ChannelAttachment[];
  eventTime: string | null;
  createdAt: string;
  attempts: number;
}

/** A customer message the AI gave up on. The text is the one the event held before it was cleared. */
export interface DeadLetterEvent {
  id: string;
  shopId: string;
  channelId: string;
  conversationId: string;
  attempts: number;
  text: string | null;
  reason: string;
}

export interface ChannelConversationRef {
  id: string;
  blocked: boolean;
  silentUntil: string | null;
  customerName: string | null;
}

export interface DueReminder {
  conversationId: string;
  channelId: string;
  shopId: string;
}

export interface OAuthStateRecord {
  id: string;
  nonce: string;
  shopId: string;
  status: "waiting" | "ready" | "error";
  error: string | null;
  fbUserId: string | null;
  /** Encrypted JSON list of the Pages the owner shared, with their tokens. */
  pagesCiphertext: string | null;
  expiresAt: string;
  /** Facebook login (default) or WhatsApp signup. */
  kind?: "facebook" | "whatsapp";
  /** WhatsApp signup: the channel the signup created. */
  resultChannelId?: string | null;
}

/** Thrown when a Page is already connected to a shop (the database refuses a second active row). */
export class PageAlreadyConnectedError extends Error {
  constructor() {
    super("This Page is already connected.");
    this.name = "PageAlreadyConnectedError";
  }
}

/** Database access for the channel layer. The real one is in db.ts; tests use an in-memory one. */
export interface ChannelDb {
  /** The connected (or needs_reconnect) channel for a Facebook Page, or null. */
  findChannelByPage(pageId: string): Promise<ChannelRecord | null>;
  getChannel(channelId: string): Promise<ChannelRecord | null>;
  /** The encrypted token, or null when the channel has none (disconnected). */
  getChannelSecret(channelId: string): Promise<string | null>;
  setChannelError(channelId: string, error: string | null, needsReconnect: boolean): Promise<void>;

  findOrCreateConversation(args: {
    channelId: string;
    shopId: string;
    customerRef: string;
    /** Defaults to messenger. */
    channelType?: "messenger" | "whatsapp";
  }): Promise<ChannelConversationRef>;
  setSilentUntil(conversationId: string, untilIso: string): Promise<void>;
  setBlocked(shopId: string, conversationId: string, blocked: boolean): Promise<boolean>;
  markReminderSent(conversationId: string, atIso: string): Promise<void>;

  insertEvent(event: NewChannelEvent): Promise<"inserted" | "duplicate">;
  claimEvents(conversationId: string, staleSeconds: number): Promise<ChannelEventRecord[]>;
  finishEvents(ids: string[], status: "done" | "skipped" | "failed", error?: string): Promise<void>;
  /**
   * Puts claimed events back to waiting. countAttempt false gives the attempt back (conversation was busy).
   * retryAt: the sweep does not try them again before this time (a growing wait after a passing failure, C3).
   */
  releaseEvents(events: ChannelEventRecord[], countAttempt: boolean, retryAt?: string | null): Promise<void>;
  /** Conversations with waiting messages that are due: past their retry time and with tries left. */
  stuckConversations(limit: number, maxAttempts?: number): Promise<string[]>;
  /**
   * Closes waiting or abandoned customer messages that used all their tries or waited too long (status failed, the
   * dead letters) and returns them once, with the text they had, so the owner can be told (C3).
   */
  deadLetterEvents(args: { maxAttempts: number; expireMinutes: number }): Promise<DeadLetterEvent[]>;
  dueReminders(now: Date, limit: number): Promise<DueReminder[]>;

  /** Deletes expired login states and old finished events. Returns how many rows went. */
  /** Finished events go after keepDoneHours; failed ones (the dead letters) stay longer, for keepFailedHours (R-11). */
  cleanup(now: Date, keepDoneHours: number, keepFailedHours: number): Promise<{ states: number; events: number }>;

  // Facebook login in progress
  createOAuthState(args: { shopId: string; nonce: string; expiresAt: string; kind?: "facebook" | "whatsapp" }): Promise<OAuthStateRecord>;
  getOAuthStateByNonce(nonce: string): Promise<OAuthStateRecord | null>;
  getOAuthState(id: string, shopId: string): Promise<OAuthStateRecord | null>;
  updateOAuthState(
    id: string,
    patch: {
      status?: "waiting" | "ready" | "error";
      error?: string | null;
      fbUserId?: string | null;
      pagesCiphertext?: string | null;
      resultChannelId?: string | null;
    },
  ): Promise<void>;
  deleteOAuthState(id: string): Promise<void>;

  // Connecting, changing and disconnecting channels
  countActiveChannels(shopId: string): Promise<number>;
  /** How many Pages the shop's plan allows (1 when the shop has no plan yet). */
  getChannelLimit(shopId: string): Promise<number>;
  /** A disconnected channel of the same shop for the same Page, to bring back instead of adding a row. */
  findReusableChannel(shopId: string, pageId: string): Promise<ChannelRecord | null>;
  /** Adds or revives a channel and stores its encrypted token. Throws PageAlreadyConnectedError on a clash. */
  saveConnectedChannel(args: {
    reuseId: string | null;
    shopId: string;
    pageId: string;
    name: string;
    fbUserId: string;
    ciphertext: string;
  }): Promise<ChannelRecord>;
  updateChannelSettings(channelId: string, shopId: string, patch: ChannelSettingsPatch): Promise<ChannelRecord | null>;
  /** Deletes the token, marks the channel disconnected, forgets the Facebook user and drops waiting messages unread. */
  disconnectChannel(channelId: string): Promise<void>;
  listChannelsByFbUser(fbUserId: string): Promise<ChannelRecord[]>;

  // Meta data deletion requests
  recordDeletionRequest(args: { code: string; kind: "deletion" | "deauthorize"; channelsRemoved: number }): Promise<void>;
  getDeletionRequest(code: string): Promise<{ kind: "deletion" | "deauthorize"; channelsRemoved: number; createdAt: string } | null>;
}

export type SendOutcome =
  | { ok: true; messageId: string | null }
  | {
    ok: false;
    kind: "token_invalid" | "permission" | "window_closed" | "user_unavailable" | "rate_limited" | "transient" | "rejected";
    retryable: boolean;
    code: number | null;
    message: string;
  };

export interface MessengerApi {
  sendText(args: { pageId: string; token: string; psid: string; text: string }): Promise<SendOutcome>;
  /** Best effort: the customer's name, or null when Meta does not return it. */
  fetchName(args: { token: string; psid: string }): Promise<string | null>;
}
