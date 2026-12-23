// Owner loop: the owner answers (or dismisses) a question the AI could not answer.
//
// POST {action: "answer", question_id, answer, remember?: boolean}
//   -> {status: "answered" | "expired" | "not_found" | "not_open" | "invalid" | "error", message?, saved?}
// POST {action: "dismiss", question_id}
//   -> {status: "dismissed" | "not_found" | "not_open"}
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { notifyOwnerChannelBroken } from "../_shared/ai/notify.ts";
import { answerOwnerQuestion, dismissOwnerQuestion } from "../_shared/ai/owner_loop.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { deliverToConversation } from "../_shared/channels/worker.ts";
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
  const questionId = typeof body.question_id === "string" ? body.question_id : "";
  if (!UUID.test(questionId)) return json(400, { error: "Bad question id." });

  const env = (name: string) => Deno.env.get(name);
  const channelRuntime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  const runtime = channelRuntime.ai;

  try {
    if (body.action === "dismiss") {
      return json(200, await dismissOwnerQuestion(runtime.db, { shopId, questionId }));
    }
    if (body.action !== "answer") return json(400, { error: "Unknown action." });
    if (!runtime.llm) return json(200, { status: "error", reason: "GEMINI_API_KEY is not set on the server." });

    const result = await answerOwnerQuestion(
      {
        db: runtime.db,
        llm: runtime.llm,
        config: runtime.config,
        now: () => new Date(),
        // Real conversations are answered through the channel they came from.
        deliver: channelRuntime.messenger
          ? (conversation, text) =>
            deliverToConversation(
              {
                channels: channelRuntime.channels,
                messenger: channelRuntime.messenger!,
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
            )
          : undefined,
      },
      {
        shopId,
        questionId,
        answer: typeof body.answer === "string" ? body.answer : "",
        remember: body.remember === true,
      },
    );
    return json(200, result);
  } catch (error) {
    console.error("owner-answer failed", safeError(error));
    return json(500, { error: "Could not send the answer. Try again." });
  }
});
