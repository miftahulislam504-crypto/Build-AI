// Types for the WhatsApp channel (Phase 6). The Facebook Page code in ../channels stays as it is;
// WhatsApp adds its own API client, database operations and webhook events next to it.
import type { ChannelAttachment, ChannelRecord, HttpFetch, SendOutcome, WhatsAppMode } from "../channels/types.ts";
import type { DownloadResult } from "../media/fetch.ts";

export type { HttpFetch };

/** Where a chat came from when it started from an ad or a Page button (no customer content). */
export interface AdRef {
  sourceType: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  headline: string | null;
  clickId: string | null;
}

export interface WaCustomerEvent {
  kind: "customer";
  phoneNumberId: string;
  wabaId: string | null;
  /** The customer's WhatsApp id (their phone number with the country code). */
  waId: string;
  externalId: string;
  text: string | null;
  attachments: ChannelAttachment[];
  referral: AdRef | null;
  /** Milliseconds since epoch. */
  timestamp: number | null;
  profileName: string | null;
}

/** A message the owner sent from the WhatsApp Business app (coexistence). */
export interface WaEchoEvent {
  kind: "echo";
  phoneNumberId: string;
  waId: string;
  externalId: string;
  text: string | null;
  timestamp: number | null;
}

export interface WaStatusEvent {
  kind: "status";
  phoneNumberId: string;
  messageId: string;
  status: string;
  pricing: { billable: boolean | null; category: string | null; type: string | null } | null;
  errorCode: number | null;
}

/** The display name review changed; the number's info is read again. */
export interface WaNameUpdateEvent {
  kind: "name_update";
  wabaId: string;
  phoneNumberId: string | null;
}

export type WaEvent = WaCustomerEvent | WaEchoEvent | WaStatusEvent | WaNameUpdateEvent;

export interface WaConversationState {
  adRef: AdRef | null;
  fepStartedAt: string | null;
  fepExpiresAt: string | null;
  fepRepliedAt: string | null;
}

export interface WaUsage {
  month: string;
  serviceSent: number;
  billedSeen: number;
  nearNotified: boolean;
  stoppedNotified: boolean;
}

export interface PhoneInfo {
  displayPhone: string | null;
  verifiedName: string | null;
  /** APPROVED, PENDING_REVIEW, DECLINED, EXPIRED, NONE ... as Meta words it. */
  nameStatus: string | null;
  /** True when the number is also used in the WhatsApp Business app. */
  onBusinessApp: boolean | null;
}

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: string; code: number | null };

export interface WhatsAppApi {
  sendText(args: { phoneNumberId: string; token: string; to: string; text: string }): Promise<SendOutcome>;
  /** Exchanges the Embedded Signup code for the business token (server to server). */
  exchangeCode(code: string): Promise<ApiResult<string>>;
  subscribeWaba(wabaId: string, token: string): Promise<ApiResult<true>>;
  unsubscribeWaba(wabaId: string, token: string): Promise<ApiResult<true>>;
  registerPhone(phoneNumberId: string, token: string, pin: string): Promise<ApiResult<true>>;
  getPhoneInfo(phoneNumberId: string, token: string): Promise<ApiResult<PhoneInfo>>;
  /** Opens one picture or voice message by its media id (asks Meta for the link, then downloads with the token). */
  downloadMedia(args: { token: string; mediaId: string; maxBytes: number; timeoutMs: number }): Promise<DownloadResult>;
}

export interface NewWhatsAppChannel {
  reuseId: string | null;
  shopId: string;
  phoneNumberId: string;
  wabaId: string;
  displayPhone: string | null;
  name: string;
  nameStatus: string | null;
  coexistence: boolean;
  ciphertext: string;
  pinCiphertext: string | null;
}

/** Database operations that only WhatsApp needs. The real one is in db.ts; tests use an in-memory one. */
export interface WhatsAppDb {
  /** The connected (or needs_reconnect) channel for a WhatsApp phone number id, or null. */
  findChannelByPhone(phoneNumberId: string): Promise<ChannelRecord | null>;
  /** A disconnected channel of the same shop for the same number, to bring back instead of adding a row. */
  findReusableChannel(shopId: string, phoneNumberId: string): Promise<ChannelRecord | null>;
  /** Adds or revives a WhatsApp channel and stores its encrypted token. Throws PageAlreadyConnectedError on a clash. */
  saveWhatsAppChannel(args: NewWhatsAppChannel): Promise<ChannelRecord>;
  /** Other active channels of the same WhatsApp Business account (the account is only unsubscribed when none is left). */
  countOtherActiveInWaba(wabaId: string, exceptChannelId: string): Promise<number>;
  setMode(channelId: string, mode: WhatsAppMode): Promise<void>;
  setPhoneInfo(channelId: string, info: { displayPhone?: string | null; nameStatus?: string | null; name?: string | null; coexistence?: boolean }): Promise<void>;
  listWabaChannels(wabaId: string): Promise<ChannelRecord[]>;

  getConversationState(conversationId: string): Promise<WaConversationState>;
  startFreeWindow(conversationId: string, args: { adRef: AdRef; startedAt: string; expiresAt: string }): Promise<void>;
  markFreeWindowReplied(conversationId: string, atIso: string): Promise<void>;

  getUsage(channelId: string, month: string): Promise<WaUsage>;
  addUsage(channelId: string, month: string, add: { sent?: number; billed?: number }): Promise<WaUsage>;
  /** Marks a notice as sent. True only the first time in the month. */
  markNotice(channelId: string, month: string, kind: "near" | "stopped"): Promise<boolean>;
}
