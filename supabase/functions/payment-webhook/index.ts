// Receives the bKash "You have received Tk ..." text message that the operator's phone forwards (an SMS
// forwarding app that can call a URL). No Supabase login: the shared secret BILLING_WEBHOOK_SECRET is the
// permission. Send it in the x-billing-secret header or as a Bearer token. A ?secret= in the URL works only when
// BILLING_ALLOW_URL_SECRET is on (for a forwarding app that cannot set a header), because URLs end up in logs.
//
// The body can be JSON ({"text": "..."} or {"trx_id", "amount", "sender"}), a form, or the plain message.
// A message that is not a bKash receipt is answered with 200 and ignored, so the app does not retry it.
// Whether a match approves the payment by itself is the auto_approve setting in billing_settings.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { notifyPaymentDecision } from "../_shared/billing/notify.ts";
import { createBillingRuntime } from "../_shared/billing/runtime.ts";
import { handleReceiptWebhook, pickWebhookSecret } from "../_shared/billing/webhook.ts";
import { json } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";
import { noteSecurityEvent } from "../_shared/ops/security_events.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { ok: false, error: "Use POST." });

  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, error: "Server is not configured." });

  const url = new URL(req.url);
  const providedSecret = pickWebhookSecret({
    header: req.headers.get("x-billing-secret"),
    authorization: req.headers.get("authorization"),
    urlSecret: url.searchParams.get("secret"),
    allowUrlSecret: ["1", "true", "yes"].includes((env("BILLING_ALLOW_URL_SECRET") ?? "").trim().toLowerCase()),
  });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const deps = createBillingRuntime(env, sb, (u, init) => fetch(u, init));

  try {
    const result = await handleReceiptWebhook(
      { db: deps.db, secret: env("BILLING_WEBHOOK_SECRET") ?? null, notify: (id) => notifyPaymentDecision(deps, id) },
      { providedSecret, contentType: req.headers.get("content-type") ?? "", bodyText: await req.text() },
    );
    if (result.status === 401) noteSecurityEvent(sb, "bad_signature", "payment-webhook");
    return json(result.status, result.body);
  } catch (error) {
    console.error("payment-webhook failed:", safeError(error));
    return json(500, { ok: false, error: "Could not store the message." });
  }
});
