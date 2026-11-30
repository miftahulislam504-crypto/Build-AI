// The billing page's server side (Phase 11). Signed-in owners only; the page is billing.html on the website,
// the app has no way to buy.
//
// POST {action: "overview"}
//   -> {ok, enabled, bkash: {number, kind, instructions} | null, periodDays, graceDays,
//       shop: {name, plan, expiresAt, stopsAt, state, aiState, extraMessages}, plans, packs, payments}
// POST {action: "submit", kind: "plan" | "message_pack", productId, trxId, senderPhone}
//   -> {ok: true, paymentId, status: "pending" | "approved", note, message} | {ok: false, error, message}
//
// The owner never sends a price: the amount comes from the plans and message_packs tables.
import { createClient } from "npm:@supabase/supabase-js@2";
import { createBillingRuntime } from "../_shared/billing/runtime.ts";
import { notifyPaymentDecision } from "../_shared/billing/notify.ts";
import { getOverview, submitPayment } from "../_shared/billing/service.ts";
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

  const deps = createBillingRuntime((name) => Deno.env.get(name), sb, (url, init) => fetch(url, init));
  try {
    if (body["action"] === "overview") {
      const overview = await getOverview(deps.db, auth.shopId, new Date());
      if (!overview) return json(404, { ok: false, error: "Shop not found." });
      return json(200, { ok: true, ...overview });
    }
    if (body["action"] === "submit") {
      const result = await submitPayment(deps.db, auth.shopId, {
        kind: body["kind"],
        productId: body["productId"],
        trxId: body["trxId"],
        senderPhone: body["senderPhone"],
      });
      // An automatic match approves at once; tell the owner by email too.
      if (result.ok && result.status === "approved") await notifyPaymentDecision(deps, result.paymentId);
      return json(result.ok ? 200 : 400, result);
    }
    return json(400, { ok: false, error: "Unknown action." });
  } catch (error) {
    console.error("billing failed:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
    return json(500, { ok: false, error: "That did not work. Please try again." });
  }
});
