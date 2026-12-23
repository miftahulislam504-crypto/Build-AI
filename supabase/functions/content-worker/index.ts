// Writes the day's sample product chips, called once a day by the database cron (see
// supabase/optional/content_cron.sql). One model call per category that has no chips for today yet.
// Only the service role key may call it.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { GeminiProvider, geminiConfigFromEnv } from "../_shared/ai/gemini.ts";
import { meteredLlm, supabaseUsageSink } from "../_shared/ai/metering.ts";
import { safeEqual } from "../_shared/channels/crypto.ts";
import { createSupabaseContentDb } from "../_shared/content/db.ts";
import { refreshChips } from "../_shared/content/service.ts";
import { json } from "../_shared/http.ts";
import { withTimeout } from "../_shared/timeouts.ts";
import { safeError } from "../_shared/log.ts";

// R-07: one model call is cut off after this long (milliseconds; the default is 90 seconds).
const CONTENT_LLM_TIMEOUT_MS = Number(Deno.env.get("CONTENT_LLM_TIMEOUT_MS")) || 90_000;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!safeEqual(token, serviceKey)) return json(401, { error: "Not allowed." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const gemini = geminiConfigFromEnv((name) => Deno.env.get(name));
  if (!gemini) return json(200, { ok: false, note: "GEMINI_API_KEY is not set." });

  try {
    const result = await refreshChips({
      db: createSupabaseContentDb(sb),
      llm: meteredLlm(new GeminiProvider(gemini, withTimeout((url, init) => fetch(url, init), CONTENT_LLM_TIMEOUT_MS)), supabaseUsageSink(sb), "chips", null),
      now: () => new Date(),
    });
    return json(200, { ok: true, ...result });
  } catch (error) {
    console.error("content-worker failed:", safeError(error));
    return json(500, { error: "The daily run failed." });
  }
});
