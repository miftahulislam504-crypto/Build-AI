// ChannelDb on top of Supabase (service role). Every query that touches customer data is scoped by
// the ids it is given. The Page token is only read here as ciphertext; decrypting happens elsewhere.
import type { ChannelSettingsPatch, ScheduleWindow } from "./controls.ts";
import {
  type ChannelAttachment,
  type ChannelConversationRef,
  type ChannelDb,
  type ChannelEventRecord,
  type ChannelRecord,
  type DeadLetterEvent,
  type DueReminder,
  type NewChannelEvent,
  type OAuthStateRecord,
  PageAlreadyConnectedError,
} from "./types.ts";

// A deliberately loose type so this file does not depend on the supabase-js package.
// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`);
}

const CHANNEL_COLUMNS =
  "id, shop_id, type, external_id, name, status, paused, pause_until, schedule, silence_minutes, reminder_delay_minutes, fb_user_id, " +
  "waba_id, display_phone, wa_mode, name_status, wa_coexistence";

// deno-lint-ignore no-explicit-any
export function toChannel(row: any): ChannelRecord {
  return {
    id: row.id,
    shopId: row.shop_id,
    type: row.type,
    externalId: row.external_id,
    name: row.name,
    status: row.status,
    paused: row.paused === true,
    pauseUntil: row.pause_until ?? null,
    schedule: Array.isArray(row.schedule) ? (row.schedule as ScheduleWindow[]) : null,
    silenceMinutes: Number(row.silence_minutes ?? 30),
    reminderDelayMinutes: row.reminder_delay_minutes === null || row.reminder_delay_minutes === undefined
      ? null
      : Number(row.reminder_delay_minutes),
    fbUserId: row.fb_user_id ?? null,
    wabaId: row.waba_id ?? null,
    displayPhone: row.display_phone ?? null,
    waMode: row.wa_mode === "ads_and_direct" ? "ads_and_direct" : "ads_only",
    nameStatus: row.name_status ?? null,
    waCoexistence: row.wa_coexistence === true,
  };
}

// deno-lint-ignore no-explicit-any
function toAttachments(value: any): ChannelAttachment[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((a) => a && typeof a === "object" && typeof a.type === "string")
    .map((a) => ({
      type: String(a.type),
      url: typeof a.url === "string" ? a.url : null,
      ...(typeof a.media_id === "string" ? { mediaId: a.media_id } : {}),
      ...(typeof a.mime === "string" ? { mime: a.mime } : {}),
    }));
}

// deno-lint-ignore no-explicit-any
function toEvent(row: any): ChannelEventRecord {
  return {
    id: row.id,
    channelId: row.channel_id,
    shopId: row.shop_id,
    conversationId: row.conversation_id,
    externalId: row.external_id,
    kind: row.kind,
    text: row.text ?? null,
    attachmentTypes: Array.isArray(row.attachment_types) ? row.attachment_types.map(String) : [],
    attachments: toAttachments(row.attachments),
    eventTime: row.event_time ?? null,
    createdAt: row.created_at,
    attempts: Number(row.attempts ?? 0),
  };
}

// deno-lint-ignore no-explicit-any
function toOAuthState(row: any): OAuthStateRecord {
  return {
    id: row.id,
    nonce: row.nonce,
    shopId: row.shop_id,
    status: row.status,
    error: row.error ?? null,
    fbUserId: row.fb_user_id ?? null,
    pagesCiphertext: row.pages_ciphertext ?? null,
    expiresAt: row.expires_at,
    kind: row.kind === "whatsapp" ? "whatsapp" : "facebook",
    resultChannelId: row.result_channel_id ?? null,
  };
}

const OAUTH_COLUMNS = "id, nonce, shop_id, status, error, fb_user_id, pages_ciphertext, expires_at, kind, result_channel_id";
const UNIQUE_VIOLATION = "23505";

