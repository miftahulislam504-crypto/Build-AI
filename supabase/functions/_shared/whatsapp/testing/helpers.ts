// In-memory WhatsAppDb, a fake WhatsApp API and a ready-made setup for WhatsApp tests. It builds on the
// Messenger test setup, so the worker, the AI pipeline and the ingest step share the same data.
import { makeChannel, MemoryChannelDb } from "../../channels/testing/memory_channel_db.ts";
import { makeHarness, type HarnessOptions, T0 } from "../../channels/testing/harness.ts";
import { type ChannelRecord, PageAlreadyConnectedError, type SendOutcome, type WhatsAppMode } from "../../channels/types.ts";
import type { DownloadResult } from "../../media/fetch.ts";
import { DEFAULT_WHATSAPP_CONFIG, type WhatsAppConfig } from "../config.ts";
import { type FreeLimitNotice } from "../gate.ts";
import { ingestWhatsApp } from "../ingest.ts";
import type {
  AdRef,
  ApiResult,
  NewWhatsAppChannel,
  PhoneInfo,
  WaConversationState,
  WaCustomerEvent,
  WaEchoEvent,
  WaEvent,
  WaStatusEvent,
  WaUsage,
  WhatsAppApi,
  WhatsAppDb,
} from "../types.ts";

export const PHONE_ID = "106540352242922";
export const WABA_ID = "102290129340398";
export const CUSTOMER_WA = "8801712345678";
export const WA_CHANNEL_ID = "20000000-0000-4000-8000-000000000001";

export const AD: AdRef = { sourceType: "ad", sourceId: "120210000000001", sourceUrl: "https://fb.me/ad1", headline: "Panjabi sale", clickId: "clid1" };

export class MemoryWhatsAppDb implements WhatsAppDb {
  states = new Map<string, WaConversationState>();
  usages = new Map<string, WaUsage>();
  notices: Array<{ channelId: string; month: string; kind: string }> = [];
  private seq = 0;

  readonly channels: MemoryChannelDb;

  constructor(channels: MemoryChannelDb) {
    this.channels = channels;
  }

  async findChannelByPhone(phoneNumberId: string): Promise<ChannelRecord | null> {
    for (const c of this.channels.channels.values()) {
      if (c.type === "whatsapp" && c.externalId === phoneNumberId && c.status !== "disconnected") return { ...c };
    }
    return null;
  }

  async findReusableChannel(shopId: string, phoneNumberId: string): Promise<ChannelRecord | null> {
    for (const c of this.channels.channels.values()) {
      if (c.shopId === shopId && c.type === "whatsapp" && c.externalId === phoneNumberId && c.status === "disconnected") return { ...c };
    }
    return null;
  }

  async saveWhatsAppChannel(args: NewWhatsAppChannel): Promise<ChannelRecord> {
    if (this.channels.takenPages.has(args.phoneNumberId)) throw new PageAlreadyConnectedError();
    const existing = args.reuseId ? this.channels.channels.get(args.reuseId) : undefined;
    const record: ChannelRecord = existing
      ? { ...existing, status: "connected", paused: false, pauseUntil: null }
      : makeChannel(args.shopId, {
        id: `40000000-0000-4000-8000-${String(++this.seq).padStart(12, "0")}`,
        type: "whatsapp",
        externalId: args.phoneNumberId,
        fbUserId: null,
        waMode: "ads_only",
      });
    Object.assign(record, {
      name: args.name,
      wabaId: args.wabaId,
      displayPhone: args.displayPhone,
      nameStatus: args.nameStatus,
      waCoexistence: args.coexistence,
    });
    this.channels.channels.set(record.id, record);
    this.channels.secrets.set(record.id, args.ciphertext);
    return { ...record };
  }

  async countOtherActiveInWaba(wabaId: string, exceptChannelId: string): Promise<number> {
    return [...this.channels.channels.values()].filter((c) => c.wabaId === wabaId && c.id !== exceptChannelId && c.status !== "disconnected").length;
  }

