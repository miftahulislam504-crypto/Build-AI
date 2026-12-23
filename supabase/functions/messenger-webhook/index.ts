// Meta's webhook for Messenger.
//
//   GET  ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...   -> Meta checks the address
//   POST (signed with X-Hub-Signature-256)                           -> messages, echoes, postbacks
//
// Steps for a POST: check the signature on the raw body, read the events, let the ingest step decide
// what may be stored (pause, schedule, limits and blocks stop messages here), answer 200 fast, then
// let the worker run the AI turn in the background after the response has gone out.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { safeEqual, verifyMetaSignature } from "../_shared/channels/crypto.ts";
import { ingestEvents } from "../_shared/channels/ingest.ts";
import { createChannelRuntime } from "../_shared/channels/runtime.ts";
import { parseMessengerPayload } from "../_shared/channels/webhook.ts";
import { processConversation } from "../_shared/channels/worker.ts";
import { plain } from "../_shared/http.ts";
import { safeError } from "../_shared/log.ts";
import { noteSecurityEvent } from "../_shared/ops/security_events.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

Deno.serve(async (req: Request): Promise<Response> => {
  const env = (name: string) => Deno.env.get(name);

  if (req.method === "GET") {
    const url = new URL(req.url);
    const verifyToken = env("META_VERIFY_TOKEN");
    const given = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (url.searchParams.get("hub.mode") === "subscribe" && verifyToken && given && challenge && safeEqual(given, verifyToken)) {
      return plain(200, challenge);
    }
    return plain(403, "Forbidden");
  }
  if (req.method !== "POST") return plain(405, "Use POST.");

  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const appSecret = env("META_APP_SECRET");
  if (!supabaseUrl || !serviceKey || !appSecret) {
    console.error("messenger-webhook: server is not configured (SUPABASE_*, META_APP_SECRET)");
    return plain(500, "Server is not configured.");
  }

  // The signature covers the exact bytes Meta sent, so read the body as text first.
  const raw = await req.text();
  if (!(await verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), appSecret))) {
    noteSecurityEvent(createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } }), "bad_signature", "messenger-webhook");
    return plain(401, "Bad signature.");
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    // A signed body that is not JSON: nothing to do and nothing to retry. Counted, never printed (C1).
    console.log(JSON.stringify({ rejected: "invalid_json", bytes: raw.length }));
    return plain(200, "Ignored.");
  }
  const parsed = parseMessengerPayload(body);
  if (parsed.events.length === 0) return plain(200, "EVENT_RECEIVED");

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const runtime = createChannelRuntime(env, sb, (url, init) => fetch(url, init));
  if (!runtime.meta) {
    console.error("messenger-webhook: Meta settings are missing");
    return plain(500, "Server is not configured.");
  }

  let result;
  try {
    result = await ingestEvents(
      { ai: runtime.ai.db, channels: runtime.channels, config: runtime.config, ourAppId: runtime.meta.appId, now: () => new Date() },
      parsed.events,
    );
  } catch (error) {
    // A 500 makes Meta try again later. Stored events are deduplicated, so a retry is safe.
    console.error("messenger-webhook: ingest failed", safeError(error));
    return plain(500, "Try again.");
  }
  // Counts only. Message text and customer ids are never logged.
  console.log(JSON.stringify({ events: parsed.events.length, ignored: parsed.ignored, stored: result.stored, silenced: result.silenced, skipped: result.skipped }));

  if (result.conversationIds.length > 0) {
    const deps = runtime.workerDeps();
    if (!deps) {
      console.error("messenger-webhook: AI is not configured (GEMINI_API_KEY); messages wait for the sweep");
    } else {
      const work = Promise.allSettled(
        result.conversationIds.map((id) =>
          processConversation(deps, id).catch((error) => {
            console.error("messenger-webhook: worker failed", safeError(error));
          })
        ),
      );
      // The response goes out now; the work continues until it is done.
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
    }
  }
  return plain(200, "EVENT_RECEIVED");
});
