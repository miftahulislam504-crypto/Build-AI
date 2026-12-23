// Order actions that need the server: writing to the customer of an order.
// (Status changes, edits and manual orders are database functions the app calls directly.)
//
// POST {action: "message_customer", order_id, text}
//   -> {status: "sent" | "not_found" | "invalid" | "no_chat" | "expired" | "error", reason?, phone?}
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { notifyOwnerChannelBroken } from "../_shared/ai/notify.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { deliverToConversation } from "../_shared/channels/worker.ts";
import { sendOrderMessage } from "../_shared/orders/message.ts";
import { safeError } from "../_shared/log.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: "Sign in first." });
  const { data: shopRow } = await sb.from("shops").select("id").eq("owner_id", userData.user.id).maybeSingle();
  if (!shopRow) return json(400, { error: "Create your shop first." });
  const shopId: string = shopRow.id;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Send a JSON body." });
  }
  if (body.action !== "message_customer") return json(400, { error: "Unknown action." });
  const orderId = typeof body.order_id === "string" ? body.order_id : "";
  if (!UUID.test(orderId)) return json(400, { error: "Bad order id." });

  const env = (name: string) => Deno.env.get(name);
  const channelRuntime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  const runtime = channelRuntime.ai;
  const messenger = channelRuntime.messenger;

  try {
    const result = await sendOrderMessage(
      {
        async loadOrder(shop, id) {
          const { data, error } = await sb
            .from("orders")
            .select("id, order_no, conversation_id, customer_phone")
            .eq("id", id)
            .eq("shop_id", shop)
            .maybeSingle();
          if (error) throw new Error(`Could not load the order: ${error.message}`);
          if (!data) return null;
          return {
            id: data.id,
            orderNo: Number(data.order_no),
            conversationId: data.conversation_id ?? null,
            customerPhone: data.customer_phone ?? null,
          };
        },
        async loadChat(conversationId) {
          const conversation = await runtime.db.getConversation(conversationId);
          if (!conversation) return null;
          return {
            id: conversation.id,
            channel: conversation.channel,
            lastCustomerMsgAt: conversation.lastCustomerMsgAt,
          };
        },
        async deliver(conversationId, text) {
          if (!messenger) throw new Error("Messenger and WhatsApp are not set up on the server yet.");
          const conversation = await runtime.db.getConversation(conversationId);
          if (!conversation) throw new Error("The chat was not found.");
          await deliverToConversation(
            {
              channels: channelRuntime.channels,
              messenger,
              getToken: channelRuntime.getToken,
              whatsapp: channelRuntime.whatsapp
                ? { api: channelRuntime.whatsapp, db: channelRuntime.wa, config: channelRuntime.waConfig, notify: channelRuntime.waNotify }
                : undefined,
              onChannelBroken: async (channel) => {
                const shop = await runtime.db.getShop(channel.shopId);
                if (shop) await notifyOwnerChannelBroken(runtime.notifyDeps, shop, channel.name);
              },
            },
            conversation,
            text,
          );
        },
        async record({ shopId: shop, order, chat, text }) {
          await runtime.db.addMessage({
            conversationId: chat.id,
            shopId: shop,
            role: "owner",
            text,
            meta: { via: "order_message", order_id: order.id },
          });
          await sb.from("order_events").insert({
            order_id: order.id,
            shop_id: shop,
            kind: "message",
            note: text.slice(0, 1000),
          });
          // The owner is now talking to this customer, so the AI keeps quiet for the Page's silence time.
          const conversation = await runtime.db.getConversation(chat.id);
          if (conversation && conversation.channelId) {
            const channel = await channelRuntime.channels.getChannel(conversation.channelId);
            if (channel && channel.silenceMinutes > 0) {
              await channelRuntime.channels.setSilentUntil(
                chat.id,
                new Date(Date.now() + channel.silenceMinutes * 60_000).toISOString(),
              );
            }
          }
        },
        now: () => new Date(),
        replyWindowHours: runtime.config.replyWindowHours,
      },
      { shopId, orderId, text: typeof body.text === "string" ? body.text : "" },
    );
    return json(200, result);
  } catch (error) {
    console.error("order-actions failed", safeError(error));
    return json(500, { error: "Could not send the message. Try again." });
  }
});
