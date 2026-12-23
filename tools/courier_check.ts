// Tries one courier account with the real adapters, step by step. This is the test workflow of the strengthening
// plan (Release 4, workstream E): nothing in the repository has ever talked to a real courier, so this is how you
// find out, with your own account, whether the login, the stores, a test parcel, its status and (where there is
// one) the look-up by our reference really work. Every step prints what happened; no login is ever printed.
//
//   COURIER_LOGIN='{"api_key":"...","secret_key":"..."}' \
//     node --experimental-strip-types tools/courier_check.ts steadfast
//
// First argument: steadfast | pathao | redx | paperfly | carrybee
// The login: JSON in the environment variable COURIER_LOGIN (the fields of the courier's connect form, see
// supabase/functions/_shared/couriers/registry.ts), or --login-file path.json.
//
// Steps (each only when asked for):
//   (always)            connect: checks the login and lists the pickup stores
//   --sandbox           use the courier's test server (Pathao, RedX, CarryBee have one; Steadfast and Paperfly do not)
//   --lookup BAI-12     ask the courier for a parcel by our reference (only Steadfast has this call)
//   --status ID         read the status of a parcel (its consignment id; for Paperfly its reference)
//   --book              book ONE test parcel with the reference BAI-TEST-<time>. On a courier without a test server
//                       this is a REAL parcel: a rider may come. It needs --yes. It needs --phone and --address
//                       (a person you control), and --store ID where the courier has stores, --area ID:NAME for RedX.
//   --cancel            after --book: try to cancel the test parcel through the API
//   --cod N             cash to collect on the test parcel (default 0)
//
// Exit code 1 when any step failed. Settings: COURIER_<NAME>_URL and COURIER_<NAME>_SANDBOX_URL as in production.
import { readFileSync } from "node:fs";
import { loadCourierConfig } from "../supabase/functions/_shared/couriers/config.ts";
import { checkCredentials, createAdapter, providerInfo } from "../supabase/functions/_shared/couriers/registry.ts";
import { COURIER_PROVIDERS, CourierError, type CourierAdapter, type ParcelRequest, isCourierProvider } from "../supabase/functions/_shared/couriers/types.ts";

function usage(message?: string): never {
  if (message) console.error(`${message}\n`);
  console.error("Usage: COURIER_LOGIN='{...}' node --experimental-strip-types tools/courier_check.ts <" + COURIER_PROVIDERS.join("|") + "> [options]");
  console.error("Options: --sandbox --lookup REF --status ID --book --yes --cancel --phone 01XXXXXXXXX --address TEXT --store ID --area ID:NAME --cod N --login-file FILE");
  console.error("Read the header of tools/courier_check.ts first: --book on a courier without a test server makes a real parcel.");
  process.exit(message ? 2 : 0);
}

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help") || args.includes("-h")) usage();
const provider = args[0];
if (!isCourierProvider(provider)) usage(`"${provider}" is not a courier. Use one of: ${COURIER_PROVIDERS.join(", ")}.`);

function flag(name: string): boolean {
  return args.includes(name);
}
function value(name: string): string | null {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : null;
}

const sandbox = flag("--sandbox");
const config = loadCourierConfig((name) => process.env[name]);
const info = providerInfo(provider, config);
if (sandbox && !info.hasSandbox) usage(`${info.name} has no test server. Run without --sandbox; the steps that change something are explained in the header.`);

const loginText = value("--login-file") ? readFileSync(value("--login-file") as string, "utf8") : process.env["COURIER_LOGIN"];
if (!loginText) usage(`Give the login of ${info.name} as JSON in COURIER_LOGIN (fields: ${info.fields.map((f) => f.key).join(", ")}).`);
let loginJson: unknown;
try {
  loginJson = JSON.parse(loginText);
} catch {
  usage("COURIER_LOGIN is not valid JSON.");
}
const checked = checkCredentials(provider, loginJson);
if (!checked.ok) usage(checked.error);

// Every call has the same time limit as in production.
const timedFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(config.timeoutMs) });

const adapter: CourierAdapter = createAdapter(provider, sandbox, checked.secret, { config, fetch: timedFetch });

let failed = 0;

