// Follows the parcels that are on their way, called by the database cron every 15 minutes
// (see supabase/optional/courier_cron.sql). For each active parcel that was not checked for a while it
// asks the courier for the status, updates the order, and emails the owner when something needs a look.
// Only the service role key may call it.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { safeEqual } from "../_shared/channels/crypto.ts";
import { runCourierSweep } from "../_shared/couriers/service.ts";
import { createCourierRuntime } from "../_shared/couriers/runtime.ts";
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
  const deps = createCourierRuntime(env, sb, (url, init) => fetch(url, init));
  if (!deps) return json(200, { ok: false, note: "TOKEN_ENCRYPTION_KEY is missing." });

  try {
    return json(200, { ok: true, ...(await runCourierSweep(deps)) });
  } catch (error) {
    console.error("courier-worker failed", safeError(error));
    return json(500, { error: "Sweep failed." });
  }
});
