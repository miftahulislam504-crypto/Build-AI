// Wires the billing code to the real world for the Edge Functions: the database, the email provider and
// the owner's email address.
import { emailConfigFromEnv } from "../ai/notify.ts";
import { createSupabaseBillingDb } from "./db.ts";
import type { NotifyDeps } from "./notify.ts";

// deno-lint-ignore no-explicit-any
type Client = any;

export function createBillingRuntime(
  env: (name: string) => string | undefined,
  sb: Client,
  fetchFn: NotifyDeps["fetchFn"],
): NotifyDeps {
  const appUrl = (env("APP_URL") ?? "").replace(/\/+$/, "");
  const explicit = (env("BILLING_URL") ?? "").trim();
  return {
    db: createSupabaseBillingDb(sb),
    email: emailConfigFromEnv(env),
    fetchFn,
    // The billing page sits next to the web app. BILLING_URL overrides it when it lives elsewhere.
    billingUrl: explicit || (appUrl ? `${appUrl}/billing.html` : ""),
    getOwnerEmail: async (ownerId: string) => {
      const { data } = await sb.auth.admin.getUserById(ownerId);
      return data?.user?.email ?? null;
    },
  };
}