/** Runs one step and prints the result. An error shows its kind and whether a parcel may exist; never a login. */
async function step<T>(name: string, run: () => Promise<T>, show: (result: T) => string): Promise<T | null> {
  try {
    const result = await run();
    console.log(`ok     ${name}: ${show(result)}`);
    return result;
  } catch (error) {
    failed += 1;
    if (error instanceof CourierError) {
      console.log(`FAILED ${name}: [${error.kind}${error.status ? ` ${error.status}` : ""}${error.ambiguous ? ", a parcel may exist" : ""}] ${error.message}`);
    } else {
      console.log(`FAILED ${name}: unexpected error (${error instanceof Error ? error.name : "unknown"})`);
    }
    return null;
  }
}

console.log(`${info.name}${sandbox ? " (test server)" : ""}`);
const connected = await step("connect", () => adapter.connect(), (r) =>
  `${r.verified ? "login accepted" : "login saved but not testable"}; ${r.stores.length} store(s)${r.stores.length ? ": " + r.stores.map((s) => `${s.id}=${s.name}`).join(", ") : ""}${r.message ? ` (${r.message})` : ""}`);

const lookup = value("--lookup");
if (lookup) {
  if (!adapter.findByReference) {
    console.log(`skip   lookup: ${info.name} has no look-up by our reference; a booking that gets no answer is settled by the owner (docs/runbooks/courier-booking.md).`);
  } else {
    const find = adapter.findByReference.bind(adapter);
    await step(`lookup ${lookup}`, () => find(lookup), (r) => (r.found ? `FOUND, status "${r.parcel.statusRaw}"` : "no such parcel (a clear answer)"));
  }
}

const statusId = value("--status");
if (statusId) {
  await step(`status ${statusId}`, () => adapter.getStatus({ consignmentId: statusId, trackingCode: statusId, reference: statusId }), (r) =>
    `word "${r.raw}" -> "${r.label}", moves the order to: ${r.move ?? "nothing"}${r.partial ? " (partial)" : ""}`);
}

if (flag("--book")) {
  const phone = value("--phone");
  const address = value("--address");
  if (!phone || !address) usage("--book needs --phone and --address of a person you control.");
  if (!sandbox && !flag("--yes")) {
    usage(`${info.name} has no test server, so --book makes a REAL parcel and a rider may come. Add --yes if you mean it.`);
  }
  const store = value("--store");
  const area = value("--area");
  const [areaId, ...areaName] = (area ?? "").split(":");
  const reference = `BAI-TEST-${Math.floor(Date.now() / 1000)}`;
  const request: ParcelRequest = {
    reference,
    orderNo: 0,
    recipient: { name: "EZ Sales AI test", phone, address },
    codAmount: Number(value("--cod") ?? "0"),
    declaredValue: 100,
    weightGrams: 500,
    itemCount: 1,
    itemDescription: "Test parcel, do not deliver",
    note: "Test parcel from EZ Sales AI",
    store: { id: store ?? connected?.stores[0]?.id ?? null, name: provider === "paperfly" ? (checked.storeName ?? null) : (connected?.stores[0]?.name ?? null) },
    area: areaId && Number.isInteger(Number(areaId)) ? { areaId: Number(areaId), areaName: areaName.join(":") || "area" } : null,
  };
  const parcel = await step(`book ${reference}`, () => adapter.createParcel(request), (r) =>
    `consignment ${r.consignmentId}, tracking ${r.trackingCode}, word "${r.statusRaw}"`);
  if (parcel) {
    await step("status of the new parcel", () => adapter.getStatus({ consignmentId: parcel.consignmentId, trackingCode: parcel.trackingCode, reference }), (r) =>
      `word "${r.raw}" -> "${r.label}", moves the order to: ${r.move ?? "nothing"}`);
    if (adapter.findByReference) {
      const find = adapter.findByReference.bind(adapter);
      await step(`lookup ${reference}`, () => find(reference), (r) => (r.found ? `FOUND, status "${r.parcel.statusRaw}"` : "NOT FOUND although it was just booked: the look-up does not work as assumed"));
    }
    if (flag("--cancel")) {
      await step("cancel", () => adapter.cancel({ consignmentId: parcel.consignmentId, trackingCode: parcel.trackingCode, reference }), (r) =>
        `${r.ok ? (r.confirmed ? "cancelled" : "request accepted, not yet confirmed") : "not cancelled"}: ${r.message}`);
    } else {
      console.log(`note   the test parcel ${reference} (${parcel.trackingCode}) is still booked. Cancel it in the ${info.name} panel${info.canCancel ? " or run again with --cancel after --book" : ""}.`);
    }
  }
}

console.log(failed === 0 ? "\nAll steps passed." : `\n${failed} step(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
