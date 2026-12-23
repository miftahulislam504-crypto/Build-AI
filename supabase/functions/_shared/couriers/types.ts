// Types for the courier layer (Phase 7): Steadfast, Pathao, RedX, Paperfly and CarryBee.
//
// Every courier gets an adapter with the same four calls: connect (check the login), createParcel,
// getStatus and cancel. Nothing here knows about Supabase or the app.
import type { HttpFetch } from "../channels/types.ts";

export type { HttpFetch };

export type CourierProvider = "steadfast" | "pathao" | "redx" | "paperfly" | "carrybee";

export const COURIER_PROVIDERS: readonly CourierProvider[] = ["steadfast", "pathao", "redx", "paperfly", "carrybee"];

export function isCourierProvider(value: unknown): value is CourierProvider {
  return typeof value === "string" && (COURIER_PROVIDERS as readonly string[]).includes(value);
}

/** Where an order can go when a courier reports progress. Only moves the order status knows about. */
export type OrderMove = "booked" | "in_transit" | "delivered" | "returned" | "cancelled";

export type CourierErrorKind =
  /** The login was refused (wrong or expired credentials). */
  | "auth"
  /** The courier refused the parcel data (bad address, amount ...). The message says what to fix. */
  | "validation"
  /** The courier said no for another reason. */
  | "rejected"
  /** The courier could not be reached or had an outage. */
  | "unavailable"
  /** The courier has no API call for this (for example cancel). */
  | "unsupported"
  /** An answer the code could not understand. */
  | "unexpected";

/** An error the owner can read. The message never holds a password, key or token. */
export class CourierError extends Error {
  readonly kind: CourierErrorKind;
  readonly status: number | null;
  /**
   * True when a booking request may have reached the courier even though no answer came back (a timeout).
   * The order is then NOT released, so the owner checks the courier panel before booking again.
   */
  readonly ambiguous: boolean;

  constructor(kind: CourierErrorKind, message: string, options: { status?: number | null; ambiguous?: boolean } = {}) {
    super(message);
    this.name = "CourierError";
    this.kind = kind;
    this.status = options.status ?? null;
    this.ambiguous = options.ambiguous === true;
  }
}

/** The login fields of a courier, as the app form shows them. */
export interface CredentialField {
  key: string;
  label: string;
  /** Secret fields are encrypted and never sent back to the app. */
  secret: boolean;
  hint?: string;
}

/** What the app needs to know about a courier before and while connecting it. */
export interface ProviderInfo {
  provider: CourierProvider;
  name: string;
  fields: CredentialField[];
  /** The courier has a test server (the owner can switch to it to try the connection). */
  hasSandbox: boolean;
  /** A pickup store must be chosen (Pathao, RedX, CarryBee). */
  needsStore: boolean;
  /** The delivery area must be chosen for every parcel (RedX) or may be chosen to help the courier (Pathao). */
  areas: "none" | "optional" | "required";
  /** The courier can cancel a parcel through its API. */
  canCancel: boolean;
  /** Short note for the owner about what is special about this courier. */
  note: string | null;
}

export interface CourierStore {
  id: string;
  name: string;
  address?: string | null;
}

export interface ConnectResult {
  /** False when the courier has no way to test a login: it is checked at the first booking. */
  verified: boolean;
  accountLabel: string | null;
  stores: CourierStore[];
  message: string | null;
}

/** A place the courier can deliver to: one level of Pathao's city > zone > area, or one RedX area. */
export interface AreaOption {
  id: number;
  name: string;
  level: "city" | "zone" | "area";
  /** Extra text for the list (post code, division). */
  detail?: string | null;
}

export interface AreaQuery {
  level: "city" | "zone" | "area";
  /** The city (for zones) or zone (for areas). Not used for cities and for RedX. */
  parentId?: number;
  /** A word to filter by (RedX has one long list). */
  search?: string;
}

/** The delivery place chosen for a parcel. Each courier reads the parts it needs. */
export interface ParcelArea {
  cityId?: number;
  zoneId?: number;
  areaId?: number;
  areaName?: string;
}

