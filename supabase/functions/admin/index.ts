// The Admin screens' server side (M15, Phase 11). Only users listed in the admins table may call it.
// One endpoint, many actions: POST {action: "...", ...}. The actions and their checks are in
// _shared/admin/service.ts. Every change is written to admin_log.
import { createClient } from "npm:@supabase/supabase-js@2";
import { authenticateAdmin } from "../_shared/admin/auth.ts";
import { createSupabaseAdminDb } from "../_shared/admin/db.ts";
import { handleAdmin } from "../_shared/admin/service.ts";
import { createBillingRuntime } from "../_shared/billing/runtime.ts";
import { notifyPaymentDecision } from "../_shared/billing/notify.ts";
import { CORS, json } from "../_shared/http.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { ok: false, error: "Use POST." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const auth = await authenticateAdmin(sb, req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, error: "Send a JSON body." });
  }

  const runtime = createBillingRuntime((name) => Deno.env.get(name), sb, (url, init) => fetch(url, init));
  try {
    const result = await handleAdmin(
      {
        admin: createSupabaseAdminDb(sb, runtime.db),
        billing: runtime.db,
        notify: (paymentId) => notifyPaymentDecision(runtime, paymentId),
      },
      auth.userId,
      body,
    );
    return json(result.status, result.body);
  } catch (error) {
    console.error("admin failed:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
    return json(500, { ok: false, error: "That did not work. Please try again." });
  }
});
