// Where Facebook sends the browser after the owner logs in (the "Valid OAuth Redirect URI").
// It needs no Supabase login, because it is opened by Facebook, not by the app. Its only input is the
// secret "state" the app started the login with. It ends by redirecting to a plain static page.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { handleFacebookCallback } from "../_shared/channels/connect.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { plain } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

const MESSAGES: Record<string, string> = {
  ok: "Facebook is connected. Go back to the EZ Sales AI app and choose your Page.",
  cancelled: "Facebook login was cancelled. Go back to the EZ Sales AI app and try again.",
  no_pages: "No Page was shared. Go back to the EZ Sales AI app, start again and select a Page.",
  expired: "This link has expired. Go back to the EZ Sales AI app and start again.",
  failed: "Facebook could not finish the login. Go back to the EZ Sales AI app and try again.",
};

function finish(appUrl: string, outcome: string): Response {
  if (!appUrl) return plain(200, MESSAGES[outcome] ?? MESSAGES.failed);
  return new Response(null, { status: 302, headers: { Location: `${appUrl}/fb-connected.html?status=${encodeURIComponent(outcome)}` } });
}

Deno.serve(async (req: Request): Promise<Response> => {
  const env = (name: string) => Deno.env.get(name);
  const appUrl = (env("APP_URL") ?? "").replace(/\/+$/, "");
  if (req.method !== "GET") return plain(405, "Use GET.");

  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return finish(appUrl, "failed");

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const runtime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  if (!runtime.meta) {
    console.error("facebook-callback: Meta settings are missing");
    return finish(appUrl, "failed");
  }

  const url = new URL(req.url);
  try {
    const outcome = await handleFacebookCallback(
      {
        channels: runtime.channels,
        meta: runtime.meta,
        fetchFn: runtime.fetchFn,
        encrypt: runtime.encrypt,
        decrypt: runtime.decrypt,
        getToken: runtime.getToken,
        now: () => new Date(),
        redirectUri: env("FACEBOOK_REDIRECT_URI") ?? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/facebook-callback`,
        log: (message) => console.error(message),
      },
      { state: url.searchParams.get("state"), code: url.searchParams.get("code"), error: url.searchParams.get("error") },
    );
    return finish(appUrl, outcome);
  } catch (error) {
    console.error("facebook-callback failed", safeError(error));
    return finish(appUrl, "failed");
  }
});
