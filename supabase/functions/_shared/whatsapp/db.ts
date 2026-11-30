// WhatsAppDb on top of Supabase (service role). The token is only written here as ciphertext;
// decrypting happens elsewhere. Every query is scoped by the ids it is given.
import { PageAlreadyConnectedError } from "../channels/types.ts";
import type { ChannelRecord, WhatsAppMode } from "../channels/types.ts";
import { toChannel } from "../channels/db.ts";
import type { AdRef, WaConversationState, WaUsage, WhatsAppDb } from "./types.ts";
import { adRefJson } from "./gate.ts";

// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`);
}

const CHANNEL_COLUMNS =
  "id, shop_id, type, external_id, name, status, paused, pause_until, schedule, silence_minutes, reminder_delay_minutes, fb_user_id, " +
  "waba_id, display_phone, wa_mode, name_status, wa_coexistence";
const UNIQUE_VIOLATION = "23505";

// deno-lint-ignore no-explicit-any
function toAdRef(value: any): AdRef | null {
  if (!value || typeof value !== "object") return null;
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    sourceType: text(value.source_type),
    sourceId: text(value.source_id),
    sourceUrl: text(value.source_url),
    headline: text(value.headline),
    clickId: text(value.ctwa_clid),
  };
}

// deno-lint-ignore no-explicit-any
function toUsage(row: any, month: string): WaUsage {
  return {
    month,
    serviceSent: Number(row?.service_sent ?? 0),
    billedSeen: Number(row?.billed_seen ?? 0),
    nearNotified: row?.near_notified === true,
    stoppedNotified: row?.stopped_notified === true,
  };
}

