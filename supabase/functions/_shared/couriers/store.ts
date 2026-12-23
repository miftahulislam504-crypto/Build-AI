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
  /** Checks of this parcel that failed in a row (S4/E3). Makes the next check wait longer. */
  syncFailures: number;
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

export type AttemptOutcome = "succeeded" | "failed" | "unknown";

/** What the database knows about earlier booking attempts of an order (S4/E2). */
export type AttemptCheck =
  | { state: "clear" }
  /** A booking started less than 5 minutes ago: courier_claim refuses a second one. */
  | { state: "running" }
  /** An earlier attempt never got an answer: a parcel may exist at the courier. */
  | {
    state: "unknown";
    attemptId: string;
    provider: CourierProvider;
    reference: string;
    /** What was sent, so a parcel found later is saved with the same numbers. */
    codAmount: number | null;
    weightGrams: number | null;
    /** When the owner pressed Book and was told to check the courier first. */
    ackAt: string | null;
  };

export interface AttemptDetail {
  errorKind?: string | null;
  httpStatus?: number | null;
  /** A short text of ours. Never a courier's answer, a login or customer data. */
  note?: string | null;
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
  /** Writes down that the courier is about to be called (the order must be claimed). Returns the attempt id. */
  attemptStart(orderId: string, provider: CourierProvider, reference: string, sent: { codAmount: number; weightGrams: number }): Promise<string>;
  /** Settles an open attempt (started or unknown). False when it was already settled. */
  attemptFinish(attemptId: string, outcome: AttemptOutcome, detail?: AttemptDetail): Promise<boolean>;
  /** Is an earlier attempt of this order still open? Marks one that never finished as unknown. */
  attemptCheck(shopId: string, orderId: string): Promise<AttemptCheck>;
  /** Remembers that the owner was told to check the courier. Returns the time of the first press (null: nothing open). */
  attemptAck(shopId: string, orderId: string): Promise<string | null>;
  attach(orderId: string, input: AttachInput): Promise<CourierOrder>;
  /** Takes the parcel off a booked order and sets it back to confirmed. */
  clear(orderId: string, note: string): Promise<CourierOrder>;
  /** Saves the courier's latest word (null raw only notes that a check happened). True when the word changed. */
  recordStatus(orderId: string, raw: string | null, label: string | null): Promise<boolean>;
  /** A check failed: notes it and counts it, so the next check waits longer. */
  syncFailed(orderId: string): Promise<void>;
  /** "held": a cancel for a parcel that is out. The order stays in transit, with its stock taken, until the parcel is back. */
  applyStatus(orderId: string, status: string, note: string): Promise<"moved" | "held" | "skipped">;
  /**
   * Active parcels that are due for a check, oldest check first. The wait is [pollMinutes], doubled for every failed
   * check in a row, at most 6 hours.
   */
  dueParcels(limit: number, pollMinutes: number, bookedAfter: string): Promise<CourierOrder[]>;

  /** Takes the right to renew the Pathao token of an account for [seconds]. False when someone else holds it. */
  leaseTry(accountId: string, holder: string, seconds: number): Promise<boolean>;
  leaseRelease(accountId: string, holder: string): Promise<void>;
  /** Saves new ciphertext only if the stored one is still [expected]. False: someone saved in between. */
  saveSecretIf(accountId: string, expected: string, ciphertext: string): Promise<boolean>;
}
