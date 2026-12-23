// The in-app test chat. The owner talks to their own AI agent as if they were a customer, without
// Facebook or WhatsApp. It runs the same pipeline the real channels will use.
//
// POST {action: "send", conversation_id?: string, message: string}
//   -> {conversation_id, status, reply, reason, order_placed, order_id, owner_questions, tools,
//       guard_failures, usage, model}
// POST {action: "test_email"}
//   -> {sent: boolean, note?: string}   sends a test alert email to the signed-in owner
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { runTurn } from "../_shared/ai/pipeline.ts";
import { createRuntime } from "../_shared/ai/runtime.ts";
import { notifyOwnerLimitReached, notifyOwnerAboutQuestions, sendEmail } from "../_shared/ai/notify.ts";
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

  const runtime = createRuntime((name) => Deno.env.get(name), sb, (url, init) => fetch(url, init));

  try {
    if (body.action === "test_email") {
      const to = userData.user.email;
      if (!to) return json(200, { sent: false, note: "Your account has no email address." });
      const result = await sendEmail(
        runtime.email,
        {
          to,
          subject: "EZ Sales AI: test alert",
          text: "This is a test alert from EZ Sales AI. When the app is closed, questions from your AI agent will arrive like this.",
        },
        (url, init) => fetch(url, init),
      );
      return json(200, { sent: result.sent, note: result.error ?? null });
    }

    if (body.action !== "send") return json(400, { error: "Unknown action." });

    if (!runtime.llm) {
      return json(200, { status: "not_configured", note: "GEMINI_API_KEY is not set on the server." });
    }
    const message = typeof body.message === "string" ? body.message : "";

    // Find or create the test conversation. It must belong to this shop and be a test chat.
    let conversationId = typeof body.conversation_id === "string" ? body.conversation_id : "";
    if (conversationId) {
      if (!UUID.test(conversationId)) return json(400, { error: "Bad conversation id." });
      const existing = await runtime.db.getConversation(conversationId);
      if (!existing || existing.shopId !== shopId || existing.channel !== "playground") {
        return json(404, { error: "Conversation not found." });
      }
    } else {
      const created = await runtime.db.createConversation({ shopId, channel: "playground", customerRef: null });
      conversationId = created.id;
    }

    const result = await runTurn(
      {
        db: runtime.db,
        llm: runtime.llm,
        embed: runtime.embed,
        now: () => new Date(),
        config: runtime.config,
        onOwnerQuestions: (shop, questions) => notifyOwnerAboutQuestions(runtime.notifyDeps, shop, questions).then(() => {}),
        onLimitReached: (shop) => notifyOwnerLimitReached(runtime.notifyDeps, shop).then(() => {}),
      },
      { shopId, conversationId, text: message },
    );

    return json(200, {
      conversation_id: conversationId,
      status: result.status,
      reply: result.reply,
      reason: result.reason ?? null,
      order_placed: result.orderPlaced,
      order_id: result.orderId,
      owner_questions: result.ownerQuestionCount,
      tools: result.tools,
      guard_failures: result.guardFailures,
      usage: {
        input_tokens: result.usage.inputTokens,
        output_tokens: result.usage.outputTokens,
        llm_calls: result.usage.llmCalls,
      },
      model: runtime.llm.model,
    });
  } catch (error) {
    console.error("ai-playground failed", safeError(error));
    return json(500, { error: "The AI could not answer right now. Try again." });
  }
});
