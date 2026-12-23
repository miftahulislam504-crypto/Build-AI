// A health check for a watchdog (R-10, R-11). It answers with the list of things that are wrong right now:
// customer messages waiting too long, failed events, replies that did not reach the customer, a stopped cron job,
// a payment without a plan, and more. See the database function ops_health.
//
//   GET /functions/v1/ops-health            -> 200 {ok, checked_at, problems: [...]}
//   GET /functions/v1/ops-health?strict=1   -> the same, but 503 when something is wrong
//
// Send the secret OPS_HEALTH_TOKEN as Authorization: Bearer <token>. The answer holds counts and ages only: no
// customer names, phone numbers or message text. The GitHub workflow .github/workflows/watchdog.yml calls it
// once an hour and fails when something is wrong, which makes GitHub email you.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { safeEqual } from "../_shared/channels/crypto.ts";
import { json } from "../_shared/http.ts";
import { collectHealth } from "../_shared/ops/health.ts";
import { META_POLICY, metaPolicyReviewDue } from "../_shared/whatsapp/config.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "GET" && req.method !== "POST") return json(405, { ok: false, error: "Use GET." });

  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const expected = env("OPS_HEALTH_TOKEN");
  if (!supabaseUrl || !serviceKey) return json(500, { ok: false, error: "Server is not configured." });
  if (!expected) return json(503, { ok: false, error: "OPS_HEALTH_TOKEN is not set." });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !safeEqual(token, expected)) return json(401, { ok: false, error: "Not allowed." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const data = await collectHealth(sb);
  // The check itself is broken: that is a problem the watchdog must see.
  if (!data) return json(503, { ok: false, error: "The health check could not run." });

  // Information only, so a review that is due never turns the watchdog red by itself: which version of Meta's rules the
  // WhatsApp numbers were checked against, when, and whether the quarter has changed since (S3, C4).
  const meta_policy = {
    version: META_POLICY.version,
    verified_on: META_POLICY.verifiedOn,
    review_due: metaPolicyReviewDue(new Date()),
    source: META_POLICY.source,
  };
  const strict = new URL(req.url).searchParams.get("strict") === "1";
  return json(!data.ok && strict ? 503 : 200, { ...data, meta_policy });
});
