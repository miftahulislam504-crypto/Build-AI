// The courier flows the owner and the cron worker use: connect, book, cancel, follow a parcel.
// Pure logic over CourierDb, an adapter per courier and the clock; no Supabase, no Deno.
import { type CourierConfig } from "./config.ts";
import type { AccountPatch, CourierAccount, CourierDb, CourierOrder } from "./store.ts";
import { checkCredentials, createAdapter, providerInfo } from "./registry.ts";
import {
  type AreaOption,
  type AreaQuery,
  CourierError,
  type CourierAdapter,
  type CourierProvider,
  type CourierStore,
  type HttpFetch,
  type ParcelArea,
  type ParcelRef,
  type CancelResult,
  type ParcelRequest,
  type ParcelResult,
  type ParcelStatus,
  type PathaoTokens,
} from "./types.ts";
import { courierName, courierPhone } from "./validate.ts";

export type ParcelEventKind = "delivered" | "partly_delivered" | "returned" | "cancelled" | "parcel_cancelled";

/** Something the owner should hear about, by email. */
export interface ParcelEvent {
  kind: ParcelEventKind;
  shopId: string;
  orderId: string;
  orderNo: number;
  provider: CourierProvider;
  label: string;
}

export interface CourierServiceDeps {
  db: CourierDb;
  config: CourierConfig;
  fetch: HttpFetch;
  encrypt(plain: string): Promise<string>;
  decrypt(stored: string): Promise<string>;
  now: () => Date;
  sleep?: (ms: number) => Promise<void>;
  notify?: (event: ParcelEvent) => Promise<void>;
  log?: (line: string) => void;
}

/** What is kept (encrypted) for an account: the login fields and, for Pathao, the current tokens. */
interface SecretBlob {
  v: 1;
  fields: Record<string, string>;
  pathao?: PathaoTokens;
}

function wait(deps: CourierServiceDeps, ms: number): Promise<void> {
  return (deps.sleep ?? ((n: number) => new Promise<void>((resolve) => setTimeout(resolve, n))))(ms);
}

/** BAI-12 for the first parcel of order 12, BAI-12-2 for the second after a cancelled booking. */
export function referenceFor(orderNo: number, previousAttempts: number): string {
  return previousAttempts <= 0 ? `BAI-${orderNo}` : `BAI-${orderNo}-${previousAttempts + 1}`;
}

function describeLines(order: CourierOrder): string {
  const text = order.lines
    .map((l) => `${l.name}${l.variant ? ` (${l.variant})` : ""} x${l.quantity}`)
    .join(", ");
  return text.length > 200 ? `${text.slice(0, 197)}...` : text;
}

// ---------------------------------------------------------------------------
// Loading an adapter from a saved account
// ---------------------------------------------------------------------------

async function openAccount(
  deps: CourierServiceDeps,
  account: CourierAccount,
): Promise<{ adapter: CourierAdapter; blob: SecretBlob }> {
  const stored = await deps.db.getSecret(account.id);
  let blob: SecretBlob | null = null;
  if (stored) {
    try {
      const parsed = JSON.parse(await deps.decrypt(stored)) as SecretBlob;
      if (parsed && typeof parsed === "object" && parsed.fields && typeof parsed.fields === "object") blob = parsed;
    } catch {
      blob = null;
    }
  }
  if (blob === null) {
    await markNeedsReconnect(deps, account, "The saved login could not be read.");
    throw new CourierError("auth", `The saved ${courierName(account.provider)} login could not be read. Connect ${courierName(account.provider)} again.`);
  }
  const current = blob;
  const adapter = createAdapter(
    account.provider,
    account.sandbox,
    current.fields,
    { config: deps.config, fetch: deps.fetch, now: deps.now, sleep: deps.sleep },
    {
      tokens: current.pathao ?? null,
      // Pathao issues a new token pair now and then; keep it so the next call does not log in again.
      onTokens: async (tokens) => {
        current.pathao = tokens;
        await deps.db.saveSecret(account.id, await deps.encrypt(JSON.stringify(current)));
      },
    },
  );
  return { adapter, blob: current };
}

