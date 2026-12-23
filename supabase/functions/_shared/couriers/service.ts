// The courier flows the owner and the cron worker use: connect, book, cancel, follow a parcel.
// Pure logic over CourierDb, an adapter per courier and the clock; no Supabase, no Deno.
import { type CourierConfig } from "./config.ts";
import type { AccountPatch, CourierAccount, CourierDb, CourierOrder } from "./store.ts";
import { pathaoTokensUsable } from "./pathao.ts";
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
  type ParcelLookup,
  type ParcelRef,
  type CancelResult,
  type ParcelRequest,
  type ParcelResult,
  type ParcelStatus,
  type PathaoRefreshGate,
  type PathaoTokens,
} from "./types.ts";
import { courierName, courierPhone } from "./validate.ts";

export type ParcelEventKind = "delivered" | "partly_delivered" | "returned" | "cancelled" | "cancel_requested" | "parcel_cancelled";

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

/** Reads a stored login. Null when it cannot be decrypted or is not what was saved. */
async function readBlob(deps: CourierServiceDeps, stored: string): Promise<SecretBlob | null> {
  try {
    const parsed = JSON.parse(await deps.decrypt(stored)) as SecretBlob;
    if (parsed && typeof parsed === "object" && parsed.fields && typeof parsed.fields === "object") return parsed;
  } catch {
    // fall through
  }
  return null;
}

