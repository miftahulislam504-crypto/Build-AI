// The owner's fraud check (Phase 8). Needs a signed-in owner. The network itself is only ever read
// through database functions, and an answer is numbers and a flag: never a name, an address, an
// order, or which shop reported.
//
// POST {action: "status"}                                  -> {ok, lookups_left, lookups_limit}
// POST {action: "check", phone}                            -> {ok, check: {phone, delivered, cancelled,
//                                                              returned, flagged, level, lookups_left, lookups_limit}}
// POST {action: "appeal", phone, message, contact?}        -> {ok}
//
// A manual check uses one of the shop's daily lookups. The AI agent checks every order by itself and
// does not use them. A refusal is {ok: false, error: "text for the owner"}.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { createSupabaseFraudDb } from "../_shared/fraud/db.ts";
import { checkPhoneForOwner, lookupsLeft, submitAppeal } from "../_shared/fraud/service.ts";
import { authenticateOwner, CORS, json } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const auth = await authenticateOwner(sb, req);
  if (!auth.ok) return auth.response;
  const { shopId } = auth;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Send a JSON body." });
  }

  const db = createSupabaseFraudDb(sb);
  const action = typeof body["action"] === "string" ? (body["action"] as string) : "";

  try {
    switch (action) {
      case "status": {
        const left = await lookupsLeft(db, shopId);
        return json(200, { ok: true, lookups_left: left.left, lookups_limit: left.limit });
      }

      case "check": {
        const answer = await checkPhoneForOwner(db, shopId, body["phone"]);
        return json(200, answer.ok ? { ok: true, check: answer.check } : { ok: false, error: answer.error });
      }

      case "appeal": {
        const answer = await submitAppeal(db, shopId, { phone: body["phone"], message: body["message"], contact: body["contact"] });
        return json(200, answer.ok ? { ok: true } : { ok: false, error: answer.error });
      }

      default:
        return json(400, { error: "Unknown action." });
    }
  } catch (error) {
    // The message may name a database function; it never contains a phone number or a hash.
    console.error("fraud:", safeError(error));
    return json(200, { ok: false, error: "That did not work. Try again in a moment." });
  }
});