export function createSupabaseChannelDb(sb: SupabaseLike): ChannelDb {
  return {
    async findChannelByPage(pageId: string): Promise<ChannelRecord | null> {
      const { data, error } = await sb
        .from("channels")
        .select(CHANNEL_COLUMNS)
        .eq("type", "messenger")
        .eq("external_id", pageId)
        .in("status", ["connected", "needs_reconnect"])
        .limit(1)
        .maybeSingle();
      if (error) fail("Could not look up the channel", error);
      return data ? toChannel(data) : null;
    },

    async getChannel(channelId: string): Promise<ChannelRecord | null> {
      const { data, error } = await sb.from("channels").select(CHANNEL_COLUMNS).eq("id", channelId).maybeSingle();
      if (error) fail("Could not load the channel", error);
      return data ? toChannel(data) : null;
    },

    async getChannelSecret(channelId: string): Promise<string | null> {
      const { data, error } = await sb.from("channel_secrets").select("ciphertext").eq("channel_id", channelId).maybeSingle();
      if (error) fail("Could not load the channel token", error);
      return data?.ciphertext ?? null;
    },

    async setChannelError(channelId: string, message: string | null, needsReconnect: boolean): Promise<void> {
      const row: Record<string, unknown> = {
        last_error: message === null ? null : message.slice(0, 300),
        last_error_at: message === null ? null : new Date().toISOString(),
      };
      if (needsReconnect) row.status = "needs_reconnect";
      let query = sb.from("channels").update(row).eq("id", channelId);
      // never bring a disconnected channel back to life by accident
      if (needsReconnect) query = query.eq("status", "connected");
      const { error } = await query;
      if (error) fail("Could not update the channel", error);
    },

    async findOrCreateConversation(args): Promise<ChannelConversationRef> {
      const columns = "id, blocked, silent_until, customer_name";
      const find = async () => {
        const { data, error } = await sb
          .from("conversations")
          .select(columns)
          .eq("channel_id", args.channelId)
          .eq("customer_ref", args.customerRef)
          .maybeSingle();
        if (error) fail("Could not look up the conversation", error);
        return data;
      };
      let row = await find();
      if (!row) {
        const { data, error } = await sb
          .from("conversations")
          .insert({
            shop_id: args.shopId,
            channel: args.channelType ?? "messenger",
            channel_id: args.channelId,
            customer_ref: args.customerRef,
          })
          .select(columns)
          .single();
        if (error) {
          // Two messages arrived at once and the other one created it first.
          if (error.code !== UNIQUE_VIOLATION) fail("Could not create the conversation", error);
          row = await find();
          if (!row) fail("Could not create the conversation", error);
        } else {
          row = data;
        }
      }
      return {
        id: row.id,
        blocked: row.blocked === true,
        silentUntil: row.silent_until ?? null,
        customerName: row.customer_name ?? null,
      };
    },

    async setSilentUntil(conversationId: string, untilIso: string): Promise<void> {
      const { error } = await sb.from("conversations").update({ silent_until: untilIso }).eq("id", conversationId);
      if (error) fail("Could not set the silence time", error);
    },

    async setBlocked(shopId: string, conversationId: string, blocked: boolean): Promise<boolean> {
      const { data, error } = await sb
        .from("conversations")
        .update({ blocked })
        .eq("id", conversationId)
        .eq("shop_id", shopId)
        .neq("channel", "playground")
        .select("id");
      if (error) fail("Could not update the customer", error);
      return Array.isArray(data) && data.length > 0;
    },

    async markReminderSent(conversationId: string, atIso: string): Promise<void> {
      const { error } = await sb.from("conversations").update({ reminder_sent_at: atIso }).eq("id", conversationId);
      if (error) fail("Could not record the reminder", error);
    },

    async insertEvent(event: NewChannelEvent): Promise<"inserted" | "duplicate"> {
      const { error } = await sb.from("channel_events").insert({
        channel_id: event.channelId,
        shop_id: event.shopId,
        conversation_id: event.conversationId,
        external_id: event.externalId,
        kind: event.kind,
        text: event.text,
        attachment_types: event.attachmentTypes,
        attachments: (event.attachments ?? []).map((a) => ({
          type: a.type,
          url: a.url,
          ...(a.mediaId ? { media_id: a.mediaId } : {}),
          ...(a.mime ? { mime: a.mime } : {}),
        })),
        event_time: event.eventTime,
        status: event.status,
        processed_at: event.status === "done" ? new Date().toISOString() : null,
      });
      if (!error) return "inserted";
      if (error.code === UNIQUE_VIOLATION) return "duplicate";
      return fail("Could not save the event", error);
    },

    async claimEvents(conversationId: string, staleSeconds: number): Promise<ChannelEventRecord[]> {
      const { data, error } = await sb.rpc("channel_claim_events", {
        p_conversation_id: conversationId,
        p_stale_seconds: staleSeconds,
      });
      if (error) fail("Could not take the waiting messages", error);
      // deno-lint-ignore no-explicit-any
      return ((data ?? []) as any[])
        .map(toEvent)
        .sort((a, b) => (a.eventTime ?? a.createdAt).localeCompare(b.eventTime ?? b.createdAt));
    },

    async finishEvents(ids: string[], status, errorText?: string): Promise<void> {
      if (ids.length === 0) return;
      const { error } = await sb
        .from("channel_events")
        .update({
          status,
          text: null,
          // Meta's download links are of no use afterwards: do not keep them.
          attachments: [],
          claim_token: null,
          last_error: errorText ? errorText.slice(0, 300) : null,
          processed_at: new Date().toISOString(),
        })
        .in("id", ids);
      if (error) fail("Could not finish the events", error);
    },

    async releaseEvents(events: ChannelEventRecord[], countAttempt: boolean, retryAt?: string | null): Promise<void> {
      for (const event of events) {
        const { error } = await sb
          .from("channel_events")
          .update({
            status: "pending",
            claim_token: null,
            attempts: countAttempt ? event.attempts : Math.max(event.attempts - 1, 0),
            next_attempt_at: retryAt ?? null,
          })
          .eq("id", event.id);
        if (error) fail("Could not put the events back", error);
      }
    },

    async stuckConversations(limit: number, maxAttempts = 6): Promise<string[]> {
      const { data, error } = await sb.rpc("channel_stuck_conversations", {
        p_older_than_seconds: 20,
        p_limit: limit,
        p_max_attempts: maxAttempts,
      });
      if (error) fail("Could not find waiting conversations", error);
      // deno-lint-ignore no-explicit-any
      return ((data ?? []) as any[]).map((r) => r.conversation_id as string);
    },

    async deadLetterEvents(args: { maxAttempts: number; expireMinutes: number }): Promise<DeadLetterEvent[]> {
      const { data, error } = await sb.rpc("channel_dead_letter", {
        p_max_attempts: args.maxAttempts,
        p_expire_minutes: args.expireMinutes,
      });
      if (error) fail("Could not close the messages that could not be answered", error);
      // deno-lint-ignore no-explicit-any
      return ((data ?? []) as any[]).map((r) => ({
        id: r.id as string,
        shopId: r.shop_id as string,
        channelId: r.channel_id as string,
        conversationId: r.conversation_id as string,
        attempts: Number(r.attempts ?? 0),
        text: (r.old_text as string | null) ?? null,
        reason: String(r.reason ?? "gave_up"),
      }));
    },

    async dueReminders(now: Date, limit: number): Promise<DueReminder[]> {
      const { data, error } = await sb.rpc("channel_due_reminders", { p_now: now.toISOString(), p_limit: limit });
      if (error) fail("Could not find due reminders", error);
      // deno-lint-ignore no-explicit-any
      return ((data ?? []) as any[]).map((r) => ({ conversationId: r.conversation_id, channelId: r.channel_id, shopId: r.shop_id }));
    },

    async cleanup(now: Date, keepDoneHours: number, keepFailedHours: number): Promise<{ states: number; events: number }> {
      const states = await sb.from("oauth_states").delete({ count: "exact" }).lt("expires_at", now.toISOString());
      if (states.error) fail("Could not clean up login states", states.error);
      const cutoff = new Date(now.getTime() - keepDoneHours * 3600_000).toISOString();
      const events = await sb
        .from("channel_events")
        .delete({ count: "exact" })
        .in("status", ["done", "skipped"])
        .lt("processed_at", cutoff);
      if (events.error) fail("Could not clean up old events", events.error);
      // Failed events are the dead letters: kept longer so they can be read and answered by hand.
      const failedCutoff = new Date(now.getTime() - keepFailedHours * 3600_000).toISOString();
      const failed = await sb.from("channel_events").delete({ count: "exact" }).eq("status", "failed").lt("processed_at", failedCutoff);
      if (failed.error) fail("Could not clean up old failed events", failed.error);
      return { states: states.count ?? 0, events: (events.count ?? 0) + (failed.count ?? 0) };
    },

    async createOAuthState(args): Promise<OAuthStateRecord> {
      const { data, error } = await sb
        .from("oauth_states")
        .insert({ shop_id: args.shopId, nonce: args.nonce, expires_at: args.expiresAt, kind: args.kind ?? "facebook" })
        .select(OAUTH_COLUMNS)
        .single();
      if (error) fail("Could not start the Facebook login", error);
      return toOAuthState(data);
    },

    async getOAuthStateByNonce(nonce: string): Promise<OAuthStateRecord | null> {
      const { data, error } = await sb.from("oauth_states").select(OAUTH_COLUMNS).eq("nonce", nonce).maybeSingle();
      if (error) fail("Could not read the Facebook login", error);
      return data ? toOAuthState(data) : null;
    },

    async getOAuthState(id: string, shopId: string): Promise<OAuthStateRecord | null> {
      const { data, error } = await sb.from("oauth_states").select(OAUTH_COLUMNS).eq("id", id).eq("shop_id", shopId).maybeSingle();
      if (error) fail("Could not read the Facebook login", error);
      return data ? toOAuthState(data) : null;
    },

    async updateOAuthState(id, patch): Promise<void> {
      const row: Record<string, unknown> = {};
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.error !== undefined) row.error = patch.error;
      if (patch.fbUserId !== undefined) row.fb_user_id = patch.fbUserId;
      if (patch.pagesCiphertext !== undefined) row.pages_ciphertext = patch.pagesCiphertext;
      if (patch.resultChannelId !== undefined) row.result_channel_id = patch.resultChannelId;
      const { error } = await sb.from("oauth_states").update(row).eq("id", id);
      if (error) fail("Could not update the Facebook login", error);
    },

    async deleteOAuthState(id: string): Promise<void> {
      const { error } = await sb.from("oauth_states").delete().eq("id", id);
      if (error) fail("Could not clear the Facebook login", error);
    },

    async countActiveChannels(shopId: string): Promise<number> {
      const { count, error } = await sb
        .from("channels")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", shopId)
        .neq("status", "disconnected");
      if (error) fail("Could not count channels", error);
      return count ?? 0;
    },

    async getChannelLimit(shopId: string): Promise<number> {
      const shop = await sb.from("shops").select("plan_id").eq("id", shopId).maybeSingle();
      if (shop.error) fail("Could not read the shop", shop.error);
      if (!shop.data?.plan_id) return 1;
      const plan = await sb.from("plans").select("channels").eq("id", shop.data.plan_id).maybeSingle();
      if (plan.error) fail("Could not read the plan", plan.error);
      return plan.data ? Number(plan.data.channels) : 1;
    },

    async findReusableChannel(shopId: string, pageId: string): Promise<ChannelRecord | null> {
      const { data, error } = await sb
        .from("channels")
        .select(CHANNEL_COLUMNS)
        .eq("shop_id", shopId)
        .eq("type", "messenger")
        .eq("external_id", pageId)
        .eq("status", "disconnected")
        .limit(1)
        .maybeSingle();
      if (error) fail("Could not look up the channel", error);
      return data ? toChannel(data) : null;
    },

    async saveConnectedChannel(args): Promise<ChannelRecord> {
      const now = new Date().toISOString();
      let row;
      if (args.reuseId) {
        const { data, error } = await sb
          .from("channels")
          .update({
            name: args.name,
            status: "connected",
            paused: false,
            pause_until: null,
            last_error: null,
            last_error_at: null,
            fb_user_id: args.fbUserId,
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
          .insert({ shop_id: args.shopId, type: "messenger", external_id: args.pageId, name: args.name, fb_user_id: args.fbUserId })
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
        .upsert({ channel_id: row.id, ciphertext: args.ciphertext, updated_at: now }, { onConflict: "channel_id" });
      if (secret.error) {
        // A channel without a token is useless: undo the row we just made.
        if (!args.reuseId) await sb.from("channels").delete().eq("id", row.id);
        fail("Could not save the channel token", secret.error);
      }
      return toChannel(row);
    },

    async updateChannelSettings(channelId: string, shopId: string, patch: ChannelSettingsPatch): Promise<ChannelRecord | null> {
      const { data, error } = await sb
        .from("channels")
        .update(patch)
        .eq("id", channelId)
        .eq("shop_id", shopId)
        .neq("status", "disconnected")
        .select(CHANNEL_COLUMNS)
        .maybeSingle();
      if (error) fail("Could not save the settings", error);
      return data ? toChannel(data) : null;
    },

    async disconnectChannel(channelId: string): Promise<void> {
      const now = new Date().toISOString();
      const secret = await sb.from("channel_secrets").delete().eq("channel_id", channelId);
      if (secret.error) fail("Could not delete the channel token", secret.error);
      const channel = await sb
        .from("channels")
        .update({
          status: "disconnected",
          disconnected_at: now,
          paused: false,
          pause_until: null,
          last_error: null,
          last_error_at: null,
          fb_user_id: null,
        })
        .eq("id", channelId);
      if (channel.error) fail("Could not disconnect the channel", channel.error);
      // Messages that were waiting are never read.
      const events = await sb
        .from("channel_events")
        .update({ status: "skipped", text: null, claim_token: null, last_error: "disconnected", processed_at: now })
        .eq("channel_id", channelId)
        .in("status", ["pending", "processing"]);
      if (events.error) fail("Could not drop the waiting messages", events.error);
    },

    async listChannelsByFbUser(fbUserId: string): Promise<ChannelRecord[]> {
      const { data, error } = await sb.from("channels").select(CHANNEL_COLUMNS).eq("fb_user_id", fbUserId).neq("status", "disconnected");
      if (error) fail("Could not list channels", error);
      // deno-lint-ignore no-explicit-any
      return ((data ?? []) as any[]).map(toChannel);
    },

    async recordDeletionRequest(args): Promise<void> {
      const { error } = await sb
        .from("meta_deletion_requests")
        .insert({ code: args.code, kind: args.kind, channels_removed: args.channelsRemoved });
      if (error) fail("Could not record the deletion request", error);
    },

    async getDeletionRequest(code: string) {
      const { data, error } = await sb
        .from("meta_deletion_requests")
        .select("kind, channels_removed, created_at")
        .eq("code", code)
        .maybeSingle();
      if (error) fail("Could not read the deletion request", error);
      return data ? { kind: data.kind, channelsRemoved: Number(data.channels_removed), createdAt: data.created_at } : null;
    },
  };
}