  async setMode(channelId: string, mode: WhatsAppMode): Promise<void> {
    const c = this.channels.channels.get(channelId);
    if (c) c.waMode = mode;
  }

  async setPhoneInfo(channelId: string, info: { displayPhone?: string | null; nameStatus?: string | null; name?: string | null; coexistence?: boolean }): Promise<void> {
    const c = this.channels.channels.get(channelId);
    if (!c) return;
    if (info.displayPhone !== undefined) c.displayPhone = info.displayPhone;
    if (info.nameStatus !== undefined) c.nameStatus = info.nameStatus;
    if (info.name) c.name = info.name;
    if (info.coexistence !== undefined) c.waCoexistence = info.coexistence;
  }

  async listWabaChannels(wabaId: string): Promise<ChannelRecord[]> {
    return [...this.channels.channels.values()].filter((c) => c.type === "whatsapp" && c.wabaId === wabaId && c.status !== "disconnected").map((c) => ({ ...c }));
  }

  async getConversationState(conversationId: string): Promise<WaConversationState> {
    return { ...(this.states.get(conversationId) ?? { adRef: null, fepStartedAt: null, fepExpiresAt: null, fepRepliedAt: null }) };
  }

  async startFreeWindow(conversationId: string, args: { adRef: AdRef; startedAt: string; expiresAt: string }): Promise<void> {
    this.states.set(conversationId, { adRef: args.adRef, fepStartedAt: args.startedAt, fepExpiresAt: args.expiresAt, fepRepliedAt: null });
  }

  async markFreeWindowReplied(conversationId: string, atIso: string): Promise<void> {
    const s = this.states.get(conversationId);
    if (s && !s.fepRepliedAt) s.fepRepliedAt = atIso;
  }

  private usageKey(channelId: string, month: string): string {
    return `${channelId}|${month}`;
  }

  async getUsage(channelId: string, month: string): Promise<WaUsage> {
    return { ...(this.usages.get(this.usageKey(channelId, month)) ?? { month, serviceSent: 0, billedSeen: 0, nearNotified: false, stoppedNotified: false }) };
  }

  async addUsage(channelId: string, month: string, add: { sent?: number; billed?: number }): Promise<WaUsage> {
    const current = await this.getUsage(channelId, month);
    const next = { ...current, serviceSent: current.serviceSent + (add.sent ?? 0), billedSeen: current.billedSeen + (add.billed ?? 0) };
    this.usages.set(this.usageKey(channelId, month), next);
    return { ...next };
  }

  async markNotice(channelId: string, month: string, kind: "near" | "stopped"): Promise<boolean> {
    const current = await this.getUsage(channelId, month);
    const flag = kind === "near" ? "nearNotified" : "stoppedNotified";
    if (current[flag]) return false;
    this.usages.set(this.usageKey(channelId, month), { ...current, [flag]: true });
    this.notices.push({ channelId, month, kind });
    return true;
  }
}

export class FakeWhatsApp implements WhatsAppApi {
  sent: Array<{ phoneNumberId: string; token: string; to: string; text: string }> = [];
  failWith: Extract<SendOutcome, { ok: false }> | null = null;
  exchange: ApiResult<string> = { ok: true, value: "BUSINESS_TOKEN" };
  subscribe: ApiResult<true> = { ok: true, value: true };
  register: ApiResult<true> = { ok: true, value: true };
  phone: ApiResult<PhoneInfo> = {
    ok: true,
    value: { displayPhone: "+880 1712-345678", verifiedName: "Rongdhonu Shop", nameStatus: "APPROVED", onBusinessApp: false },
  };
  calls: string[] = [];
  registeredPins: string[] = [];
  /** Files by media id. */
  files = new Map<string, DownloadResult>();