function sameFields(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/**
 * Keeps a new Pathao token pair (S4/E4). It is written only when the stored login is still the one this request
 * used, and only if nobody saved in between: a request that started before the owner connected again with a new
 * password must not bring the old password back, and a disconnected account must not get its login back.
 */
async function saveTokens(deps: CourierServiceDeps, account: CourierAccount, used: SecretBlob, tokens: PathaoTokens): Promise<void> {
  used.pathao = tokens;
  const stored = await deps.db.getSecret(account.id);
  if (stored === null) return;
  const latest = await readBlob(deps, stored);
  if (latest === null || !sameFields(latest.fields, used.fields)) return;
  await deps.db.saveSecretIf(account.id, stored, await deps.encrypt(JSON.stringify({ ...latest, pathao: tokens })));
}

const LEASE_SECONDS = 30;
const LEASE_WAIT_MS = 500;
const LEASE_WAIT_STEPS = 8;

/**
 * One request at a time renews the Pathao token of an account (S4/E4). Others wait a few seconds for the new
 * tokens to appear and use them, instead of renewing at the same moment and invalidating each other's refresh token.
 */
function pathaoGate(deps: CourierServiceDeps, account: CourierAccount, used: SecretBlob, holder: string): PathaoRefreshGate {
  /** Tokens saved by someone else that are newer than [stale] and still good. */
  const newer = async (stale: PathaoTokens | null): Promise<PathaoTokens | null> => {
    const stored = await deps.db.getSecret(account.id);
    if (stored === null) return null;
    const latest = await readBlob(deps, stored);
    if (latest === null || !sameFields(latest.fields, used.fields)) return null;
    const saved = latest.pathao;
    if (!saved || (stale !== null && saved.accessToken === stale.accessToken)) return null;
    return pathaoTokensUsable(saved, deps.now()) ? saved : null;
  };
  return async ({ stale }, renew) => {
    for (let step = 0; step <= LEASE_WAIT_STEPS; step++) {
      if (await deps.db.leaseTry(account.id, holder, LEASE_SECONDS)) {
        try {
          // Another request may have renewed while this one waited for the lease.
          return (await newer(stale)) ?? (await renew());
        } finally {
          await deps.db.leaseRelease(account.id, holder).catch(() => undefined);
        }
      }
      const saved = await newer(stale);
      if (saved) return saved;
      if (step < LEASE_WAIT_STEPS) await wait(deps, LEASE_WAIT_MS);
    }
    throw new CourierError("unavailable", "Pathao is signing in for another request. Try again in a minute.");
  };
}

async function openAccount(
  deps: CourierServiceDeps,
  account: CourierAccount,
): Promise<{ adapter: CourierAdapter; blob: SecretBlob }> {
  const stored = await deps.db.getSecret(account.id);
  const blob = stored ? await readBlob(deps, stored) : null;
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
      onTokens: (tokens) => saveTokens(deps, account, current, tokens),
      refreshGate: account.provider === "pathao" ? pathaoGate(deps, account, current, crypto.randomUUID()) : undefined,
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

/** An earlier booking is "unknown" for a while after it: the owner may confirm 10 seconds to 15 minutes after being told. */
const ACK_MIN_MS = 10_000;
const ACK_MAX_MS = 15 * 60_000;

function shorten(text: string): string {
  return text.length > 200 ? `${text.slice(0, 197)}...` : text;
}

/** Writes the end of an attempt down. A failure to write must never hide the real error, so it is only logged. */
async function closeAttempt(deps: CourierServiceDeps, attemptId: string, error: unknown): Promise<void> {
  const unknown = error instanceof CourierError ? error.ambiguous : true;
  try {
    await deps.db.attemptFinish(attemptId, unknown ? "unknown" : "failed", {
      errorKind: error instanceof CourierError ? error.kind : "unexpected",
      httpStatus: error instanceof CourierError ? error.status : null,
      note: error instanceof CourierError ? shorten(error.message) : "unexpected error",
    });
  } catch (writeError) {
    deps.log?.(`couriers: could not write the booking outcome: ${writeError instanceof Error ? writeError.message : "error"}`);
  }
}

/**
 * S4/E2: an earlier booking of this order that never got an answer may have made a parcel at the courier. Before any
 * new booking: ask the courier for our reference when its API can answer that (Steadfast); a parcel found is saved
 * on the order (no new booking), a clear "none" frees the order. Otherwise the owner has to say that the courier
 * panel was checked: the first press of Book only explains, a second press 10 seconds to 15 minutes later goes on.
 * Returns the saved parcel when one was found, null when booking may go on.
 */
async function settleOpenAttempt(deps: CourierServiceDeps, input: BookInput): Promise<BookOutcome | null> {
  const check = await deps.db.attemptCheck(input.shopId, input.orderId);
  if (check.state !== "unknown") return null;
  const oldName = courierName(check.provider);

  const earlier = await deps.db.getAccount(input.shopId, check.provider);
  if (earlier && earlier.status === "connected") {
    let lookup: ParcelLookup | null = null;
    try {
      const { adapter } = await openAccount(deps, earlier);
      if (adapter.findByReference) lookup = await adapter.findByReference(check.reference);
    } catch (error) {
      // The courier could not say: the owner decides below.
      await onAdapterError(deps, earlier, error);
      lookup = null;
    }
    if (lookup !== null && lookup.found) {
      const order = await deps.db.claim(input.shopId, input.orderId, check.provider);
      try {
        const saved = await deps.db.attach(order.id, {
          provider: check.provider,
          consignmentId: lookup.parcel.consignmentId,
          trackingCode: lookup.parcel.trackingCode,
          cod: check.codAmount ?? Math.round(order.total),
          weightGrams: check.weightGrams ?? earlier.defaultWeightGrams,
          statusRaw: lookup.parcel.statusRaw,
          statusLabel: lookup.parcel.statusLabel,
        });
        await deps.db.attemptFinish(check.attemptId, "succeeded", { note: "found at the courier by its reference" }).catch(() => undefined);
        deps.log?.(`couriers: found the earlier ${check.provider} parcel of order ${order.orderNo}`);
        return {
          order: saved,
          parcel: { ...lookup.parcel, statusLabel: `${lookup.parcel.statusLabel}. Found from the earlier try: the tracking code is in your ${oldName} panel` },
        };
      } catch {
        throw new CourierError(
          "unexpected",
          `${oldName} already has this parcel (${check.reference}) but it could not be saved here. Look in your ${oldName} panel and do not book it again.`,
          { ambiguous: true },
        );
      }
    }
    if (lookup !== null && !lookup.found) {
      await deps.db.attemptFinish(check.attemptId, "failed", { note: "the courier has no parcel under this reference" });
      return null;
    }
  }

  // The courier cannot be asked: the owner has to look, and confirm.
  const ackedAt = check.ackAt === null ? null : Date.parse(check.ackAt);
  const age = ackedAt === null ? null : deps.now().getTime() - ackedAt;
  if (age !== null && age >= ACK_MIN_MS && age <= ACK_MAX_MS) {
    await deps.db.attemptFinish(check.attemptId, "failed", { note: "the owner checked the courier panel, found no parcel and booked again" });
    return null;
  }
  if (age === null || age > ACK_MAX_MS) await deps.db.attemptAck(input.shopId, input.orderId);
  throw new CourierError(
    "rejected",
    `The last time this order was booked, ${oldName} did not answer, so a parcel may already exist. ` +
      `Open your ${oldName} panel and look for ${check.reference}. If it is there, use it (cancel it in the panel first if you want to book again). ` +
      `If it is not there, press Book again to book anyway.`,
  );
}

export async function bookParcel(deps: CourierServiceDeps, input: BookInput): Promise<BookOutcome> {
  const name = courierName(input.provider);
  const account = requireAccount(await deps.db.getAccount(input.shopId, input.provider), input.provider);

  // An earlier booking that never got an answer is settled before anything new is sent.
  const recovered = await settleOpenAttempt(deps, input);
  if (recovered) return recovered;

  // The order is locked first: a second tap, or a second device, is told a booking is running.
  const order = await deps.db.claim(input.shopId, input.orderId, input.provider);

  let parcel: ParcelResult;
  try {
    const phone = courierPhone(order.customerPhone);
    if (phone === null) throw new CourierError("validation", "The customer phone is missing or not a Bangladesh mobile number. Edit the order, then book.");
    const address = order.customerAddress?.trim() ?? "";
    if (address === "") throw new CourierError("validation", "The order has no delivery address. Edit the order, then book.");

    // S4/E2: the cash to collect is checked against the order total the server holds. The owner may lower it
    // (an advance was paid) but never raise it above what the customer owes.
    const total = Math.round(order.total);
    const cod = input.codAmount !== undefined ? input.codAmount : total;
    if (!Number.isInteger(cod) || cod < 0 || cod > total) {
      throw new CourierError("validation", `The cash to collect cannot be more than the order total (Tk ${total}). Use 0 if the customer already paid.`);
    }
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

    // Written down before the courier is called, so a function that dies half way leaves a trace to settle later.
    let attemptId: string;
    try {
      attemptId = await deps.db.attemptStart(order.id, input.provider, request.reference, { codAmount: cod, weightGrams: request.weightGrams });
    } catch {
      throw new CourierError("unexpected", "Could not write down the booking, so nothing was sent. Try again.");
    }

    try {
      parcel = await adapter.createParcel(request);
    } catch (error) {
      await onAdapterError(deps, account, error);
      // Anything that is not a clear answer of ours may have reached the courier.
      const known = error instanceof CourierError
        ? error
        : new CourierError("unexpected", `${name} gave an answer that could not be read, so the parcel may or may not exist. Look in your ${name} panel before you book again.`, { ambiguous: true });
      await closeAttempt(deps, attemptId, known);
      throw known;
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
      await deps.db.attemptFinish(attemptId, "succeeded").catch(() => undefined);
      return { order: saved, parcel };
    } catch {
      const unsaved = new CourierError(
        "unexpected",
        `${name} made the parcel (${parcel.trackingCode}) but it could not be saved here. Check your ${name} panel and do not book it again.`,
        { ambiguous: true },
      );
      await deps.db.attemptFinish(attemptId, "unknown", { errorKind: "unexpected", note: shorten(`parcel made (${parcel.trackingCode}) but not saved here`) }).catch(() => undefined);
      throw unsaved;
    }
  } catch (error) {
    // A failure before the courier took anything, or a clear "no" from it: the order is free again.
    // When the outcome is unknown (timeout, a server error, saving failed) the lock stays for 5 minutes.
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
    // The check is noted (and counted, so the next one waits longer), so the parcel does not stay first in the queue.
    await deps.db.syncFailed(order.id);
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
    await deps.db.syncFailed(order.id).catch(() => undefined);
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
      const result = await deps.db.applyStatus(order.id, "cancelled", `${name}: ${status.label}`);
      changed = result !== "skipped";
      if (changed) event = { ...base, kind: result === "held" ? "cancel_requested" : "cancelled" };
    }
  } else if (status.move !== null && status.move !== "booked") {
    const note = `${name}: ${status.label}${status.partial ? ". Check the cash and goods you received." : ""}`;
    const result = await deps.db.applyStatus(order.id, status.move, note);
    changed = result !== "skipped";
    if (changed) {
      const kind: ParcelEventKind | null = status.move === "delivered"
        ? (status.partial ? "partly_delivered" : "delivered")
        : status.move === "returned"
        ? "returned"
        : status.move === "cancelled"
        // R-18: a parcel that is out is not back yet, so this is a request, not a cancel.
        ? (result === "held" ? "cancel_requested" : "cancelled")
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
  const bookedAfter = new Date(started - deps.config.pollMaxDays * 86_400_000).toISOString();
  const due = await deps.db.dueParcels(deps.config.pollBatch, deps.config.pollMinutes, bookedAfter);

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
