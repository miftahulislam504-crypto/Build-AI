// Types for the fraud check network (Phase 8).
//
// The network only ever answers with numbers and a flag. Nothing in these types can carry a name, an
// address, an order or the shop that reported: that is by design, see docs/phases/PHASE-8.md.

export type FraudOutcome = "delivered" | "cancelled" | "returned";

/** What the database says about one phone number. */
export interface NetworkCheck {
  /** False when the server has no hash key yet: the network is off and nothing is answered. */
  ready: boolean;
  /** False when the text is not a valid Bangladesh mobile number. */
  valid: boolean;
  /** The normalized number (+8801XXXXXXXXX), null when not valid. */
  phone: string | null;
  delivered: number;
  cancelled: number;
  returned: number;
  /** Several cancelled parcels: a warning for the owner, never a block. */
  flagged: boolean;
}

export interface LookupQuota {
  allowed: boolean;
  used: number;
  limit: number;
}

export type AppealRefusal = "invalid" | "not_ready" | "limit";
export type AppealResult = { ok: true } | { ok: false; reason: AppealRefusal };

/** Step 1 of a customer appeal. "send" false means no code was made (nothing on record, or too many codes today). */
export type AppealStartResult = { ok: true; send: boolean } | { ok: false; reason: "invalid" | "not_ready" | "busy" };

/** Step 2 of a customer appeal. "code" covers a wrong, expired, used or never-sent code. */
export type AppealVerifyResult = { ok: true } | { ok: false; reason: "invalid" | "not_ready" | "code" | "limit" };

/** The database calls the network needs. The real one uses the service role (db.ts). */
export interface FraudDb {
  check(phone: string): Promise<NetworkCheck>;
  consumeLookup(shopId: string): Promise<LookupQuota>;
  lookupStatus(shopId: string): Promise<{ used: number; limit: number }>;
  submitAppeal(input: { shopId: string; phone: string; message: string; contact: string | null }): Promise<AppealResult>;
  /** A customer asks for an SMS code for a number. The code is made by the caller and stored only as a hash. */
  appealStart(phone: string, code: string): Promise<AppealStartResult>;
  /** A customer sends the code with the appeal. */
  appealVerify(input: { phone: string; code: string; message: string; contact: string | null }): Promise<AppealVerifyResult>;
}

/** What the AI agent gets back when it checks an order's phone number. */
export interface NetworkRisk {
  flagged: boolean;
  delivered: number;
  cancelled: number;
  returned: number;
}
