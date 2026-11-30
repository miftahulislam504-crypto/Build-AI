// What the courier service needs from the database. The Supabase version is in db.ts, the one used by
// the tests in testing/memory_db.ts. Credentials only ever pass through here as ciphertext.
import type { CourierProvider } from "./types.ts";

export type AccountStatus = "connected" | "needs_reconnect";

export interface CourierAccount {
  id: string;
  shopId: string;
  provider: CourierProvider;
  status: AccountStatus;
  sandbox: boolean;
  verified: boolean;
  label: string | null;
  storeId: string | null;
  storeName: string | null;
  defaultWeightGrams: number;
  lastError: string | null;
  connectedAt: string;
}

export interface OrderLineInfo {
  name: string;
  variant: string | null;
  quantity: number;
}

/** An order as the courier code sees it: what a parcel is made from and what the parcel has so far. */
export interface CourierOrder {
  id: string;
  shopId: string;
  orderNo: number;
  status: string;
  source: string;
  customerName: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  lines: OrderLineInfo[];
  subtotal: number;
  discount: number;
  total: number;
  courierProvider: CourierProvider | null;
  consignmentId: string | null;
  trackingCode: string | null;
  courierStatus: string | null;
  courierStatusLabel: string | null;
  courierCod: number | null;
  courierWeightGrams: number | null;
  bookedAt: string | null;
  syncedAt: string | null;
  attempts: number;
}

export interface AccountInput {
  shopId: string;
  provider: CourierProvider;
  sandbox: boolean;
  verified: boolean;
  label: string | null;
  storeId: string | null;
  storeName: string | null;
  defaultWeightGrams: number;
}

export interface AccountPatch {
  status?: AccountStatus;
  storeId?: string | null;
  storeName?: string | null;
  defaultWeightGrams?: number;
  lastError?: string | null;
}

export interface AttachInput {
  provider: CourierProvider;
  consignmentId: string;
  trackingCode: string;
  cod: number;
  weightGrams: number;
  statusRaw: string;
  statusLabel: string;
}

export interface CourierDb {
  listAccounts(shopId: string): Promise<CourierAccount[]>;
  getAccount(shopId: string, provider: CourierProvider): Promise<CourierAccount | null>;
  /** The encrypted login of an account. */
  getSecret(accountId: string): Promise<string | null>;
  saveAccount(input: AccountInput): Promise<CourierAccount>;
  saveSecret(accountId: string, ciphertext: string): Promise<void>;
  updateAccount(accountId: string, patch: AccountPatch): Promise<void>;
  deleteAccount(accountId: string): Promise<void>;

  getOrder(shopId: string, orderId: string): Promise<CourierOrder | null>;
  /** Locks a confirmed order for booking. Throws a CourierError with a readable message when it cannot. */
  claim(shopId: string, orderId: string, provider: CourierProvider): Promise<CourierOrder>;
  release(orderId: string): Promise<void>;
  attach(orderId: string, input: AttachInput): Promise<CourierOrder>;
  /** Takes the parcel off a booked order and sets it back to confirmed. */
  clear(orderId: string, note: string): Promise<CourierOrder>;
  /** Saves the courier's latest word (null raw only notes that a check happened). True when the word changed. */
  recordStatus(orderId: string, raw: string | null, label: string | null): Promise<boolean>;
  applyStatus(orderId: string, status: string, note: string): Promise<"moved" | "skipped">;
  /** Active parcels that were not checked since [checkedBefore], oldest check first. */
  dueParcels(limit: number, checkedBefore: string, bookedAfter: string): Promise<CourierOrder[]>;
}