export function createSupabaseWhatsAppDb(sb: SupabaseLike): WhatsAppDb {
  return {
    async findChannelByPhone(phoneNumberId: string): Promise<ChannelRecord | null> {
      const { data, error } = await sb
        .from("channels")
        .select(CHANNEL_COLUMNS)
        .eq("type", "whatsapp")
        .eq("external_id", phoneNumberId)
        .in("status", ["connected", "needs_reconnect"])
        .limit(1)
        .maybeSingle();
      if (error) fail("Could not look up the WhatsApp channel", error);
      return data ? toChannel(data) : null;
    },

    async findReusableChannel(shopId: string, phoneNumberId: string): Promise<ChannelRecord | null> {
      const { data, error } = await sb
        .from("channels")
        .select(CHANNEL_COLUMNS)
        .eq("shop_id", shopId)
        .eq("type", "whatsapp")
        .eq("external_id", phoneNumberId)
        .eq("status", "disconnected")
        .limit(1)
        .maybeSingle();
      if (error) fail("Could not look up the WhatsApp channel", error);
      return data ? toChannel(data) : null;
    },

    async saveWhatsAppChannel(args): Promise<ChannelRecord> {
      const now = new Date().toISOString();
      const fields = {
        name: args.name,
        waba_id: args.wabaId,
        display_phone: args.displayPhone,
        name_status: args.nameStatus,
        wa_coexistence: args.coexistence,
      };
      let row;
      if (args.reuseId) {
        const { data, error } = await sb
          .from("channels")
          .update({
            ...fields,
            status: "connected",
            paused: false,
            pause_until: null,
            last_error: null,
            last_error_at: null,
            connected_at: now,
            disconnected_at: null,
          })
          .eq("id", args.reuseId)
          .eq("shop_id", args.shopId)
          .select(CHANNEL_COLUMNS)
          .single();
        if (error) {
          if (error.code === UNIQUE_VIOLATION) throw new PageAlreadyConnectedError();
          fail("Could not save the channel", error);
        }
        row = data;
      } else {
        const { data, error } = await sb
          .from("channels")
          .insert({ shop_id: args.shopId, type: "whatsapp", external_id: args.phoneNumberId, ...fields })
          .select(CHANNEL_COLUMNS)
          .single();
        if (error) {
          if (error.code === UNIQUE_VIOLATION) throw new PageAlreadyConnectedError();
          fail("Could not save the channel", error);
        }
        row = data;
      }
      const secret = await sb
        .from("channel_secrets")
        .upsert({ channel_id: row.id, ciphertext: args.ciphertext, pin_ciphertext: args.pinCiphertext, updated_at: now }, { onConflict: "channel_id" });
      if (secret.error) {
        if (!args.reuseId) await sb.from("channels").delete().eq("id", row.id);
        fail("Could not save the channel token", secret.error);
      }
      return toChannel(row);
    },

    async countOtherActiveInWaba(wabaId: string, exceptChannelId: string): Promise<number> {
      const { count, error } = await sb
        .from("channels")
        .select("id", { count: "exact", head: true })
        .eq("waba_id", wabaId)
        .neq("id", exceptChannelId)
        .neq("status", "disconnected");
      if (error) fail("Could not count the channels", error);
      return count ?? 0;
    },

    async setMode(channelId: string, mode: WhatsAppMode): Promise<void> {
      const { error } = await sb.from("channels").update({ wa_mode: mode }).eq("id", channelId);
      if (error) fail("Could not change the WhatsApp mode", error);
    },

    async setPhoneInfo(channelId, info): Promise<void> {
      const row: Record<string, unknown> = {};
      if (info.displayPhone !== undefined) row.display_phone = info.displayPhone;
      if (info.nameStatus !== undefined) row.name_status = info.nameStatus;
      if (info.name) row.name = info.name;
      if (info.coexistence !== undefined) row.wa_coexistence = info.coexistence;
      if (Object.keys(row).length === 0) return;
      const { error } = await sb.from("channels").update(row).eq("id", channelId).neq("status", "disconnected");
      if (error) fail("Could not save the number info", error);
    },

    async listWabaChannels(wabaId: string): Promise<ChannelRecord[]> {
      const { data, error } = await sb
        .from("channels")
        .select(CHANNEL_COLUMNS)
        .eq("type", "whatsapp")
        .eq("waba_id", wabaId)
        .neq("status", "disconnected");
      if (error) fail("Could not list the channels", error);
      return (data ?? []).map(toChannel);
    },

    async getConversationState(conversationId: string): Promise<WaConversationState> {
      const { data, error } = await sb
        .from("conversations")
        .select("ad_ref, fep_started_at, fep_expires_at, fep_replied_at")
        .eq("id", conversationId)
        .maybeSingle();
      if (error) fail("Could not load the chat's free window", error);
      return {
        adRef: toAdRef(data?.ad_ref),
        fepStartedAt: data?.fep_started_at ?? null,
        fepExpiresAt: data?.fep_expires_at ?? null,
        fepRepliedAt: data?.fep_replied_at ?? null,
      };
    },

    async startFreeWindow(conversationId, args): Promise<void> {
      const { error } = await sb
        .from("conversations")
        .update({ ad_ref: adRefJson(args.adRef), fep_started_at: args.startedAt, fep_expires_at: args.expiresAt, fep_replied_at: null })
        .eq("id", conversationId);
      if (error) fail("Could not start the free window", error);
    },

    async markFreeWindowReplied(conversationId: string, atIso: string): Promise<void> {
      const { error } = await sb.from("conversations").update({ fep_replied_at: atIso }).eq("id", conversationId).is("fep_replied_at", null);
      if (error) fail("Could not record the first reply", error);
    },

    async getUsage(channelId: string, month: string): Promise<WaUsage> {
      const { data, error } = await sb.from("wa_usage").select("service_sent, billed_seen, near_notified, stopped_notified").eq("channel_id", channelId).eq("month", month).maybeSingle();
      if (error) fail("Could not read the usage", error);
      return toUsage(data, month);
    },

    async addUsage(channelId, month, add): Promise<WaUsage> {
      const { data, error } = await sb.rpc("wa_usage_add", { p_channel_id: channelId, p_month: month, p_sent: add.sent ?? 0, p_billed: add.billed ?? 0 });
      if (error) fail("Could not record the usage", error);
      const row = Array.isArray(data) ? data[0] : data;
      return toUsage(row, month);
    },

    async markNotice(channelId, month, kind): Promise<boolean> {
      const { data, error } = await sb.rpc("wa_usage_mark_notice", { p_channel_id: channelId, p_month: month, p_kind: kind });
      if (error) fail("Could not record the notice", error);
      return data === true;
    },
  };
}