  async sendText(args: { phoneNumberId: string; token: string; to: string; text: string }): Promise<SendOutcome> {
    if (this.failWith) return this.failWith;
    this.sent.push({ ...args });
    return { ok: true, messageId: `wamid.${this.sent.length}` };
  }
  async exchangeCode(code: string): Promise<ApiResult<string>> {
    this.calls.push(`exchange:${code}`);
    return this.exchange;
  }
  async subscribeWaba(wabaId: string): Promise<ApiResult<true>> {
    this.calls.push(`subscribe:${wabaId}`);
    return this.subscribe;
  }
  async unsubscribeWaba(wabaId: string): Promise<ApiResult<true>> {
    this.calls.push(`unsubscribe:${wabaId}`);
    return { ok: true, value: true };
  }
  async registerPhone(phoneNumberId: string, _token: string, pin: string): Promise<ApiResult<true>> {
    this.calls.push(`register:${phoneNumberId}`);
    this.registeredPins.push(pin);
    return this.register;
  }
  async getPhoneInfo(phoneNumberId: string): Promise<ApiResult<PhoneInfo>> {
    this.calls.push(`info:${phoneNumberId}`);
    return this.phone;
  }
  async downloadMedia(args: { token: string; mediaId: string }): Promise<DownloadResult> {
    this.calls.push(`media:${args.mediaId}`);
    return this.files.get(args.mediaId) ?? { ok: false, reason: "http_error" };
  }
}

export function waCustomer(text: string | null, id: string, over: Partial<WaCustomerEvent> = {}): WaCustomerEvent {
  return {
    kind: "customer",
    phoneNumberId: PHONE_ID,
    wabaId: WABA_ID,
    waId: CUSTOMER_WA,
    externalId: id,
    text,
    attachments: [],
    referral: null,
    timestamp: null,
    profileName: "Rahim",
    ...over,
  };
}

export const waAd = (text: string | null, id: string, over: Partial<WaCustomerEvent> = {}) => waCustomer(text, id, { referral: AD, ...over });

export function waEcho(text: string | null, id: string, over: Partial<WaEchoEvent> = {}): WaEchoEvent {
  return { kind: "echo", phoneNumberId: PHONE_ID, waId: CUSTOMER_WA, externalId: id, text, timestamp: null, ...over };
}

export function waStatus(over: Partial<WaStatusEvent> = {}): WaStatusEvent {
  return { kind: "status", phoneNumberId: PHONE_ID, messageId: "wamid.x", status: "sent", pricing: null, errorCode: null, ...over };
}

export interface WaHarnessOptions extends HarnessOptions {
  mode?: WhatsAppMode;
  waConfig?: Partial<WhatsAppConfig>;
}

export function makeWaHarness(options: WaHarnessOptions = {}) {
  const h = makeHarness({
    ...options,
    now: options.now ?? T0,
    channel: {
      id: WA_CHANNEL_ID,
      type: "whatsapp",
      externalId: PHONE_ID,
      name: "Rongdhonu Shop",
      fbUserId: null,
      wabaId: WABA_ID,
      displayPhone: "+880 1712-345678",
      waMode: options.mode ?? "ads_only",
      nameStatus: "APPROVED",
      waCoexistence: false,
      ...(options.channel ?? {}),
    },
  });
  const wa = new MemoryWhatsAppDb(h.channels);
  const api = new FakeWhatsApp();
  const waConfig: WhatsAppConfig = { ...DEFAULT_WHATSAPP_CONFIG, ...(options.waConfig ?? {}) };
  const notices: Array<{ kind: FreeLimitNotice; mode: string | undefined; sent: number }> = [];
  const notify = async (channel: ChannelRecord, kind: FreeLimitNotice, usage: WaUsage) => {
    notices.push({ kind, mode: channel.waMode, sent: usage.serviceSent });
  };
  h.deps.whatsapp = { api, db: wa, config: waConfig, notify };
  h.channels.secrets.set(WA_CHANNEL_ID, "encrypted-token");

  return {
    ...h,
    wa,
    api,
    waConfig,
    notices,
    waChannelId: WA_CHANNEL_ID,
    ingestWa: (events: WaEvent[]) =>
      ingestWhatsApp({ ai: h.db, channels: h.channels, wa, config: h.config, waConfig, now: () => h.clock.now, guard: { notify } }, events),
    channel: () => h.channels.channels.get(WA_CHANNEL_ID)!,
  };
}
