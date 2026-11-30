// Receives the bKash "You have received Tk ..." text message that the operator's phone forwards (an SMS
// forwarding app that can call a URL). No Supabase login: the shared secret BILLING_WEBHOOK_SECRET is the
// permission. Send it in the x-billing-secret header, as a Bearer token, or as ?secret= in the URL.
//
// The body can be JSON ({"text": "..."} or {"trx_id", "amount", "sender"}), a form, or the plain message.
// A message that is not a bKash receipt is answered with 200 and ignored, so the app does not retry it.
// Whether a match approves the payment by itself is the auto_approve setting in billing_settings.
import { createClient } from "npm:@supabase/supabase-js@2";
import { notifyPaymentDecision } from "../_shared/billing/notify.ts";
import { createBillingRuntime } from "../_shared/billing/runtime.ts";
import { handleReceiptWebhook } from "../_shared/billing/webhook.ts";
import { json } from "../_shared/http.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { ok: false, error: "Use POST." });

  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, error: "Server is not configured." });

  const url = new URL(req.url);
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const providedSecret = req.headers.get("x-billing-secret") || url.searchParams.get("secret") || bearer || null;

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const deps = createBillingRuntime(env, sb, (u, init) => fetch(u, init));

  try {
    const result = await handleReceiptWebhook(
      { db: deps.db, secret: env("BILLING_WEBHOOK_SECRET") ?? null, notify: (id) => notifyPaymentDecision(deps, id) },
      { providedSecret, contentType: req.headers.get("content-type") ?? "", bodyText: await req.text() },
    );
    return json(result.status, result.body);
  } catch (error) {
    console.error("payment-webhook failed:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
    return json(500, { ok: false, error: "Could not store the message." });
  }
});
