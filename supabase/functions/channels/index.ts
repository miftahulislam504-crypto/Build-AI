// The owner's controls for connected channels. Needs a signed-in owner; every action is checked
// against the owner's own shop.
//
// POST {action: "facebook_start"}                              -> {ok, state_id, login_url, expires_in}
// POST {action: "facebook_status", state_id}                   -> {status: waiting|ready|error|expired, pages?, error?}
// POST {action: "connect_page", state_id, page_id}             -> {ok, channel_id, name} | {ok: false, error}
// POST {action: "update_settings", channel_id, pause?, schedule?, silence_minutes?, reminder_delay_minutes?}
// POST {action: "whatsapp_start"}                              -> {ok, state_id, connect_url, expires_in}
// POST {action: "whatsapp_status", state_id}                   -> {status: waiting|ready|error|expired, channel_id?, name?, error?}
// POST {action: "whatsapp_info", channel_id, refresh?: true}   -> {ok, name_status, display_phone, mode, used, usable, free_limit, ...}
// POST {action: "update_settings", channel_id, wa_mode?: "ads_only" | "ads_and_direct", ...}
// POST {action: "disconnect", channel_id}                      -> {ok, unsubscribed}
// POST {action: "block" | "unblock", conversation_id}          -> {ok}
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { parseSettingsPatch } from "../_shared/channels/controls.ts";
import {
  type ConnectDeps,
  connectPage,
  disconnectChannelFlow,
  getLoginStatus,
  startFacebookLogin,
} from "../_shared/channels/connect.ts";
import { missingMetaSettings } from "../_shared/channels/config.ts";
import { directAllowed, directRemaining, usableAllowance, utcMonth } from "../_shared/whatsapp/gate.ts";
import {
  disconnectWhatsAppChannel,
  getWhatsAppSignupStatus,
  refreshWhatsAppInfo,
  startWhatsAppSignup,
  type WaConnectDeps,
} from "../_shared/whatsapp/connect.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { authenticateOwner, CORS, json, UUID } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const auth = await authenticateOwner(sb, req);
  if (!auth.ok) return auth.response;
  const { shopId } = auth;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Send a JSON body." });
  }

  const runtime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  const str = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : "");

  // Everything the WhatsApp actions need, or the answer to give when the server is not set up for it.
  function whatsAppDeps(): { ok: true; deps: WaConnectDeps } | { ok: false; response: Record<string, unknown> } {
    if (!runtime.meta || !runtime.whatsapp) {
      const missing = missingMetaSettings(env);
      console.error("channels: Meta settings missing:", missing.join(", "));
      return { ok: false, response: { ok: false, error: "WhatsApp is not set up on the server yet.", missing } };
    }
    if (!runtime.signup) {
      return { ok: false, response: { ok: false, error: "WhatsApp signup is not set up on the server yet (META_WA_CONFIG_ID).", missing: ["META_WA_CONFIG_ID"] } };
    }
    return {
      ok: true,
      deps: {
        channels: runtime.channels,
        wa: runtime.wa,
        api: runtime.whatsapp,
        meta: runtime.meta,
        signup: runtime.signup,
        encrypt: runtime.encrypt,
        getToken: runtime.getToken,
        now: () => new Date(),
        pageUrl: `${(env("APP_URL") ?? "").replace(/\/+$/, "")}/wa-connect.html`,
        apiUrl: `${supabaseUrl!.replace(/\/+$/, "")}/functions/v1/whatsapp-connect`,
        log: (message) => console.error(message),
      },
    };
  }

  try {
    switch (body.action) {
      case "update_settings": {
        const channelId = str("channel_id");
        if (!UUID.test(channelId)) return json(400, { error: "Bad channel id." });
        const patch = parseSettingsPatch(body, new Date());
        if (!patch.ok) return json(200, { ok: false, error: patch.error });
        if (patch.value.wa_mode === "ads_and_direct") {
          // Direct chats cost free-allowance messages. Refuse when the month's allowance is used up.
          const target = await runtime.channels.getChannel(channelId);
          if (!target || target.shopId !== shopId || target.type !== "whatsapp") {
            return json(200, { ok: false, error: "This is not a WhatsApp number of your shop." });
          }
          const usage = await runtime.wa.getUsage(channelId, utcMonth(new Date()));
          if (!directAllowed(usage, runtime.waConfig)) {
            return json(200, {
              ok: false,
              error: "This month's free WhatsApp messages are used up. Direct chats can be turned on again next month.",
            });
          }
        }
        if (patch.value.wa_mode !== undefined) {
          const target = await runtime.channels.getChannel(channelId);
          if (!target || target.shopId !== shopId || target.type !== "whatsapp") {
            return json(200, { ok: false, error: "This is not a WhatsApp number of your shop." });
          }
        }
        const updated = await runtime.channels.updateChannelSettings(channelId, shopId, patch.value);
        return updated ? json(200, { ok: true }) : json(200, { ok: false, error: "This channel is not connected." });
      }

      case "block":
      case "unblock": {
        const conversationId = str("conversation_id");
        if (!UUID.test(conversationId)) return json(400, { error: "Bad conversation id." });
        const done = await runtime.channels.setBlocked(shopId, conversationId, body.action === "block");
        return done ? json(200, { ok: true }) : json(200, { ok: false, error: "Customer not found." });
      }

      case "whatsapp_start":
      case "whatsapp_status":
      case "whatsapp_info": {
        const waDeps = whatsAppDeps();
        if (!waDeps.ok) return json(200, waDeps.response);
        const deps = waDeps.deps;

        if (body.action === "whatsapp_start") {
          const started = await startWhatsAppSignup(deps, shopId);
          return json(200, started.ok ? { ok: true, state_id: started.stateId, connect_url: started.connectUrl, expires_in: started.expiresInSeconds } : started);
        }
        if (body.action === "whatsapp_status") {
          const stateId = str("state_id");
          if (!UUID.test(stateId)) return json(400, { error: "Bad signup id." });
          const status = await getWhatsAppSignupStatus(deps, shopId, stateId);
          return json(200, status.status === "ready" ? { status: "ready", channel_id: status.channelId, name: status.name } : status);
        }

        const channelId = str("channel_id");
        if (!UUID.test(channelId)) return json(400, { error: "Bad channel id." });
        let channel = await runtime.channels.getChannel(channelId);
        if (!channel || channel.shopId !== shopId || channel.type !== "whatsapp") return json(200, { ok: false, error: "Channel not found." });
        if (body.refresh === true) {
          const refreshed = await refreshWhatsAppInfo(deps, channel);
          if (!refreshed.ok) return json(200, refreshed);
          channel = (await runtime.channels.getChannel(channelId)) ?? channel;
        }
        const usage = await runtime.wa.getUsage(channelId, utcMonth(new Date()));
        return json(200, {
          ok: true,
          name_status: channel.nameStatus ?? null,
          display_phone: channel.displayPhone ?? null,
          mode: channel.waMode ?? "ads_only",
          coexistence: channel.waCoexistence === true,
          month: usage.month,
          used: usage.serviceSent,
          billed_seen: usage.billedSeen,
          usable: usableAllowance(runtime.waConfig),
          remaining: directRemaining(usage, runtime.waConfig),
          free_limit: runtime.waConfig.freeServiceMessages,
        });
      }

      case "facebook_start":
      case "facebook_status":
      case "connect_page":
      case "disconnect": {
        if (!runtime.meta) {
          const missing = missingMetaSettings(env);
          console.error("channels: Meta settings missing:", missing.join(", "));
          return json(200, { ok: false, error: "Facebook is not set up on the server yet.", missing });
        }
        const deps: ConnectDeps = {
          channels: runtime.channels,
          meta: runtime.meta,
          fetchFn: runtime.fetchFn,
          encrypt: runtime.encrypt,
          decrypt: runtime.decrypt,
          getToken: runtime.getToken,
          now: () => new Date(),
          redirectUri: env("FACEBOOK_REDIRECT_URI") ?? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/facebook-callback`,
          log: (message) => console.error(message),
        };

        if (body.action === "facebook_start") {
          const started = await startFacebookLogin(deps, shopId);
          if (!started.ok) return json(200, started);
          return json(200, { ok: true, state_id: started.stateId, login_url: started.loginUrl, expires_in: started.expiresInSeconds });
        }

        if (body.action === "facebook_status") {
          const stateId = str("state_id");
          if (!UUID.test(stateId)) return json(400, { error: "Bad login id." });
          return json(200, await getLoginStatus(deps, shopId, stateId));
        }

        if (body.action === "connect_page") {
          const stateId = str("state_id");
          const pageId = str("page_id");
          if (!UUID.test(stateId) || !/^\d{1,40}$/.test(pageId)) return json(400, { error: "Bad request." });
          const result = await connectPage(deps, shopId, stateId, pageId);
          return json(200, result.ok ? { ok: true, channel_id: result.channelId, name: result.name } : result);
        }

        const channelId = str("channel_id");
        if (!UUID.test(channelId)) return json(400, { error: "Bad channel id." });
        const channel = await runtime.channels.getChannel(channelId);
        if (!channel || channel.shopId !== shopId) return json(200, { ok: false, error: "Channel not found." });
        if (channel.type === "whatsapp") {
          const waDeps = whatsAppDeps();
          if (!waDeps.ok) return json(200, waDeps.response);
          return json(200, { ok: true, ...(await disconnectWhatsAppChannel(waDeps.deps, channel)) });
        }
        const { unsubscribed } = await disconnectChannelFlow(deps, channel);
        return json(200, { ok: true, unsubscribed });
      }

      default:
        return json(400, { error: "Unknown action." });
    }
  } catch (error) {
    console.error("channels failed", safeError(error));
    return json(500, { error: "Something went wrong. Try again." });
  }
});
