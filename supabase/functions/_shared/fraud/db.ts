// FraudDb on top of Supabase (service role). Every call is a database function: the network tables
// themselves are never read or written from here.
import type { AppealResult, AppealStartResult, AppealVerifyResult, FraudDb, LookupQuota, NetworkCheck } from "./types.ts";

// A deliberately loose type so this file does not depend on the supabase-js package.
// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`);
}

function whole(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

// deno-lint-ignore no-explicit-any
export function toNetworkCheck(data: any): NetworkCheck {
  return {
    ready: data?.ready === true,
    valid: data?.valid === true,
    phone: typeof data?.phone === "string" ? data.phone : null,
    delivered: whole(data?.delivered),
    cancelled: whole(data?.cancelled),
    returned: whole(data?.returned),
    flagged: data?.flagged === true,
  };
}

export function createSupabaseFraudDb(sb: SupabaseLike): FraudDb {
  return {
    async check(phone: string): Promise<NetworkCheck> {
      const { data, error } = await sb.rpc("fraud_check", { p_phone: phone });
      if (error) fail("Could not check the number", error);
      return toNetworkCheck(data);
    },

    async consumeLookup(shopId: string): Promise<LookupQuota> {
      const { data, error } = await sb.rpc("fraud_consume_lookup", { p_shop_id: shopId });
      if (error) fail("Could not count the lookup", error);
      return { allowed: data?.allowed === true, used: whole(data?.used), limit: whole(data?.limit) };
    },

    async lookupStatus(shopId: string): Promise<{ used: number; limit: number }> {
      const { data, error } = await sb.rpc("fraud_lookup_status", { p_shop_id: shopId });
      if (error) fail("Could not read the lookup count", error);
      return { used: whole(data?.used), limit: whole(data?.limit) };
    },

    async submitAppeal(input): Promise<AppealResult> {
      const { data, error } = await sb.rpc("fraud_submit_appeal", {
        p_shop_id: input.shopId,
        p_phone: input.phone,
        p_message: input.message,
        p_contact: input.contact,
      });
      if (error) fail("Could not send the report", error);
      if (data?.ok === true) return { ok: true };
      const reason = data?.reason;
      return { ok: false, reason: reason === "limit" || reason === "not_ready" ? reason : "invalid" };
    },

    async appealStart(phone: string, code: string): Promise<AppealStartResult> {
      const { data, error } = await sb.rpc("fraud_appeal_start", { p_phone: phone, p_code: code });
      if (error) fail("Could not start the appeal", error);
      if (data?.ok === true) return { ok: true, send: data.send === true };
      const reason = data?.reason;
      return { ok: false, reason: reason === "not_ready" || reason === "busy" ? reason : "invalid" };
    },

    async appealVerify(input): Promise<AppealVerifyResult> {
      const { data, error } = await sb.rpc("fraud_appeal_verify", {
        p_phone: input.phone,
        p_code: input.code,
        p_message: input.message,
        p_contact: input.contact,
      });
      if (error) fail("Could not send the appeal", error);
      if (data?.ok === true) return { ok: true };
      const reason = data?.reason;
      return { ok: false, reason: reason === "code" || reason === "limit" || reason === "not_ready" ? reason : "invalid" };
    },
  };
}
