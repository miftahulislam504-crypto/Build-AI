// The Content Generator (Phase 9). Signed-in owners only.
//
// POST {action: "status"}                       -> {ok, credits: {used, limit, left}, seasons: [...]}
// POST {action: "chips"}                        -> {ok, categories: [{key, name_en, name_bn, source, chips: [{en, bn}]}]}
// POST {action: "generate", kind, language, source: {type: "item", item_id}
//                                                | {type: "manual", name, features, price, notes}
//                                                | {type: "photo", mime, base64, price, notes}}
//   -> {ok: true, id, title, kind, language, versions: [...], seasons, credits, saved}
//    | {ok: false, code, error, credits?}
//
// Finished drafts are read by the app straight from content_history (row level security: the owner's own).
import { createClient } from "npm:@supabase/supabase-js@2";
import { GeminiProvider, geminiConfigFromEnv } from "../_shared/ai/gemini.ts";
import { chips, generate, status } from "../_shared/content/service.ts";
import { createSupabaseContentDb } from "../_shared/content/db.ts";
import { authenticateOwner, CORS, json } from "../_shared/http.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { ok: false, error: "Use POST." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const auth = await authenticateOwner(sb, req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, error: "Send a JSON body." });
  }

  const gemini = geminiConfigFromEnv((name) => Deno.env.get(name));
  const deps = {
    db: createSupabaseContentDb(sb),
    llm: gemini ? new GeminiProvider(gemini, (url, init) => fetch(url, init)) : null,
    now: () => new Date(),
  };

  try {
    if (body["action"] === "status") return json(200, await status(deps, auth.shopId));
    if (body["action"] === "chips") return json(200, await chips(deps));
    if (body["action"] === "generate") return json(200, await generate(deps, auth.shopId, body));
    return json(400, { ok: false, error: "Unknown action." });
  } catch (error) {
    console.error("content failed:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
    return json(500, { ok: false, error: "That did not work. Please try again." });
  }
});
