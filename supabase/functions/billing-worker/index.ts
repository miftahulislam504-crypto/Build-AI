// Ends the plans that ran out and sends the plan reminder emails. Called by the database cron every hour
// (see supabase/optional/billing_cron.sql). Only the service role key may call it. (Plans also end through
// the pg_cron job billing-expire-plans, which needs no URL; this worker adds the emails.)
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { emailConfigFromEnv, sendEmail } from "../_shared/ai/notify.ts";
import { checkBudget } from "../_shared/billing/budget_alert.ts";
import { safeEqual } from "../_shared/channels/crypto.ts";
import { createBillingRuntime } from "../_shared/billing/runtime.ts";
import { runBillingWorker } from "../_shared/billing/worker.ts";
import { json } from "../_shared/http.ts";
import { withTimeout } from "../_shared/timeouts.ts";
import { safeError } from "../_shared/log.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const env = (name: string) => Deno.env.get(name);
  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!safeEqual(token, serviceKey)) return json(401, { error: "Not allowed." });

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const deps = createBillingRuntime(env, sb, (url, init) => fetch(url, init));
  const budget = async () => {
    const to = env("BUDGET_ALERT_EMAIL");
    return await checkBudget({
      budget: to ? Number(env("AI_MONTHLY_TOKEN_BUDGET") ?? 0) : 0,
      now: () => new Date(),
      tokensSince: async (iso) => {
        const { data, error } = await sb.rpc("ai_tokens_since", { p_since: iso });
        if (error) throw error;
        return Number(data);
      },
      claim: async (key) => !(await sb.from("ai_budget_alerts").insert({ key })).error,
      release: async (key) => void (await sb.from("ai_budget_alerts").delete().eq("key", key)),
      send: async (subject, text) =>
        (await sendEmail(emailConfigFromEnv(env), { to: to!, subject, text }, withTimeout((url, init) => fetch(url, init), 10_000))).sent,
    }).catch(() => "failed" as const);
  };
  try {
    return json(200, { ok: true, ...(await runBillingWorker(deps)), budget: await budget() });
  } catch (error) {
    console.error("billing-worker failed", safeError(error));
    return json(500, { error: "Run failed." });
  }
});
