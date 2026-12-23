// The two calls the WhatsApp signup page (wa-connect.html) makes. No Supabase login is possible here,
// because the page runs in a browser tab opened from the app. The secret "nonce" in the page address is
// the permission: the app got it from the signed-in owner, it works once and expires after 30 minutes.
//
//   GET  ?n=<nonce>                          -> {ok, app_id, config_id, graph_version, coexistence} (public values only)
//   POST {n, event, code, waba_id, phone_number_id, error_message?} -> {ok: true} | {ok: false, error}
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { type WaConnectDeps, completeWhatsAppSignup, getSignupPageConfig } from "../_shared/whatsapp/connect.ts";
import { safeError } from "../_shared/log.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const NONCE = /^[0-9a-f]{64}$/;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET" && req.method !== "POST") return json(405, { ok: false, error: "Use GET or POST." });

  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, error: "Server is not configured." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const runtime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  if (!runtime.meta || !runtime.whatsapp || !runtime.signup) {
    console.error("whatsapp-connect: Meta settings or META_WA_CONFIG_ID are missing");
    return json(200, { ok: false, error: "WhatsApp is not set up on the server yet." });
  }
  const base = supabaseUrl.replace(/\/+$/, "");
  const deps: WaConnectDeps = {
    channels: runtime.channels,
    wa: runtime.wa,
    api: runtime.whatsapp,
    meta: runtime.meta,
    signup: runtime.signup,
    encrypt: runtime.encrypt,
    getToken: runtime.getToken,
    now: () => new Date(),
    pageUrl: `${(env("APP_URL") ?? "").replace(/\/+$/, "")}/wa-connect.html`,
    apiUrl: `${base}/functions/v1/whatsapp-connect`,
    log: (message) => console.error(message),
  };

  try {
    if (req.method === "GET") {
      const nonce = new URL(req.url).searchParams.get("n") ?? "";
      if (!NONCE.test(nonce)) return json(200, { ok: false, error: "This link is not valid. Go back to the EZ Sales AI app and start again." });
      const config = await getSignupPageConfig(deps, nonce);
      if (!config.ok) return json(200, config);
      return json(200, {
        ok: true,
        app_id: config.appId,
        config_id: config.configId,
        graph_version: config.graphVersion,
        coexistence: config.coexistence,
      });
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return json(400, { ok: false, error: "Send a JSON body." });
    }
    const str = (key: string, max: number) => (typeof body[key] === "string" ? (body[key] as string).slice(0, max) : null);
    const nonce = str("n", 80) ?? "";
    if (!NONCE.test(nonce)) return json(200, { ok: false, error: "This link is not valid. Go back to the EZ Sales AI app and start again." });
    const result = await completeWhatsAppSignup(deps, nonce, {
      event: str("event", 60) ?? "",
      code: str("code", 2000),
      wabaId: str("waba_id", 64),
      phoneNumberId: str("phone_number_id", 64),
      errorMessage: str("error_message", 300),
    });
    return json(200, result);
  } catch (error) {
    console.error("whatsapp-connect failed", safeError(error));
    return json(500, { ok: false, error: "Something went wrong. Go back to the app and try again." });
  }
});