async function markNeedsReconnect(deps: CourierServiceDeps, account: CourierAccount, why: string): Promise<void> {
  try {
    await deps.db.updateAccount(account.id, { status: "needs_reconnect", lastError: why.slice(0, 400) });
  } catch (error) {
    deps.log?.(`couriers: could not mark ${account.provider} for reconnect: ${error instanceof Error ? error.message : "error"}`);
  }
}

/** An auth error means the saved login stopped working: the owner must connect again. */
async function onAdapterError(deps: CourierServiceDeps, account: CourierAccount, error: unknown): Promise<void> {
  if (error instanceof CourierError && error.kind === "auth") await markNeedsReconnect(deps, account, error.message);
}

function requireAccount(account: CourierAccount | null, provider: CourierProvider): CourierAccount {
  const name = courierName(provider);
  if (!account) throw new CourierError("rejected", `Connect ${name} first (More, Couriers).`);
  if (account.status !== "connected") throw new CourierError("auth", `${name} needs to be connected again (More, Couriers).`);
  return account;
}

// ---------------------------------------------------------------------------
// Connect, settings, disconnect
// ---------------------------------------------------------------------------

export interface ConnectOutcome {
  account: CourierAccount;
  stores: CourierStore[];
  message: string | null;
  /** The owner still has to pick a pickup store. */
  needsStore: boolean;
}

export async function connectCourier(
  deps: CourierServiceDeps,
  input: { shopId: string; provider: CourierProvider; sandbox: boolean; fields: unknown },
): Promise<ConnectOutcome> {
  const info = providerInfo(input.provider, deps.config);
  const checked = checkCredentials(input.provider, input.fields);
  if (!checked.ok) throw new CourierError("validation", checked.error);
  if (input.sandbox && !info.hasSandbox) throw new CourierError("validation", `${info.name} has no test server.`);

  let tokens: PathaoTokens | null = null;
  const adapter = createAdapter(
    input.provider,
    input.sandbox,
    checked.secret,
    { config: deps.config, fetch: deps.fetch, now: deps.now, sleep: deps.sleep },
    { onTokens: (t) => void (tokens = t) },
  );
  const result = await adapter.connect();

  const existing = await deps.db.getAccount(input.shopId, input.provider);
  let storeId: string | null = null;
  if (info.needsStore) {
    if (existing?.storeId && result.stores.some((s) => s.id === existing.storeId)) storeId = existing.storeId;
    else if (result.stores.length === 1) storeId = result.stores[0].id;
  }
  const storeName = input.provider === "paperfly"
    ? checked.storeName
    : (result.stores.find((s) => s.id === storeId)?.name ?? null);

  const account = await deps.db.saveAccount({
    shopId: input.shopId,
    provider: input.provider,
    sandbox: input.sandbox,
    verified: result.verified,
    label: result.accountLabel,
    storeId,
    storeName,
    defaultWeightGrams: existing?.defaultWeightGrams ?? deps.config.defaultWeightGrams,
  });
  const blob: SecretBlob = { v: 1, fields: checked.secret, ...(tokens ? { pathao: tokens } : {}) };
  await deps.db.saveSecret(account.id, await deps.encrypt(JSON.stringify(blob)));
  return { account, stores: result.stores, message: result.message, needsStore: info.needsStore && storeId === null };
}

export async function disconnectCourier(
  deps: CourierServiceDeps,
  input: { shopId: string; provider: CourierProvider },
): Promise<boolean> {
  const account = await deps.db.getAccount(input.shopId, input.provider);
  if (!account) return false;
  await deps.db.deleteAccount(account.id);
  return true;
}

export async function listCourierStores(
  deps: CourierServiceDeps,
  input: { shopId: string; provider: CourierProvider },
): Promise<CourierStore[]> {
  const account = requireAccount(await deps.db.getAccount(input.shopId, input.provider), input.provider);
  const { adapter } = await openAccount(deps, account);
  if (!adapter.listStores) return [];
  try {
    return await adapter.listStores();
  } catch (error) {
    await onAdapterError(deps, account, error);
    throw error;
  }
}

