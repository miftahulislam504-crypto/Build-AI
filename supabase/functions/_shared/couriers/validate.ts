// Checks a parcel before it is sent, with the limits each courier documents, so the owner gets a clear
// "fix this" instead of a courier error. Messages are written for the owner.
import { CourierError, type CourierProvider, type ParcelRequest } from "./types.ts";

export interface Limits {
  nameMin: number;
  nameMax: number;
  addressMin: number;
  addressMax: number;
  /** Highest cash on delivery the courier accepts. */
  codMax: number | null;
  /** Heaviest parcel, in grams. */
  weightMax: number;
}

export const LIMITS: Record<CourierProvider, Limits> = {
  steadfast: { nameMin: 1, nameMax: 100, addressMin: 1, addressMax: 250, codMax: null, weightMax: 25000 },
  pathao: { nameMin: 3, nameMax: 100, addressMin: 10, addressMax: 220, codMax: null, weightMax: 10000 },
  redx: { nameMin: 1, nameMax: 100, addressMin: 1, addressMax: 300, codMax: null, weightMax: 25000 },
  paperfly: { nameMin: 1, nameMax: 100, addressMin: 1, addressMax: 300, codMax: null, weightMax: 25000 },
  carrybee: { nameMin: 2, nameMax: 99, addressMin: 10, addressMax: 200, codMax: 100000, weightMax: 25000 },
};

const NAMES: Record<CourierProvider, string> = {
  steadfast: "Steadfast",
  pathao: "Pathao",
  redx: "RedX",
  paperfly: "Paperfly",
  carrybee: "CarryBee",
};

export function courierName(provider: CourierProvider): string {
  return NAMES[provider];
}

/** Throws a CourierError("validation") naming everything that must change. */
export function validateParcel(provider: CourierProvider, request: ParcelRequest): void {
  const limits = LIMITS[provider];
  const name = courierName(provider);
  const problems: string[] = [];

  if (!/^[A-Za-z0-9_-]+$/.test(request.reference)) problems.push("the order reference has a character the courier does not accept");
  const customer = request.recipient.name.trim();
  if (customer.length < limits.nameMin) problems.push(`the customer name is too short for ${name} (at least ${limits.nameMin} characters)`);
  if (customer.length > limits.nameMax) problems.push(`the customer name is too long for ${name} (at most ${limits.nameMax} characters)`);
  if (!/^01[3-9]\d{8}$/.test(request.recipient.phone)) problems.push("the customer phone must be 11 digits starting with 01");
  const address = request.recipient.address.trim();
  if (address.length < limits.addressMin) problems.push(`the address is too short for ${name} (at least ${limits.addressMin} characters). Add the area and the road or house`);
  if (address.length > limits.addressMax) problems.push(`the address is too long for ${name} (at most ${limits.addressMax} characters)`);
  if (!Number.isInteger(request.codAmount) || request.codAmount < 0) problems.push("the cash to collect must be a whole number of taka, 0 or more");
  if (limits.codMax !== null && request.codAmount > limits.codMax) problems.push(`${name} takes at most Tk ${limits.codMax} cash on delivery`);
  if (!Number.isInteger(request.weightGrams) || request.weightGrams < 1) problems.push("the weight must be at least 1 gram");
  if (request.weightGrams > limits.weightMax) problems.push(`${name} takes parcels up to ${limits.weightMax / 1000} kg`);

  if (problems.length > 0) {
    const text = problems.join("; ");
    throw new CourierError("validation", `Cannot book yet: ${text.charAt(0).toUpperCase()}${text.slice(1)}.`);
  }
}

/** 01XXXXXXXXX from +8801XXXXXXXXX (the form orders store). Null when it is not a Bangladesh mobile number. */
export function courierPhone(stored: string | null | undefined): string | null {
  if (!stored) return null;
  let digits = stored.replace(/[\s\-().+]/g, "");
  if (digits.startsWith("880")) digits = "0" + digits.slice(3);
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}