export interface ParcelRequest {
  /** Unique per parcel (letters, digits, dash, underscore): BAI-12, BAI-12-2 ... */
  reference: string;
  orderNo: number;
  recipient: {
    name: string;
    /** 11 digits, 01XXXXXXXXX. */
    phone: string;
    address: string;
  };
  /** Cash to collect, whole taka. 0 when the customer already paid. */
  codAmount: number;
  /** What the goods are worth, whole taka (RedX asks for it). */
  declaredValue: number;
  weightGrams: number;
  itemCount: number;
  itemDescription: string;
  note: string | null;
  /** The pickup store chosen when the courier was connected. */
  store: { id: string | null; name: string | null };
  area: ParcelArea | null;
}

export interface ParcelResult {
  /** What later status and cancel calls use. */
  consignmentId: string;
  /** What the customer can quote. */
  trackingCode: string;
  statusRaw: string;
  statusLabel: string;
  deliveryFee: number | null;
}

/** Which parcel a status or cancel call is about. */
export interface ParcelRef {
  consignmentId: string;
  trackingCode: string | null;
  /** The reference sent at booking (Paperfly identifies parcels by it). */
  reference: string | null;
}

export interface ParcelStatus {
  /** The courier's own word, kept as it came. */
  raw: string;
  /** The same in plain English. */
  label: string;
  /** Where the order should go, or null when the status does not change it. */
  move: OrderMove | null;
  /** Delivered, but only part of the goods or cash. The owner should check. */
  partial: boolean;
}

export interface CancelResult {
  ok: boolean;
  /** True when the courier confirmed the cancellation. False when it only accepted the request. */
  confirmed: boolean;
  message: string;
}

/** The answer of a look-up by our own reference: the parcel exists (with what the courier says about it) or it does not. */
export type ParcelLookup = { found: true; parcel: ParcelResult } | { found: false };

export interface CourierAdapter {
  readonly provider: CourierProvider;
  /** Checks the login (and lists the pickup stores where the courier has them). */
  connect(): Promise<ConnectResult>;
  createParcel(request: ParcelRequest): Promise<ParcelResult>;
  getStatus(ref: ParcelRef): Promise<ParcelStatus>;
  cancel(ref: ParcelRef): Promise<CancelResult>;
  /**
   * Asks the courier whether it has a parcel under our reference (BAI-12). Only couriers whose API documents such a
   * look-up have it (Steadfast). It is how a booking that got no answer is settled without booking twice (S4/E2).
   * Resolves { found: false } only when the courier clearly says there is no such parcel; anything unclear throws.
   */
  findByReference?(reference: string): Promise<ParcelLookup>;
  /** The pickup stores of the account (Pathao, RedX, CarryBee). */
  listStores?(): Promise<CourierStore[]>;
  listAreas?(query: AreaQuery): Promise<AreaOption[]>;
}

/** Everything an adapter needs. The real fetch fits; tests pass a fake. */
export interface AdapterOptions {
  baseUrl: string;
  fetch: HttpFetch;
  /** The login fields the owner typed (decrypted). */
  credentials: Record<string, string>;
  now?: () => Date;
  /** Waits between a try and the retry of a read. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
}

/** Pathao logs in with a password and then uses tokens; these are kept (encrypted) between calls. */
export interface PathaoTokens {
  accessToken: string;
  refreshToken: string;
  /** ISO time the access token stops working. */
  expiresAt: string;
}

/**
 * Lets the caller make sure only one request renews the Pathao token at a time (S4/E4). The adapter hands over the
 * tokens it holds (`stale`, possibly expired or refused) and a function that does the renewal. The gate returns
 * either the result of `renew()` or newer tokens that another request saved in the meantime.
 */
export type PathaoRefreshGate = (
  context: { stale: PathaoTokens | null },
  renew: () => Promise<PathaoTokens>,
) => Promise<PathaoTokens>;

export interface PathaoAdapterOptions extends AdapterOptions {
  tokens?: PathaoTokens | null;
  /** Called whenever a new token pair was issued, so it can be saved. */
  onTokens?: (tokens: PathaoTokens) => Promise<void> | void;
  refreshGate?: PathaoRefreshGate;
}
