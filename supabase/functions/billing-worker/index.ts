// Ends the plans that ran out and sends the plan reminder emails. Called by the database cron every hour
// (see supabase/optional/billing_cron.sql). Only the service role key may call it. (Plans also end through
// the pg_cron job billing-expire-plans, which needs no URL; this worker adds the emails.)
import { createClient } from "npm:@supabase/supabase-js@2";
import { safeEqual } from "../_shared/channels/crypto.ts";
import { createBillingRuntime } from "../_shared/billing/runtime.ts";
import { runBillingWorker } from "../_shared/billing/worker.ts";
import { json } from "../_shared/http.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!safeEqual(token, serviceKey)) return json(401, { error: "Not allowed." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const deps = createBillingRuntime(env, sb, (url, init) => fetch(url, init));
  try {
    return json(200, { ok: true, ...(await runBillingWorker(deps)) });
  } catch (error) {
    console.error("billing-worker failed", error instanceof Error ? error.message.slice(0, 200) : "error");
    return json(500, { error: "Run failed." });
  }
});
