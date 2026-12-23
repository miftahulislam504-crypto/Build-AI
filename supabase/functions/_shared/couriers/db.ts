// CourierDb on top of Supabase (service role). The login is only handled as ciphertext here;
// courier_secrets can be read by nobody else.
import type {
  AccountInput,
  AccountPatch,
  AttachInput,
  AttemptCheck,
  AttemptDetail,
  AttemptOutcome,
  CourierAccount,
  CourierDb,
  CourierOrder,
  OrderLineInfo,
} from "./store.ts";
import { CourierError, type CourierProvider, isCourierProvider } from "./types.ts";

// A deliberately loose type so this file does not depend on the supabase-js package.
// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

const ACCOUNT_COLUMNS =
  "id, shop_id, provider, status, sandbox, verified, label, store_id, store_name, default_weight_grams, last_error, connected_at";

const ORDER_COLUMNS =
  "id, shop_id, order_no, status, source, customer_name, customer_phone, customer_address, lines, subtotal, discount, total, " +
  "courier_provider, courier_consignment_id, courier_tracking_code, courier_status, courier_status_label, courier_cod, " +
  "courier_weight_grams, courier_booked_at, courier_synced_at, courier_attempts, courier_sync_failures";

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`);
}

// deno-lint-ignore no-explicit-any
export function toAccount(row: any): CourierAccount {
  return {
    id: row.id,
    shopId: row.shop_id,
    provider: row.provider as CourierProvider,
    status: row.status === "needs_reconnect" ? "needs_reconnect" : "connected",
    sandbox: row.sandbox === true,
    verified: row.verified !== false,
    label: row.label ?? null,
    storeId: row.store_id ?? null,
    storeName: row.store_name ?? null,
    defaultWeightGrams: Number(row.default_weight_grams ?? 500),
    lastError: row.last_error ?? null,
    connectedAt: row.connected_at,
  };
}

// deno-lint-ignore no-explicit-any
export function toCourierOrder(row: any): CourierOrder {
  const lines: OrderLineInfo[] = Array.isArray(row.lines)
    ? row.lines
      // deno-lint-ignore no-explicit-any
      .filter((l: any) => l && typeof l === "object")
      // deno-lint-ignore no-explicit-any
      .map((l: any) => ({
        name: String(l.name ?? ""),
        variant: typeof l.variant === "string" && l.variant.trim() !== "" ? l.variant : null,
        quantity: Number(l.quantity ?? 1),
      }))
    : [];
  return {
    id: row.id,
    shopId: row.shop_id,
    orderNo: Number(row.order_no),
    status: row.status,
    source: row.source,
    customerName: row.customer_name ?? null,
    customerPhone: row.customer_phone ?? null,
    customerAddress: row.customer_address ?? null,
    lines,
    subtotal: Number(row.subtotal ?? 0),
    discount: Number(row.discount ?? 0),
    total: Number(row.total ?? 0),
    courierProvider: isCourierProvider(row.courier_provider) ? row.courier_provider : null,
    consignmentId: row.courier_consignment_id ?? null,
    trackingCode: row.courier_tracking_code ?? null,
    courierStatus: row.courier_status ?? null,
    courierStatusLabel: row.courier_status_label ?? null,
    courierCod: row.courier_cod === null || row.courier_cod === undefined ? null : Number(row.courier_cod),
    courierWeightGrams: row.courier_weight_grams === null || row.courier_weight_grams === undefined
      ? null
      : Number(row.courier_weight_grams),
    bookedAt: row.courier_booked_at ?? null,
    syncedAt: row.courier_synced_at ?? null,
    attempts: Number(row.courier_attempts ?? 0),
    syncFailures: Number(row.courier_sync_failures ?? 0),
  };
}

/** Reads the answer of courier_attempt_check. Anything that is not clearly an open attempt counts as clear. */
// deno-lint-ignore no-explicit-any
export function toAttemptCheck(data: any): AttemptCheck {
  const row = one(data);
  if (!row || typeof row !== "object") return { state: "clear" };
  if (row.state === "running") return { state: "running" };
  if (row.state === "unknown" && typeof row.attempt_id === "string" && isCourierProvider(row.provider) && typeof row.reference === "string") {
    return {
      state: "unknown",
      attemptId: row.attempt_id,
      provider: row.provider,
      reference: row.reference,
      codAmount: row.cod_amount === null || row.cod_amount === undefined ? null : Number(row.cod_amount),
      weightGrams: row.weight_grams === null || row.weight_grams === undefined ? null : Number(row.weight_grams),
      ackAt: typeof row.ack_at === "string" ? row.ack_at : null,
    };
  }
  return { state: "clear" };
}

/** An error raised on purpose inside the booking functions (SQLSTATE P0001) has a text written for the owner. */
function booking(error: { message?: string; code?: string } | null): CourierError {
  if (error?.code === "P0001" && error.message) return new CourierError("rejected", error.message);
  return new CourierError("unexpected", "Could not save the booking. Try again.");
}

// deno-lint-ignore no-explicit-any
function one(data: any): any {
  return Array.isArray(data) ? data[0] : data;
}

export function createSupabaseCourierDb(sb: SupabaseLike): CourierDb {
  return {
    async listAccounts(shopId: string): Promise<CourierAccount[]> {
      const { data, error } = await sb.from("courier_accounts").select(ACCOUNT_COLUMNS).eq("shop_id", shopId).order("connected_at");
      if (error) fail("Could not load the couriers", error);
      // deno-lint-ignore no-explicit-any
      return (data ?? []).map((r: any) => toAccount(r));
    },

    async getAccount(shopId: string, provider: CourierProvider): Promise<CourierAccount | null> {
      const { data, error } = await sb
        .from("courier_accounts")
        .select(ACCOUNT_COLUMNS)
        .eq("shop_id", shopId)
        .eq("provider", provider)
        .maybeSingle();
      if (error) fail("Could not load the courier", error);
      return data ? toAccount(data) : null;
    },

    async getSecret(accountId: string): Promise<string | null> {
      const { data, error } = await sb.from("courier_secrets").select("ciphertext").eq("account_id", accountId).maybeSingle();
      if (error) fail("Could not load the courier login", error);
      return data?.ciphertext ?? null;
    },

    async saveAccount(input: AccountInput): Promise<CourierAccount> {
      const { data, error } = await sb
        .from("courier_accounts")
        .upsert(
          {
            shop_id: input.shopId,
            provider: input.provider,
            status: "connected",
            sandbox: input.sandbox,
            verified: input.verified,
            label: input.label,
            store_id: input.storeId,
            store_name: input.storeName,
            default_weight_grams: input.defaultWeightGrams,
            last_error: null,
            connected_at: new Date().toISOString(),
          },
          { onConflict: "shop_id,provider" },
        )
        .select(ACCOUNT_COLUMNS)
        .single();
      if (error) fail("Could not save the courier", error);
      return toAccount(data);
    },

    async saveSecret(accountId: string, ciphertext: string): Promise<void> {
      const { error } = await sb
        .from("courier_secrets")
        .upsert({ account_id: accountId, ciphertext, updated_at: new Date().toISOString() }, { onConflict: "account_id" });
      if (error) fail("Could not save the courier login", error);
    },

    async updateAccount(accountId: string, patch: AccountPatch): Promise<void> {
      const row: Record<string, unknown> = {};
      if (patch.status !== undefined) row["status"] = patch.status;
      if (patch.storeId !== undefined) row["store_id"] = patch.storeId;
      if (patch.storeName !== undefined) row["store_name"] = patch.storeName;
      if (patch.defaultWeightGrams !== undefined) row["default_weight_grams"] = patch.defaultWeightGrams;
      if (patch.lastError !== undefined) row["last_error"] = patch.lastError;
      if (Object.keys(row).length === 0) return;
      const { error } = await sb.from("courier_accounts").update(row).eq("id", accountId);
      if (error) fail("Could not update the courier", error);
    },

    async deleteAccount(accountId: string): Promise<void> {
      const { error } = await sb.from("courier_accounts").delete().eq("id", accountId);
      if (error) fail("Could not remove the courier", error);
    },

    async getOrder(shopId: string, orderId: string): Promise<CourierOrder | null> {
      const { data, error } = await sb.from("orders").select(ORDER_COLUMNS).eq("shop_id", shopId).eq("id", orderId).maybeSingle();
      if (error) fail("Could not load the order", error);
      return data ? toCourierOrder(data) : null;
    },

    async claim(shopId: string, orderId: string, provider: CourierProvider): Promise<CourierOrder> {
      const { data, error } = await sb.rpc("courier_claim", { p_shop_id: shopId, p_order_id: orderId, p_provider: provider });
      if (error) throw booking(error);
      return toCourierOrder(one(data));
    },

    async release(orderId: string): Promise<void> {
      const { error } = await sb.rpc("courier_release", { p_order_id: orderId });
      if (error) fail("Could not release the order", error);
    },

    async attemptStart(orderId, provider, reference, sent): Promise<string> {
      const { data, error } = await sb.rpc("courier_attempt_start", {
        p_order_id: orderId,
        p_provider: provider,
        p_reference: reference,
        p_cod_amount: sent.codAmount,
        p_weight_grams: sent.weightGrams,
      });
      if (error) fail("Could not write down the booking", error);
      return String(data);
    },

    async attemptFinish(attemptId: string, outcome: AttemptOutcome, detail: AttemptDetail = {}): Promise<boolean> {
      const { data, error } = await sb.rpc("courier_attempt_finish", {
        p_attempt_id: attemptId,
        p_status: outcome,
        p_error_kind: detail.errorKind ?? null,
        p_http_status: detail.httpStatus ?? null,
        p_note: detail.note ?? null,
      });
      if (error) fail("Could not write down the booking outcome", error);
      return data === true;
    },

    async attemptCheck(shopId: string, orderId: string): Promise<AttemptCheck> {
      const { data, error } = await sb.rpc("courier_attempt_check", { p_shop_id: shopId, p_order_id: orderId });
      if (error) fail("Could not check the earlier booking", error);
      return toAttemptCheck(data);
    },

    async attemptAck(shopId: string, orderId: string): Promise<string | null> {
      const { data, error } = await sb.rpc("courier_attempt_ack", { p_shop_id: shopId, p_order_id: orderId });
      if (error) fail("Could not remember the confirmation", error);
      return typeof data === "string" ? data : null;
    },

    async attach(orderId: string, input: AttachInput): Promise<CourierOrder> {
      const { data, error } = await sb.rpc("courier_attach", {
        p_order_id: orderId,
        p_provider: input.provider,
        p_consignment_id: input.consignmentId,
        p_tracking_code: input.trackingCode,
        p_cod: input.cod,
        p_weight_grams: input.weightGrams,
        p_status_raw: input.statusRaw,
        p_status_label: input.statusLabel,
      });
      if (error) fail("Could not save the parcel", error);
      return toCourierOrder(one(data));
    },

    async clear(orderId: string, note: string): Promise<CourierOrder> {
      const { data, error } = await sb.rpc("courier_clear", { p_order_id: orderId, p_note: note });
      if (error) throw booking(error);
      return toCourierOrder(one(data));
    },

    async recordStatus(orderId: string, raw: string | null, label: string | null): Promise<boolean> {
      const { data, error } = await sb.rpc("courier_record_status", { p_order_id: orderId, p_status_raw: raw, p_status_label: label });
      if (error) fail("Could not save the courier status", error);
      return data === true;
    },

    async syncFailed(orderId: string): Promise<void> {
      const { error } = await sb.rpc("courier_sync_failed", { p_order_id: orderId });
      if (error) fail("Could not note the failed check", error);
    },

    async applyStatus(orderId: string, status: string, note: string): Promise<"moved" | "held" | "skipped"> {
      const { data, error } = await sb.rpc("courier_apply_status", { p_order_id: orderId, p_status: status, p_note: note });
      if (error) fail("Could not move the order", error);
      return data === "moved" ? "moved" : data === "held" ? "held" : "skipped";
    },

    async dueParcels(limit: number, pollMinutes: number, bookedAfter: string): Promise<CourierOrder[]> {
      const { data, error } = await sb.rpc("courier_due_parcels", { p_limit: limit, p_poll_minutes: pollMinutes, p_booked_after: bookedAfter });
      if (error) fail("Could not load the parcels to check", error);
      // deno-lint-ignore no-explicit-any
      return (data ?? []).map((r: any) => toCourierOrder(r));
    },

    async leaseTry(accountId: string, holder: string, seconds: number): Promise<boolean> {
      const { data, error } = await sb.rpc("courier_lease_try", { p_account_id: accountId, p_holder: holder, p_seconds: seconds });
      if (error) fail("Could not take the login lease", error);
      return data === true;
    },

    async leaseRelease(accountId: string, holder: string): Promise<void> {
      const { error } = await sb.rpc("courier_lease_release", { p_account_id: accountId, p_holder: holder });
      if (error) fail("Could not give back the login lease", error);
    },

    async saveSecretIf(accountId: string, expected: string, ciphertext: string): Promise<boolean> {
      const { data, error } = await sb.rpc("courier_secret_save_if", { p_account_id: accountId, p_expected: expected, p_ciphertext: ciphertext });
      if (error) fail("Could not save the courier login", error);
      return data === true;
    },
  };
}
