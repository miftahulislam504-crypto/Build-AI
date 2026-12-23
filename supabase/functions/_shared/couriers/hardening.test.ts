// S4 (strengthening plan, Release 4, workstream E): a booking is never made twice, a parcel that keeps failing
// is asked about less often, and one Pathao login is renewed by one request at a time. Service level, with the
// in-memory database that follows the SQL rules (testing/memory_db.ts) and a scripted courier.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCourierConfig } from "./config.ts";
import { bookParcel, type CourierServiceDeps, runCourierSweep, syncParcel } from "./service.ts";
import { MemoryCourierDb } from "./testing/memory_db.ts";
import { fakeFetch, type Route } from "./testing/fake_fetch.ts";
import { CourierError, type CourierProvider, type PathaoTokens } from "./types.ts";

const SHOP = "shop-1";
const START = Date.parse("2026-12-21T10:00:00Z");
const MIN = 60_000;

function enc(plain: string): string {
  return `enc:${Buffer.from(plain).toString("base64")}`;
}
function dec(stored: string): string {
  return Buffer.from(stored.replace(/^enc:/, ""), "base64").toString();
}

interface Env {
  db: MemoryCourierDb;
  deps: CourierServiceDeps;
  calls: ReturnType<typeof fakeFetch>["calls"];
  clock: { ms: number };
  logs: string[];
}

function setup(routes: Route[], options: { realSleep?: boolean } = {}): Env {
  const db = new MemoryCourierDb();
  const { fetch, calls } = fakeFetch(routes);
  const clock = { ms: START };
  const logs: string[] = [];
  db.now = () => new Date(clock.ms);
  const deps: CourierServiceDeps = {
    db,
    config: loadCourierConfig(() => undefined),
    fetch,
    encrypt: async (plain) => enc(plain),
    decrypt: async (stored) => dec(stored),
    now: () => new Date(clock.ms),
    sleep: options.realSleep ? (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 3))) : () => Promise.resolve(),
    log: (line) => void logs.push(line),
  };
  return { db, deps, calls, clock, logs };
}

const LOGINS: Record<CourierProvider, Record<string, string>> = {
  steadfast: { api_key: "KEY-123", secret_key: "SECRET-456" },
  pathao: { client_id: "CID-1", client_secret: "CSEC-2", username: "owner@example.test", password: "PW-SECRET-3" },
  redx: { access_token: "REDX-TOKEN-4" },
  paperfly: { username: "pf-user", password: "PF-PASS-5", api_key: "PF-KEY-6", store_name: "Main" },
  carrybee: { client_id: "CB-1", client_secret: "CB-SEC-2", client_context: "CB-CTX-3" },
};

function addAccount(env: Env, provider: CourierProvider, pathao?: PathaoTokens) {
  const account = {
    shopId: SHOP,
    provider,
    sandbox: false,
    verified: true,
    label: null,
    storeId: provider === "pathao" || provider === "redx" || provider === "carrybee" ? "7" : null,
    storeName: provider === "paperfly" ? "Main" : "Main store",
    defaultWeightGrams: 500,
  };
  const saved = env.db.accounts.find((a) => a.provider === provider && a.shopId === SHOP);
  assert.equal(saved, undefined);
  return env.db.saveAccount(account).then(async (a) => {
    await env.db.saveSecret(a.id, enc(JSON.stringify({ v: 1, fields: LOGINS[provider], ...(pathao ? { pathao } : {}) })));
    return a;
  });
}

function addOrder(env: Env, id = "o1", extra: Partial<Parameters<MemoryCourierDb["addOrder"]>[0]> = {}) {
  return env.db.addOrder({ id, shopId: SHOP, orderNo: 12, ...extra });
}

async function book(env: Env, provider: CourierProvider, extra: Partial<Parameters<typeof bookParcel>[1]> = {}) {
  return await bookParcel(env.deps, {
    shopId: SHOP,
    orderId: "o1",
    provider,
    ...(provider === "redx" ? { area: { areaId: 1, areaName: "Banani" } } : {}),
    ...extra,
  });
}