export async function listCourierAreas(
  deps: CourierServiceDeps,
  input: { shopId: string; provider: CourierProvider; query: AreaQuery },
): Promise<AreaOption[]> {
  const account = requireAccount(await deps.db.getAccount(input.shopId, input.provider), input.provider);
  const { adapter } = await openAccount(deps, account);
  if (!adapter.listAreas) throw new CourierError("unsupported", `${courierName(input.provider)} does not need a delivery area.`);
  try {
    return await adapter.listAreas(input.query);
  } catch (error) {
    await onAdapterError(deps, account, error);
    throw error;
  }
}

export interface SettingsInput {
  shopId: string;
  provider: CourierProvider;
  storeId?: string;
  storeName?: string;
  defaultWeightGrams?: number;
}

export async function updateCourierSettings(deps: CourierServiceDeps, input: SettingsInput): Promise<CourierAccount> {
  const account = requireAccount(await deps.db.getAccount(input.shopId, input.provider), input.provider);
  const info = providerInfo(input.provider, deps.config);
  const patch: AccountPatch = {};

  if (input.defaultWeightGrams !== undefined) {
    if (!Number.isInteger(input.defaultWeightGrams) || input.defaultWeightGrams < 1 || input.defaultWeightGrams > 25000) {
      throw new CourierError("validation", "The weight must be between 1 gram and 25 kg.");
    }
    patch.defaultWeightGrams = input.defaultWeightGrams;
  }
  if (input.storeId !== undefined) {
    if (!info.needsStore) throw new CourierError("validation", `${info.name} does not use a pickup store.`);
    const stores = await listCourierStores(deps, { shopId: input.shopId, provider: input.provider });
    const store = stores.find((s) => s.id === input.storeId);
    if (!store) throw new CourierError("validation", "That store is not in your courier account.");
    patch.storeId = store.id;
    patch.storeName = store.name;
  }
  if (input.storeName !== undefined) {
    if (input.provider !== "paperfly") throw new CourierError("validation", `${info.name} gets its store from your courier account.`);
    const name = input.storeName.trim();
    if (name === "" || name.length > 120) throw new CourierError("validation", "Enter your Paperfly store name.");
    patch.storeName = name;
  }
  if (Object.keys(patch).length > 0) await deps.db.updateAccount(account.id, patch);
  return (await deps.db.getAccount(input.shopId, input.provider)) ?? account;
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

export interface BookInput {
  shopId: string;
  orderId: string;
  provider: CourierProvider;
  area?: ParcelArea | null;
  weightGrams?: number;
  /** Cash to collect. Default: the order total. 0 when the customer already paid. */
  codAmount?: number;
  note?: string | null;
}

export interface BookOutcome {
  order: CourierOrder;
  parcel: ParcelResult;
}

export async function bookParcel(deps: CourierServiceDeps, input: BookInput): Promise<BookOutcome> {
  const name = courierName(input.provider);
  const account = requireAccount(await deps.db.getAccount(input.shopId, input.provider), input.provider);

  // The order is locked first: a second tap, or a second device, is told a booking is running.
  const order = await deps.db.claim(input.shopId, input.orderId, input.provider);

  let parcel: ParcelResult;
  try {
    const phone = courierPhone(order.customerPhone);
    if (phone === null) throw new CourierError("validation", "The customer phone is missing or not a Bangladesh mobile number. Edit the order, then book.");
    const address = order.customerAddress?.trim() ?? "";
    if (address === "") throw new CourierError("validation", "The order has no delivery address. Edit the order, then book.");

    const cod = input.codAmount !== undefined ? input.codAmount : Math.round(order.total);
    const request: ParcelRequest = {
      reference: referenceFor(order.orderNo, order.attempts),
      orderNo: order.orderNo,
      recipient: { name: order.customerName?.trim() || "Customer", phone, address },
      codAmount: cod,
      declaredValue: Math.max(1, Math.round(order.subtotal - order.discount)),
      weightGrams: input.weightGrams ?? account.defaultWeightGrams,
      itemCount: Math.max(1, order.lines.reduce((sum, l) => sum + l.quantity, 0)),
      itemDescription: describeLines(order),
      note: input.note?.trim() ? input.note.trim() : null,
      store: { id: account.storeId, name: account.storeName },
      area: input.area ?? null,
    };

    const { adapter } = await openAccount(deps, account);
    try {
      parcel = await adapter.createParcel(request);
    } catch (error) {
      await onAdapterError(deps, account, error);
      throw error;
    }
    // From here on the courier may have the parcel; keep the numbers for the owner if saving fails.
    deps.log?.(`couriers: booked ${input.provider} parcel for order ${order.orderNo}`);
    try {
      const saved = await deps.db.attach(order.id, {
        provider: input.provider,
        consignmentId: parcel.consignmentId,
        trackingCode: parcel.trackingCode,
        cod,
        weightGrams: request.weightGrams,
        statusRaw: parcel.statusRaw,
        statusLabel: parcel.statusLabel,
      });
      return { order: saved, parcel };
    } catch {
      throw new CourierError(
        "unexpected",
        `${name} made the parcel (${parcel.trackingCode}) but it could not be saved here. Check your ${name} panel and do not book it again.`,
        { ambiguous: true },
      );
    }
  } catch (error) {
    // A failure before the courier took anything, or a clear "no" from it: the order is free again.
    // When the outcome is unknown (timeout, saving failed) the lock stays for 5 minutes.
    const unknown = error instanceof CourierError && error.ambiguous;
    if (!unknown) await deps.db.release(order.id).catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Cancelling
// ---------------------------------------------------------------------------

export interface CancelOutcome {
  ok: boolean;
  /** The parcel was taken off the order (it is "confirmed" again). */
  cleared: boolean;
  message: string;
}

export async function cancelParcel(
  deps: CourierServiceDeps,
  input: { shopId: string; orderId: string },
): Promise<CancelOutcome> {
  const order = await deps.db.getOrder(input.shopId, input.orderId);
  if (!order || !order.courierProvider || !order.consignmentId) {
    throw new CourierError("rejected", "There is no parcel on this order.");
  }
  if (order.status !== "booked") {
    throw new CourierError("rejected", "A parcel can only be cancelled before it is picked up.");
  }
  const provider = order.courierProvider;
  const name = courierName(provider);
  const account = requireAccount(await deps.db.getAccount(input.shopId, provider), provider);
  const { adapter } = await openAccount(deps, account);

  let result: CancelResult;
  try {
    result = await adapter.cancel(refOf(order));
  } catch (error) {
    await onAdapterError(deps, account, error);
    throw error;
  }
  if (!result.ok) return { ok: false, cleared: false, message: result.message };
  if (result.confirmed) {
    await deps.db.clear(order.id, `Parcel cancelled with ${name}.`);
    return { ok: true, cleared: true, message: result.message };
  }
  await deps.db.recordStatus(order.id, "cancel_requested", "Cancellation requested");
  return { ok: true, cleared: false, message: result.message };
}

function refOf(order: CourierOrder): ParcelRef {
  return {
    consignmentId: order.consignmentId ?? "",
    trackingCode: order.trackingCode,
    // The reference sent at booking (the attempt counter already counts this parcel).
    reference: referenceFor(order.orderNo, Math.max(0, order.attempts - 1)),
  };
}

// ---------------------------------------------------------------------------
// Following a parcel
// ---------------------------------------------------------------------------

export interface SyncOutcome {
  /** The courier's word as saved, or null when the check failed. */
  raw: string | null;
  label: string | null;
  /** The order changed status or lost its parcel. */
  changed: boolean;
  error: string | null;
}

export async function syncParcel(
  deps: CourierServiceDeps,
  order: CourierOrder,
  accounts?: Map<string, CourierAccount | null>,
): Promise<SyncOutcome> {
  const provider = order.courierProvider;
  if (!provider || !order.consignmentId) return { raw: null, label: null, changed: false, error: "There is no parcel on this order." };
  const name = courierName(provider);

  const key = `${order.shopId}:${provider}`;
  let account = accounts?.get(key);
  if (account === undefined) {
    account = await deps.db.getAccount(order.shopId, provider);
    accounts?.set(key, account);
  }
  if (!account || account.status !== "connected") {
    // The check is noted, so the parcel does not stay first in the queue forever.
    await deps.db.recordStatus(order.id, null, null);
    return {
      raw: null,
      label: null,
      changed: false,
      error: account ? `${name} needs to be connected again.` : `${name} is no longer connected, so this parcel cannot be followed.`,
    };
  }

  let status: ParcelStatus;
  try {
    const { adapter } = await openAccount(deps, account);
    status = await adapter.getStatus(refOf(order));
  } catch (error) {
    await onAdapterError(deps, account, error);
    if (error instanceof CourierError && error.kind === "auth") accounts?.set(key, { ...account, status: "needs_reconnect" });
    await deps.db.recordStatus(order.id, null, null).catch(() => undefined);
    return { raw: null, label: null, changed: false, error: error instanceof Error ? error.message : "The check failed." };
  }

  await deps.db.recordStatus(order.id, status.raw, status.label);

  let changed = false;
  let event: ParcelEvent | null = null;
  const base = { shopId: order.shopId, orderId: order.id, orderNo: order.orderNo, provider, label: status.label };

  if (status.move === "cancelled" && order.status === "booked") {
    // The courier dropped the parcel before it went anywhere: the order is free to be booked again.
    try {
      await deps.db.clear(order.id, `${name} cancelled the parcel (${status.label}). The order is back to confirmed.`);
      changed = true;
      event = { ...base, kind: "parcel_cancelled" };
    } catch {
      // The order moved on in the meantime (for example marked in transit by hand): fall through to a normal move.
      changed = (await deps.db.applyStatus(order.id, "cancelled", `${name}: ${status.label}`)) === "moved";
      if (changed) event = { ...base, kind: "cancelled" };
    }
  } else if (status.move !== null && status.move !== "booked") {
    const note = `${name}: ${status.label}${status.partial ? ". Check the cash and goods you received." : ""}`;
    changed = (await deps.db.applyStatus(order.id, status.move, note)) === "moved";
    if (changed) {
      const kind: ParcelEventKind | null = status.move === "delivered"
        ? (status.partial ? "partly_delivered" : "delivered")
        : status.move === "returned"
        ? "returned"
        : status.move === "cancelled"
        ? "cancelled"
        : null;
      if (kind) event = { ...base, kind };
    }
  }

  if (event && deps.notify) {
    try {
      await deps.notify(event);
    } catch (error) {
      deps.log?.(`couriers: notify failed: ${error instanceof Error ? error.message : "error"}`);
    }
  }
  return { raw: status.raw, label: status.label, changed, error: null };
}

// ---------------------------------------------------------------------------
// The sweep the cron calls
// ---------------------------------------------------------------------------

export interface SweepResult {
  checked: number;
  changed: number;
  failed: number;
  /** The run stopped early because it used its time budget. */
  stoppedEarly: boolean;
}

export async function runCourierSweep(deps: CourierServiceDeps): Promise<SweepResult> {
  const started = deps.now().getTime();
  const checkedBefore = new Date(started - deps.config.pollMinutes * 60_000).toISOString();
  const bookedAfter = new Date(started - deps.config.pollMaxDays * 86_400_000).toISOString();
  const due = await deps.db.dueParcels(deps.config.pollBatch, checkedBefore, bookedAfter);

  const accounts = new Map<string, CourierAccount | null>();
  const result: SweepResult = { checked: 0, changed: 0, failed: 0, stoppedEarly: false };
  let lastProvider: CourierProvider | null = null;
  for (const order of due) {
    if (deps.now().getTime() - started > deps.config.runBudgetSeconds * 1000) {
      result.stoppedEarly = true;
      break;
    }
    // CarryBee allows 60 calls a minute.
    if (order.courierProvider === "carrybee" && lastProvider === "carrybee") await wait(deps, 1100);
    lastProvider = order.courierProvider;
    const outcome = await syncParcel(deps, order, accounts);
    result.checked += 1;
    if (outcome.error) result.failed += 1;
    if (outcome.changed) result.changed += 1;
  }
  return result;
}
