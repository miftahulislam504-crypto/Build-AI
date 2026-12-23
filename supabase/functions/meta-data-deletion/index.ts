// Meta's "Data Deletion Request Callback" and "Deauthorize Callback".
//
//   POST (form field signed_request)  -> disconnects every Page that Facebook user connected, answers
//                                        {url, confirmation_code} as Meta requires
//   POST ?kind=deauthorize            -> same, for the Deauthorize Callback URL (answers {ok: true})
//   GET  ?code=...                    -> the status address Meta shows to the person (plain text)
//
// Set the callback URLs in the Meta app dashboard (docs/META_SETUP.md). The signature is checked
// with the app secret, so only Meta can trigger a deletion.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { handleDataDeletion } from "../_shared/channels/connect.ts";
import { parseSignedRequest } from "../_shared/channels/crypto.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { json, plain } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return plain(500, "Server is not configured.");

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const runtime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  const url = new URL(req.url);

  if (req.method === "GET") {
    const code = url.searchParams.get("code") ?? "";
    if (!/^[0-9a-f]{24}$/.test(code)) return plain(404, "Request not found.");
    const found = await runtime.channels.getDeletionRequest(code);
    if (!found) return plain(404, "Request not found.");
    return plain(
      200,
      `EZ Sales AI data deletion request ${code}\nReceived: ${found.createdAt}\nStatus: completed\nFacebook connections removed: ${found.channelsRemoved}\n` +
        "The Page connection and its access token were deleted. Messages are deleted when the shop owner deletes the shop or after the retention period.",
    );
  }
  if (req.method !== "POST") return plain(405, "Use GET or POST.");
  if (!runtime.meta) return plain(500, "Server is not configured.");

  let signed = "";
  try {
    signed = String((await req.formData()).get("signed_request") ?? "");
  } catch {
    return plain(400, "Send signed_request.");
  }
  const payload = await parseSignedRequest(signed, runtime.meta.appSecret);
  const userId = payload && typeof payload.user_id === "string" ? payload.user_id : "";
  if (!userId) return plain(400, "Bad signed_request.");

  const kind = url.searchParams.get("kind") === "deauthorize" ? "deauthorize" : "deletion";
  try {
    const result = await handleDataDeletion(
      {
        channels: runtime.channels,
        meta: runtime.meta,
        fetchFn: runtime.fetchFn,
        encrypt: runtime.encrypt,
        decrypt: runtime.decrypt,
        getToken: runtime.getToken,
        now: () => new Date(),
        redirectUri: "",
      },
      userId,
      kind,
    );
    if (kind === "deauthorize") return json(200, { ok: true });
    return json(200, {
      url: `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/meta-data-deletion?code=${result.code}`,
      confirmation_code: result.code,
    });
  } catch (error) {
    console.error("meta-data-deletion failed", safeError(error));
    return plain(500, "Try again.");
  }
});
