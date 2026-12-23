// The safety net, called by the database cron every minute (see supabase/optional/messenger_cron.sql).
//  - answers messages that were left waiting (a worker stopped, or the conversation was busy for long)
//  - sends the owner's optional reminders for half-finished orders
//  - removes expired Facebook logins and old finished events
// Only the service role key may call it.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { safeEqual } from "../_shared/channels/crypto.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { runSweep } from "../_shared/channels/worker.ts";
import { json } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!safeEqual(token, serviceKey)) return json(401, { error: "Not allowed." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const runtime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  const deps = runtime.workerDeps();
  if (!deps) return json(200, { ok: false, note: "Meta settings or GEMINI_API_KEY are missing." });

  try {
    return json(200, { ok: true, ...(await runSweep(deps)) });
  } catch (error) {
    console.error("channel-worker failed", safeError(error));
    return json(500, { error: "Sweep failed." });
  }
});
