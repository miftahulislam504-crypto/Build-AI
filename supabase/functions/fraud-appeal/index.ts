// The customer's appeal against the network's record of their own number (Phase 8 follow-up).
// Public: no sign-in. A customer proves the number is theirs with an SMS code. Nothing here can tell a
// caller whether the network knows a number: the answer to "send me a code" is the same either way.
//
// POST {action: "send_code", phone}                            -> {ok: true} | {ok: false, code, error}
// POST {action: "submit", phone, code, message, contact?}      -> {ok: true} | {ok: false, code, error}
//
// Needs the SMS gateway secrets (SMS_GATEWAY_URL, SMS_GATEWAY_BODY, ...); without them it answers
// "not_available". The phone number and the code are never stored in plain or logged.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { startCustomerAppeal, submitCustomerAppeal } from "../_shared/fraud/customer_appeal.ts";
import { createSupabaseFraudDb } from "../_shared/fraud/db.ts";
import { createSmsSender, smsConfigFromEnv } from "../_shared/fraud/sms.ts";
import { CORS, json } from "../_shared/http.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { ok: false, code: "error", error: "Use POST." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, code: "error", error: "Server is not configured." });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, code: "error", error: "Send a JSON body." });
  }

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const db = createSupabaseFraudDb(sb);
  const action = typeof body["action"] === "string" ? (body["action"] as string) : "";

  if (action === "send_code") {
    const config = smsConfigFromEnv((name) => Deno.env.get(name));
    const sms = config ? createSmsSender(config) : null;
    const { answer, deliver } = await startCustomerAppeal({ db, sms }, body["phone"]);
    // The SMS goes out after the answer, so the answer takes the same time whether or not a code was made.
    if (deliver) {
      const sending = deliver().catch(() => console.error("fraud appeal: the SMS could not be sent"));
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime) EdgeRuntime.waitUntil(sending);
      else await sending;
    }
    return json(200, answer);
  }

  if (action === "submit") {
    const answer = await submitCustomerAppeal(db, { phone: body["phone"], code: body["code"], message: body["message"], contact: body["contact"] });
    return json(200, answer);
  }

  return json(400, { ok: false, code: "error", error: "Unknown action." });
});
