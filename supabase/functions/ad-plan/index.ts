// The Ad Plan Generator (Phase 10). Signed-in owners only.
//
// POST {action: "status"}   -> {ok, configured, credits: {used, limit, left}, limits, pack}
// POST {action: "start", goal, language, category, product: {type: "item", item_id}
//                                                        | {type: "manual", name, about, price},
//        notes, area: {divisions: [...], districts}, budget: {mode, amount, days}}
//   -> {ok: true, id, status: "running", credits}   (the plan is written after this answer)
//    | {ok: false, code, error, credits?}
//
// The plan is written by a background job (EdgeRuntime.waitUntil). The app reads the plan's row from
// ad_plans (row level security: the owner's own) until its status is "done" or "failed".
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { emailConfigFromEnv } from "../_shared/ai/notify.ts";
import { GeminiProvider, geminiConfigFromEnv } from "../_shared/ai/gemini.ts";
import { meteredLlm, supabaseUsageSink } from "../_shared/ai/metering.ts";
import { adPlanGeminiConfig, adPlanLimits } from "../_shared/adplan/config.ts";
import { createSupabaseAdPlanDb } from "../_shared/adplan/db.ts";
import { notifyAdPlan } from "../_shared/adplan/notify.ts";
import { start, status } from "../_shared/adplan/service.ts";
import { authenticateOwner, CORS, json } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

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

  const get = (name: string) => Deno.env.get(name);
  const limits = adPlanLimits(get);
  const gemini = adPlanGeminiConfig(geminiConfigFromEnv(get), get);
  const db = createSupabaseAdPlanDb(sb);
  const deps = {
    db,
    // One model call may take a long time with deep reasoning; it is cut off after callTimeoutMs.
    llm: gemini
      ? meteredLlm(
          new GeminiProvider(gemini, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(limits.callTimeoutMs) })),
          supabaseUsageSink(sb),
          "ad_plan",
          auth.shopId,
        )
      : null,
    now: () => new Date(),
    maxOutputTokens: limits.maxOutputTokens,
    budgetMs: limits.budgetMs,
    notify: (event: { shopId: string; title: string; ok: boolean }) =>
      notifyAdPlan(
        {
          db,
          email: emailConfigFromEnv(get),
          fetchFn: (url, init) => fetch(url, init),
          getOwnerEmail: async (ownerId: string) => {
            const { data } = await sb.auth.admin.getUserById(ownerId);
            return data?.user?.email ?? null;
          },
        },
        event,
      ),
  };

  try {
    if (body["action"] === "status") return json(200, await status(deps, auth.shopId));
    if (body["action"] === "start") {
      const outcome = await start(deps, auth.shopId, body);
      if (outcome.job) {
        // The job runs after the answer. Without EdgeRuntime (local run) it is awaited.
        const runtime = (globalThis as { EdgeRuntime?: { waitUntil(promise: Promise<unknown>): void } }).EdgeRuntime;
        const running = outcome.job();
        if (runtime) runtime.waitUntil(running);
        else await running;
      }
      return json(200, outcome.answer);
    }
    return json(400, { ok: false, error: "Unknown action." });
  } catch (error) {
    console.error("ad-plan failed:", safeError(error));
    return json(500, { ok: false, error: "That did not work. Please try again." });
  }
});