async function failsWith(promise: Promise<unknown>, pattern: RegExp): Promise<CourierError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof CourierError, `expected a CourierError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return error;
  }
  assert.fail("expected an error");
}

const posts = (env: Env) => env.calls.filter((c) => c.method === "POST");

const REDX_OK: Route = { method: "POST", match: "/parcel", reply: { body: { tracking_id: "RX123" } } };
const REDX_TIMEOUT: Route = { method: "POST", match: "/parcel", reply: { throws: true } };

// ---------------------------------------------------------------------------
// E2: a booking that got no answer is never repeated blindly
// ---------------------------------------------------------------------------

test("E2: a timeout keeps the order locked, writes the attempt as unknown and sends nothing more", async () => {
  const env = setup([REDX_TIMEOUT]);
  await addAccount(env, "redx");
  addOrder(env);
  const error = await failsWith(book(env, "redx"), /Could not reach RedX/);
  assert.equal(error.ambiguous, true);
  assert.equal(env.db.attempts.length, 1);
  assert.deepEqual(
    { status: env.db.attempts[0].status, reference: env.db.attempts[0].reference, errorKind: env.db.attempts[0].errorKind, cod: env.db.attempts[0].codAmount },
    { status: "unknown", reference: "BAI-12", errorKind: "unavailable", cod: 2500 },
  );
  assert.equal(env.db.order("o1").courierStatus, "booking");

  env.clock.ms += 2 * MIN;
  await failsWith(book(env, "redx"), /already running/);
  assert.equal(posts(env).length, 1, "the courier was called once");
});

test("E2: a server error (502, 504, 500) on a booking is as unknown as a timeout; 503 and 429 are a clear no", async () => {
  for (const [status, unknown] of [[502, true], [504, true], [500, true], [503, false], [429, false]] as const) {
    const env = setup([{ method: "POST", match: "/parcel", reply: { status, body: { message: "x" } } }]);
    await addAccount(env, "redx");
    addOrder(env);
    const error = await failsWith(book(env, "redx"), /RedX/);
    assert.equal(error.ambiguous, unknown, `status ${status}`);
    assert.equal(env.db.attempts[0].status, unknown ? "unknown" : "failed", `status ${status}`);
    assert.equal(env.db.attempts[0].httpStatus, status);
    assert.equal(env.db.order("o1").courierStatus, unknown ? "booking" : null, `status ${status}`);
  }
});

test("E2: a clear refusal frees the order and is written as failed, with the kind and the HTTP code only", async () => {
  const env = setup([{ method: "POST", match: "/parcel", reply: { status: 422, body: { message: "address too short", secret: "do-not-store" } } }]);
  await addAccount(env, "redx");
  addOrder(env);
  const error = await failsWith(book(env, "redx"), /did not accept the parcel/);
  assert.equal(error.ambiguous, false);
  const [attempt] = env.db.attempts;
  assert.equal(attempt.status, "failed");
  assert.equal(attempt.errorKind, "validation");
  assert.equal(attempt.httpStatus, 422);
  assert.equal(env.db.order("o1").courierStatus, null);
  assert.ok(!JSON.stringify(env.db.attempts).includes("do-not-store"));
  for (const word of Object.values(LOGINS.redx)) assert.ok(!JSON.stringify(env.db.attempts).includes(word));
});

test("E2: a courier without a look-up: the first press of Book explains, a second press 10 s to 15 min later books", async () => {
  const env = setup([REDX_TIMEOUT]);
  await addAccount(env, "redx");
  addOrder(env);
  await failsWith(book(env, "redx"), /Could not reach/);
  env.clock.ms += 6 * MIN;

  const first = await failsWith(book(env, "redx"), /look for BAI-12/);
  assert.equal(first.ambiguous, false);
  assert.match(first.message, /RedX did not answer/);
  assert.match(first.message, /press Book again/);
  assert.equal(posts(env).length, 1, "the explaining press sends nothing");
  assert.equal(env.db.attempts[0].ackAt !== null, true);
  assert.equal(env.db.order("o1").courierStatus, "booking");

  env.clock.ms += 3_000;
  await failsWith(book(env, "redx"), /look for BAI-12/);
  assert.equal(posts(env).length, 1, "a quick second tap is not a confirmation");

  env.clock.ms += 20_000;
  env.deps.fetch = fakeFetch([REDX_OK]).fetch;
  const done = await book(env, "redx");
  assert.equal(done.parcel.trackingCode, "RX123");
  assert.equal(env.db.order("o1").status, "booked");
  const [old, fresh] = env.db.attempts;
  assert.equal(old.status, "failed");
  assert.match(old.note ?? "", /owner checked/);
  assert.equal(fresh.status, "succeeded");
  assert.equal(fresh.reference, old.reference, "the same reference again, so a courier that dedupes can say so");
});

test("E2: a confirmation older than 15 minutes counts for nothing", async () => {
  const env = setup([REDX_TIMEOUT]);
  await addAccount(env, "redx");
  addOrder(env);
  await failsWith(book(env, "redx"), /Could not reach/);
  env.clock.ms += 6 * MIN;
  await failsWith(book(env, "redx"), /look for BAI-12/);
  env.clock.ms += 20 * MIN;
  await failsWith(book(env, "redx"), /look for BAI-12/);
  assert.equal(posts(env).length, 1);
  env.clock.ms += 15_000;
  env.deps.fetch = fakeFetch([REDX_OK]).fetch;
  await book(env, "redx");
  assert.equal(env.db.order("o1").status, "booked");
});

test("E2: the explanation names the courier that was called, also when another one is chosen now", async () => {
  const env = setup([REDX_TIMEOUT]);
  await addAccount(env, "redx");
  await addAccount(env, "carrybee");
  addOrder(env);
  await failsWith(book(env, "redx"), /Could not reach/);
  env.clock.ms += 6 * MIN;
  await failsWith(book(env, "carrybee"), /RedX did not answer.*BAI-12/);
  assert.equal(posts(env).length, 1);
});

const STEADFAST_TIMEOUT: Route = { method: "POST", match: "/create_order", reply: { throws: true } };

test("E2: Steadfast is asked for the reference; a parcel found is saved and nothing is booked again", async () => {
  const env = setup([
    STEADFAST_TIMEOUT,
    { match: "/status_by_invoice/BAI-12", reply: { body: { status: 200, delivery_status: "in_review" } } },
    { match: "/status_by_cid/", reply: { status: 500 } },
  ]);
  await addAccount(env, "steadfast");
  addOrder(env);
  await failsWith(book(env, "steadfast"), /Could not reach Steadfast/);
  env.clock.ms += 6 * MIN;

  const outcome = await book(env, "steadfast");
  assert.equal(outcome.order.status, "booked");
  assert.equal(outcome.order.consignmentId, "BAI-12");
  assert.equal(outcome.order.courierCod, 2500, "the numbers of the first try are kept");
  assert.match(outcome.parcel.statusLabel, /Found from the earlier try/);
  assert.equal(posts(env).length, 1, "create_order was called once, the look-up is a GET");
  assert.equal(env.db.attempts[0].status, "succeeded");
  assert.match(env.db.attempts[0].note ?? "", /found at the courier/);

  // Later checks of that parcel use the invoice look-up, not the numeric id.
  env.calls.length = 0;
  env.clock.ms += 40 * MIN;
  const sync = await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(sync.error, null);
  assert.ok(env.calls.some((c) => c.url.includes("/status_by_invoice/BAI-12")));
  assert.ok(!env.calls.some((c) => c.url.includes("/status_by_cid/")));
});

test("E2: Steadfast says clearly that it has no such parcel: the order is booked again, with the same reference", async () => {
  const env = setup([
    STEADFAST_TIMEOUT,
    { match: "/status_by_invoice/", reply: { status: 404, body: { status: 404, message: "Not found" } } },
  ]);
  await addAccount(env, "steadfast");
  addOrder(env);
  await failsWith(book(env, "steadfast"), /Could not reach Steadfast/);
  env.clock.ms += 6 * MIN;
  env.deps.fetch = fakeFetch([
    { match: "/status_by_invoice/", reply: { status: 404, body: { status: 404, message: "Not found" } } },
    { method: "POST", match: "/create_order", reply: { body: { status: 200, consignment: { consignment_id: 99, tracking_code: "TRK99", status: "in_review" } } } },
  ]).fetch;
  const outcome = await book(env, "steadfast");
  assert.equal(outcome.parcel.trackingCode, "TRK99");
  assert.equal(env.db.attempts[0].status, "failed");
  assert.match(env.db.attempts[0].note ?? "", /no parcel under this reference/);
  assert.equal(env.db.attempts[1].reference, "BAI-12");
  assert.equal(env.db.attempts[1].status, "succeeded");
});

test("E2: a 404 that is not an answer of the API (a gateway page) does not prove the parcel is missing", async () => {
  const env = setup([STEADFAST_TIMEOUT]);
  await addAccount(env, "steadfast");
  addOrder(env);
  await failsWith(book(env, "steadfast"), /Could not reach/);
  env.clock.ms += 6 * MIN;
  env.deps.fetch = fakeFetch([{ match: "/status_by_invoice/", reply: { status: 404 } }]).fetch;
  await failsWith(book(env, "steadfast"), /look for BAI-12/);
  assert.equal(env.db.attempts[0].status, "unknown");
});

test("E2: when Steadfast cannot answer the look-up (503), the owner decides, as with any courier", async () => {
  const env = setup([STEADFAST_TIMEOUT]);
  await addAccount(env, "steadfast");
  addOrder(env);
  await failsWith(book(env, "steadfast"), /Could not reach/);
  env.clock.ms += 6 * MIN;
  env.deps.fetch = fakeFetch([{ match: "/status_by_invoice/", reply: { status: 503 } }]).fetch;
  await failsWith(book(env, "steadfast"), /look for BAI-12/);
  assert.equal(env.db.order("o1").courierStatus, "booking");
});

test("E2: a parcel the courier made but that could not be saved here is unknown, and is found again later", async () => {
  const env = setup([
    { method: "POST", match: "/create_order", reply: { body: { status: 200, consignment: { consignment_id: 5, tracking_code: "TRK5", status: "in_review" } } } },
    { match: "/status_by_invoice/", reply: { body: { status: 200, delivery_status: "pending" } } },
  ]);
  await addAccount(env, "steadfast");
  addOrder(env);
  env.db.failNextAttach = true;
  const error = await failsWith(book(env, "steadfast"), /made the parcel \(TRK5\).*do not book it again/);
  assert.equal(error.ambiguous, true);
  assert.equal(env.db.attempts[0].status, "unknown");
  assert.match(env.db.attempts[0].note ?? "", /not saved/);
  env.clock.ms += 6 * MIN;
  const outcome = await book(env, "steadfast");
  assert.equal(outcome.order.status, "booked");
  assert.equal(posts(env).length, 1);
});

test("E2: a function that died before writing an outcome leaves a started attempt that is read as unknown", async () => {
  const env = setup([REDX_OK]);
  const account = await addAccount(env, "redx");
  addOrder(env);
  await env.db.claim(SHOP, "o1", "redx");
  await env.db.attemptStart("o1", "redx", "BAI-12", { codAmount: 2500, weightGrams: 500 });
  assert.equal(account.provider, "redx");
  assert.equal((await env.db.attemptCheck(SHOP, "o1")).state, "running");
  env.clock.ms += 6 * MIN;
  const check = await env.db.attemptCheck(SHOP, "o1");
  assert.equal(check.state, "unknown");
  assert.equal(env.db.attempts[0].status, "unknown");
  await failsWith(book(env, "redx"), /look for BAI-12/);
  assert.equal(posts(env).length, 0);
});

test("E2: an order that already has its parcel is never held back by an old open attempt", async () => {
  const env = setup([REDX_OK]);
  await addAccount(env, "redx");
  addOrder(env);
  await book(env, "redx");
  env.db.attempts.push({ ...env.db.attempts[0], id: "att-old", status: "unknown", ackAt: null });
  assert.equal((await env.db.attemptCheck(SHOP, "o1")).state, "clear");
  assert.equal(env.db.attempts[1].status, "succeeded");
});

test("E2: a second book of a booked order and two quick taps make one parcel", async () => {
  const env = setup([REDX_OK]);
  await addAccount(env, "redx");
  addOrder(env);
  const [a, b] = await Promise.allSettled([book(env, "redx"), book(env, "redx")]);
  assert.equal([a, b].filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(posts(env).length, 1);
  await failsWith(book(env, "redx"), /already booked|Only a confirmed order/);
  assert.equal(posts(env).length, 1);
});

// ---------------------------------------------------------------------------
// E2: the cash to collect is checked against the order total
// ---------------------------------------------------------------------------

test("E2: the cash to collect defaults to the order total and never goes above it", async () => {
  for (const [cod, expected] of [[undefined, 2500], [0, 0], [1200, 1200], [2500, 2500]] as const) {
    const env = setup([REDX_OK]);
    await addAccount(env, "redx");
    addOrder(env);
    await book(env, "redx", cod === undefined ? {} : { codAmount: cod });
    assert.equal((posts(env)[0].body as Record<string, unknown>)["cash_collection_amount"], String(expected));
    assert.equal(env.db.order("o1").courierCod, expected);
  }
  for (const cod of [2501, 99999, -1, 10.5]) {
    const env = setup([REDX_OK]);
    await addAccount(env, "redx");
    addOrder(env);
    await failsWith(book(env, "redx", { codAmount: cod }), /cannot be more than the order total \(Tk 2500\)/);
    assert.equal(env.calls.length, 0, `cod ${cod}: nothing was sent`);
    assert.equal(env.db.order("o1").courierStatus, null, `cod ${cod}: the order is free again`);
    assert.equal(env.db.attempts.length, 0);
  }
});

// ---------------------------------------------------------------------------
// E3: a parcel that keeps failing is asked about less often
// ---------------------------------------------------------------------------

async function bookedRedx(routes: Route[]) {
  const env = setup([REDX_OK, ...routes]);
  await addAccount(env, "redx");
  addOrder(env);
  await book(env, "redx");
  env.calls.length = 0;
  return env;
}

test("E3: the wait between checks doubles with every failed check, and one good answer resets it", async () => {
  const env = await bookedRedx([{ match: "/parcel/info/", reply: { status: 503 } }]);
  const due = async () => (await env.db.dueParcels(40, 30, "2000-01-01T00:00:00Z")).length === 1;

  env.clock.ms += 31 * MIN;
  assert.equal(await due(), true);
  let result = await runCourierSweep(env.deps);
  assert.equal(result.failed, 1);
  assert.equal(env.db.order("o1").syncFailures, 1);

  env.clock.ms += 31 * MIN;
  assert.equal(await due(), false, "one failure: 60 minutes");
  env.clock.ms += 30 * MIN;
  assert.equal(await due(), true);
  result = await runCourierSweep(env.deps);
  assert.equal(env.db.order("o1").syncFailures, 2);

  env.clock.ms += 100 * MIN;
  assert.equal(await due(), false, "two failures: 120 minutes");
  env.clock.ms += 21 * MIN;
  assert.equal(await due(), true);

  // The courier is back.
  env.deps.fetch = fakeFetch([{ match: "/parcel/info/", reply: { body: { parcel: { status: "ready-for-delivery" } } } }]).fetch;
  result = await runCourierSweep(env.deps);
  assert.equal(result.failed, 0);
  assert.equal(env.db.order("o1").syncFailures, 0);
  env.clock.ms += 31 * MIN;
  assert.equal(await due(), true, "back to the normal pace");
});

test("E3: a courier that is down never moves the order and never shows a made-up status", async () => {
  const env = await bookedRedx([{ match: "/parcel/info/", reply: { status: 502 } }]);
  env.clock.ms += 31 * MIN;
  const before = { status: env.db.order("o1").status, courier: env.db.order("o1").courierStatus };
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.match(outcome.error ?? "", /RedX/);
  assert.equal(outcome.raw, null);
  assert.deepEqual({ status: env.db.order("o1").status, courier: env.db.order("o1").courierStatus }, before);
  assert.deepEqual(env.db.stockReturned, []);
});

test("E3: a Paperfly answer that carries an error code is not a status, so it cannot make a delivered parcel look booked", async () => {
  const env = setup([
    { method: "POST", match: "new_order_v2", reply: { body: { response_code: 200, tracking_number: "PF77" } } },
    { method: "POST", match: "API-Order-Tracking", reply: { body: { response_code: 404, message: "No data" } } },
  ]);
  await addAccount(env, "paperfly");
  addOrder(env);
  await book(env, "paperfly");
  await env.db.applyStatus("o1", "in_transit", "picked");
  await env.db.recordStatus("o1", "in_transit", "In transit");
  env.clock.ms += 31 * MIN;
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.match(outcome.error ?? "", /no status/);
  assert.equal(env.db.order("o1").courierStatus, "in_transit");
  assert.equal(env.db.order("o1").syncFailures, 1);
});

test("E3: a late 'pending' after delivery changes nothing: orders never go backwards", async () => {
  const env = await bookedRedx([{ match: "/parcel/info/", reply: [{ body: { parcel: { status: "delivered" } } }, { body: { parcel: { status: "pickup-pending" } } }] }]);
  env.clock.ms += 31 * MIN;
  await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(env.db.order("o1").status, "delivered");
  env.clock.ms += 31 * MIN;
  const late = await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(late.changed, false);
  assert.equal(env.db.order("o1").status, "delivered");
});

// ---------------------------------------------------------------------------
// E4: one Pathao token renewal at a time; no overwrite of a new login
// ---------------------------------------------------------------------------

const OLD_TOKENS: PathaoTokens = { accessToken: "old-access", refreshToken: "old-refresh", expiresAt: new Date(START - 10 * MIN).toISOString() };
const issueReply = (access: string) => ({ body: { access_token: access, refresh_token: `${access}-refresh`, expires_in: 3600 } });

async function pathaoOrderEnv(routes: Route[], options: { realSleep?: boolean } = {}) {
  const env = setup(routes, options);
  const account = await addAccount(env, "pathao", OLD_TOKENS);
  // Two parcels already booked, so two checks can run side by side.
  for (const id of ["o1", "o2"]) {
    addOrder(env, id, {
      orderNo: id === "o1" ? 12 : 13,
      status: "booked",
      courierProvider: "pathao",
      consignmentId: `C-${id}`,
      courierStatus: "Pending",
      bookedAt: new Date(START - MIN).toISOString(),
      syncedAt: new Date(START - 60 * MIN).toISOString(),
    });
  }
  return { env, account };
}

const infoRoute = (): Route => ({ match: "/info", reply: { body: { data: { order_status_slug: "Pending" } } } });
const issueCalls = (env: Env) => env.calls.filter((c) => c.url.includes("/issue-token"));
const stored = async (env: Env, accountId: string) => JSON.parse(dec((await env.db.getSecret(accountId))!)) as { fields: Record<string, string>; pathao?: PathaoTokens };

test("E4: two checks at the same moment with an expired token renew once; both succeed with the new token", async () => {
  const { env, account } = await pathaoOrderEnv([{ method: "POST", match: "/issue-token", reply: issueReply("new-access") }, infoRoute()], { realSleep: true });
  const [a, b] = await Promise.all([syncParcel(env.deps, env.db.order("o1")), syncParcel(env.deps, env.db.order("o2"))]);
  assert.equal(a.error, null);
  assert.equal(b.error, null);
  assert.equal(issueCalls(env).length, 1, "one login call for two requests");
  const infoCalls = env.calls.filter((c) => c.url.includes("/info"));
  assert.equal(infoCalls.length, 2);
  for (const call of infoCalls) assert.equal(call.headers["Authorization"], "Bearer new-access");
  assert.equal((await stored(env, account.id)).pathao?.accessToken, "new-access");
  assert.equal(env.db.leases.size, 0, "the lease is given back");
});

test("E4: the renewal uses the refresh token first and the lease is given back also when it fails", async () => {
  const { env, account } = await pathaoOrderEnv([
    { method: "POST", match: "/issue-token", reply: (call) => ((call.body as Record<string, string>).grant_type === "refresh_token" ? { status: 400, body: { message: "bad refresh" } } : issueReply("pw-access")) },
    infoRoute(),
  ]);
  const ok = await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(ok.error, null);
  assert.deepEqual(issueCalls(env).map((c) => (c.body as Record<string, string>).grant_type), ["refresh_token", "password"]);
  assert.equal(env.db.leases.size, 0);
  assert.equal((await stored(env, account.id)).pathao?.accessToken, "pw-access");

  const down = await pathaoOrderEnv([{ method: "POST", match: "/issue-token", reply: { status: 503 } }, infoRoute()]);
  const failed = await syncParcel(down.env.deps, down.env.db.order("o1"));
  assert.match(failed.error ?? "", /Pathao/);
  assert.equal(down.env.db.leases.size, 0, "a failed renewal does not keep the lease");
});

test("E4: a lease held by someone else for good gives a clear answer after a few seconds, not a second renewal", async () => {
  const { env, account } = await pathaoOrderEnv([{ method: "POST", match: "/issue-token", reply: issueReply("never") }, infoRoute()]);
  env.db.leases.set(account.id, { holder: "other-worker", until: START + 60_000 });
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.match(outcome.error ?? "", /signing in for another request/);
  assert.equal(issueCalls(env).length, 0);
  assert.ok(env.db.leaseRefusals >= 8);
  assert.equal(env.db.leases.get(account.id)?.holder, "other-worker", "a lease that is not ours is left alone");
});

test("E4: a lease whose time ran out (a worker that died) is taken over", async () => {
  const { env, account } = await pathaoOrderEnv([{ method: "POST", match: "/issue-token", reply: issueReply("after-crash") }, infoRoute()]);
  env.db.leases.set(account.id, { holder: "dead-worker", until: START - 1000 });
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(outcome.error, null);
  assert.equal(issueCalls(env).length, 1);
});

test("E4: a token renewed while the owner connected again does not bring the old login back", async () => {
  const { env, account } = await pathaoOrderEnv([
    {
      method: "POST",
      match: "/issue-token",
      reply: () => {
        // The owner saves a new password while the renewal is on its way.
        env.db.secrets.set(account.id, enc(JSON.stringify({ v: 1, fields: { ...LOGINS.pathao, password: "NEW-PASSWORD" } })));
        return issueReply("late-access");
      },
    },
    infoRoute(),
  ]);
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(outcome.error, null, "this call still works with the token it got");
  const after = await stored(env, account.id);
  assert.equal(after.fields["password"], "NEW-PASSWORD");
  assert.equal(after.pathao, undefined, "and the stale token pair is not written over the new login");
});

test("E4: a renewal that finishes after a disconnect does not create the login again", async () => {
  const { env, account } = await pathaoOrderEnv([
    {
      method: "POST",
      match: "/issue-token",
      reply: () => {
        void env.db.deleteAccount(account.id);
        return issueReply("orphan");
      },
    },
    infoRoute(),
  ]);
  await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(env.db.secrets.size, 0);
  assert.equal(env.db.leases.size, 0);
});

test("E4: a failure to save the new token does not break the call that needed it", async () => {
  const { env } = await pathaoOrderEnv([{ method: "POST", match: "/issue-token", reply: issueReply("fresh") }, infoRoute()]);
  env.db.saveSecretIf = async () => {
    throw new Error("database down");
  };
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.equal(outcome.error, null);
});

test("E4: a lost answer to the Pathao login is not 'a parcel may exist': the order is freed", async () => {
  const env = setup([{ method: "POST", match: "/issue-token", reply: { throws: true } }]);
  await addAccount(env, "pathao", OLD_TOKENS);
  addOrder(env);
  const error = await failsWith(book(env, "pathao"), /Could not reach Pathao/);
  assert.equal(error.ambiguous, false);
  assert.equal(env.db.order("o1").courierStatus, null);
  assert.equal(env.db.attempts[0].status, "failed");
  assert.equal(posts(env).filter((c) => c.url.includes("/orders")).length, 0, "no booking was sent");
});

test("E4: disconnecting removes the login, its tokens and its lease", async () => {
  const { env, account } = await pathaoOrderEnv([{ method: "POST", match: "/issue-token", reply: issueReply("x") }, infoRoute()]);
  env.db.leases.set(account.id, { holder: "w", until: START + 30_000 });
  await env.db.deleteAccount(account.id);
  assert.equal(env.db.secrets.size, 0);
  assert.equal(env.db.leases.size, 0);
  const outcome = await syncParcel(env.deps, env.db.order("o1"));
  assert.match(outcome.error ?? "", /no longer connected/);
  assert.equal(env.db.order("o1").syncFailures, 1, "a parcel that cannot be followed backs off too");
});
