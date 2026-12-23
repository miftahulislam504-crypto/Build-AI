// S4 (strengthening plan, Release 4, E1 and the "done" list of workstream E): the same questions asked of all five
// couriers through the same entry point the Edge Functions use (createAdapter): a refused login, an expired login,
// a timeout, a server error on a booking, a repeated booking, an unknown status word, and a status word table.
// Nothing here talks to a real courier: the answers are scripted from each courier's documentation as written
// in docs/phases/PHASE-7.md.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCourierConfig } from "./config.ts";
import { createAdapter } from "./registry.ts";
import { carrybeeStatus, paperflyStatus, pathaoStatus, redxStatus, steadfastStatus } from "./status.ts";
import { fakeFetch, type Reply, type Route } from "./testing/fake_fetch.ts";
import { COURIER_PROVIDERS, CourierError, type CourierProvider, type OrderMove, type ParcelRef, type ParcelRequest } from "./types.ts";

const SECRETS: Record<CourierProvider, Record<string, string>> = {
  steadfast: { api_key: "KEY-123", secret_key: "SECRET-456" },
  pathao: { client_id: "CID-1", client_secret: "CSEC-2", username: "owner@example.test", password: "PW-SECRET-3" },
  redx: { access_token: "REDX-TOKEN-4" },
  paperfly: { username: "pf-user", password: "PF-PASS-5", api_key: "PF-KEY-6", store_name: "Main" },
  carrybee: { client_id: "CB-1", client_secret: "CB-SEC-2", client_context: "CB-CTX-3" },
};

interface Case {
  /** The booking call and what a good answer to it looks like. */
  book: { method: "POST"; match: string; ok: unknown };
  /** The status read and a good answer. */
  read: { method: "GET" | "POST"; match: string; ok: unknown };
  ref: ParcelRef;
  request: Partial<ParcelRequest>;
}

const CASES: Record<CourierProvider, Case> = {
  steadfast: {
    book: { method: "POST", match: "/create_order", ok: { status: 200, consignment: { consignment_id: 1424107, tracking_code: "15BAEB8A", status: "in_review" } } },
    read: { method: "GET", match: "/status_by_cid/", ok: { status: 200, delivery_status: "pending" } },
    ref: { consignmentId: "1424107", trackingCode: "15BAEB8A", reference: "BAI-12" },
    request: {},
  },
  pathao: {
    book: { method: "POST", match: "/aladdin/api/v1/orders", ok: { data: { consignment_id: "DL12", order_status: "Pending" } } },
    read: { method: "GET", match: "/info", ok: { data: { order_status_slug: "Pending" } } },
    ref: { consignmentId: "DL12", trackingCode: "DL12", reference: "BAI-12" },
    request: {},
  },
  redx: {
    book: { method: "POST", match: "/parcel", ok: { tracking_id: "RX123" } },
    read: { method: "GET", match: "/parcel/info/", ok: { parcel: { status: "pickup-pending" } } },
    ref: { consignmentId: "RX123", trackingCode: "RX123", reference: "BAI-12" },
    request: { area: { areaId: 1, areaName: "Banani" } },
  },
  paperfly: {
    book: { method: "POST", match: "new_order_v2", ok: { response_code: 200, tracking_number: "PF77" } },
    read: { method: "POST", match: "API-Order-Tracking", ok: { trackingStatus: [{ Pick: "2026-12-20" }] } },
    ref: { consignmentId: "BAI-12", trackingCode: "PF77", reference: "BAI-12" },
    request: {},
  },
  carrybee: {
    book: { method: "POST", match: "/api/v2/orders", ok: { data: { order: { consignment_id: "CB55" } } } },
    read: { method: "GET", match: "/details", ok: { data: { transfer_status: "created" } } },
    ref: { consignmentId: "CB55", trackingCode: "CB55", reference: "BAI-12" },
    request: {},
  },
};

function request(provider: CourierProvider): ParcelRequest {
  return {
    reference: "BAI-12",
    orderNo: 12,
    recipient: { name: "Karim Rahman", phone: "01811223344", address: "House 5, Road 3, Banani, Dhaka" },
    codAmount: 2500,
    declaredValue: 2400,
    weightGrams: 500,
    itemCount: 2,
    itemDescription: "Cotton Panjabi (M) x2",
    note: null,
    store: { id: "149049", name: "Main store" },
    area: null,
    ...CASES[provider].request,
  };
}

/** An adapter built the way the Edge Functions build it. Pathao gets a good token, so the test is about the call. */
function build(provider: CourierProvider, routes: Route[]) {
  const { fetch, calls } = fakeFetch(routes);
  const adapter = createAdapter(
    provider,
    false,
    SECRETS[provider],
    { config: loadCourierConfig(() => undefined), fetch, sleep: () => Promise.resolve() },
    { tokens: { accessToken: "good-token", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000).toISOString() } },
  );
  return { adapter, calls };
}

const bookRoute = (provider: CourierProvider, reply: Reply | Reply[]): Route => ({ method: CASES[provider].book.method, match: CASES[provider].book.match, reply });
const readRoute = (provider: CourierProvider, reply: Reply | Reply[]): Route => ({ method: CASES[provider].read.method, match: CASES[provider].read.match, reply });

async function error(promise: Promise<unknown>): Promise<CourierError> {
  try {
    await promise;
  } catch (e) {
    assert.ok(e instanceof CourierError, `expected a CourierError, got ${String(e)}`);
    return e;
  }
  assert.fail("expected an error");
}

/** An owner can read the message, and it holds no part of the login or of the answer that came back. */
function clean(provider: CourierProvider, e: CourierError) {
  for (const secret of Object.values(SECRETS[provider])) assert.ok(!e.message.includes(secret), `${provider}: the message repeats a login part`);
  assert.ok(e.message.length > 10 && e.message.length < 400, `${provider}: ${e.message}`);
}

for (const provider of COURIER_PROVIDERS) {
  const c = CASES[provider];

  test(`${provider}: a good booking answer gives a consignment id, a tracking code and a word`, async () => {
    const { adapter, calls } = build(provider, [bookRoute(provider, { body: c.book.ok })]);
    const parcel = await adapter.createParcel(request(provider));
    assert.ok(parcel.consignmentId.length > 0 && parcel.trackingCode.length > 0 && parcel.statusRaw.length > 0 && parcel.statusLabel.length > 0);
    assert.equal(calls.filter((x) => x.method === "POST" && x.url.includes(c.book.match.replace("/aladdin/api/v1", ""))).length >= 1, true);
  });

  test(`${provider}: an expired or refused login (401) on a booking is an auth error, a clear no, and says to connect again`, async () => {
    // Pathao tries once more with a new token; both answers are 401, and the login call is refused too.
    const routes: Route[] = [bookRoute(provider, { status: 401, body: { message: "Unauthenticated" } }), { match: "/issue-token", reply: { status: 401 } }];
    const { adapter } = build(provider, routes);
    const e = await error(adapter.createParcel(request(provider)));
    assert.equal(e.kind, "auth");
    assert.equal(e.ambiguous, false, "a refused login processed nothing");
    clean(provider, e);
  });

  test(`${provider}: a 401 on a status read is an auth error too`, async () => {
    const { adapter } = build(provider, [readRoute(provider, { status: 401 }), { match: "/issue-token", reply: { status: 401 } }]);
    const e = await error(adapter.getStatus(c.ref));
    assert.equal(e.kind, "auth");
    clean(provider, e);
  });

  test(`${provider}: no answer at all to a booking is unknown (ambiguous) and the booking is sent once`, async () => {
    const { adapter, calls } = build(provider, [bookRoute(provider, { throws: true })]);
    const e = await error(adapter.createParcel(request(provider)));
    assert.equal(e.kind, "unavailable");
    assert.equal(e.ambiguous, true);
    clean(provider, e);
    assert.equal(calls.filter((x) => x.method === "POST").length, 1, "a booking is never repeated by itself");
  });

  test(`${provider}: a server error on a booking (500, 502, 504) is unknown; 503 and 429 are a clear no; each is sent once`, async () => {
    for (const [status, ambiguous] of [[500, true], [502, true], [504, true], [503, false], [429, false]] as const) {
      const { adapter, calls } = build(provider, [bookRoute(provider, { status, body: { message: "upstream" } })]);
      const e = await error(adapter.createParcel(request(provider)));
      assert.equal(e.kind, "unavailable", `${provider} ${status}`);
      assert.equal(e.ambiguous, ambiguous, `${provider} ${status}`);
      assert.equal(e.status, status);
      clean(provider, e);
      assert.equal(calls.filter((x) => x.method === "POST").length, 1, `${provider} ${status}: not repeated`);
    }
  });

  test(`${provider}: a refusal of the parcel data (422) is a clear no with the courier's reason`, async () => {
    const { adapter } = build(provider, [bookRoute(provider, { status: 422, body: { message: "Address is too short" } })]);
    const e = await error(adapter.createParcel(request(provider)));
    assert.equal(e.kind, "validation");
    assert.equal(e.ambiguous, false);
    assert.match(e.message, /Address is too short/);
  });

  test(`${provider}: an answer with no parcel id is not taken as a booking, and it is unknown whether one exists`, async () => {
    const empty = provider === "paperfly" ? { response_code: 200 } : { status: 200 };
    const { adapter } = build(provider, [bookRoute(provider, { body: empty })]);
    const e = await error(adapter.createParcel(request(provider)));
    // Paperfly says "rejected" and marks only a no-code answer as unknown; every other courier marks it unknown.
    assert.equal(e.ambiguous, true, `${provider}: ${e.message}`);
    assert.match(e.message, /panel/);
  });

  test(`${provider}: a status read is tried once more after a gateway error, and a lasting outage is "unavailable", not a status`, async () => {
    const good = { body: c.read.ok };
    const retried = build(provider, [readRoute(provider, [{ status: 502 }, good])]);
    const status = await retried.adapter.getStatus(c.ref);
    assert.ok(status.label.length > 0);
    assert.equal(retried.calls.filter((x) => x.url.includes(c.read.match)).length, 2);

    const down = build(provider, [readRoute(provider, { status: 503 })]);
    const e = await error(down.adapter.getStatus(c.ref));
    assert.equal(e.kind, "unavailable");
    assert.equal(e.ambiguous, false, "a read changes nothing, so a lost answer is never 'ambiguous'");

    const dead = build(provider, [readRoute(provider, { throws: true })]);
    const t = await error(dead.adapter.getStatus(c.ref));
    assert.equal(t.kind, "unavailable");
    assert.equal(t.ambiguous, false);
  });

  test(`${provider}: nothing in an error message or an answer repeats the login`, async () => {
    for (const reply of [{ status: 400, body: { message: "bad", echoed: JSON.stringify(SECRETS[provider]) } }, { status: 500, body: { token: "leak" } }]) {
      const { adapter } = build(provider, [bookRoute(provider, reply)]);
      const e = await error(adapter.createParcel(request(provider)));
      clean(provider, e);
      assert.ok(!e.message.includes("leak"));
    }
  });
}

// ---------------------------------------------------------------------------
// Status words: what each courier's word does to the order. The courier's own word is always kept as it came;
// only the words below move an order. A word that is not known never moves it.
// ---------------------------------------------------------------------------

type Row = [string, OrderMove | null];

const STEADFAST_WORDS: Row[] = [
  ["in_review", "booked"], ["pending", "booked"], ["hold", null], ["delivered", "delivered"], ["partial_delivered", "delivered"],
  ["cancelled", "cancelled"], ["delivered_approval_pending", null], ["partial_delivered_approval_pending", null],
  ["cancelled_approval_pending", null], ["unknown_approval_pending", null], ["unknown", null],
];
const PATHAO_WORDS: Row[] = [
  ["Pending", "booked"], ["Pickup_Requested", "booked"], ["Pickup Cancelled", "cancelled"], ["Picked", "in_transit"],
  ["At_the_Sorting_HUB", "in_transit"], ["In_Transit", "in_transit"], ["Assigned_for_Delivery", "in_transit"],
  ["Delivered", "delivered"], ["Partial_Delivery", "delivered"], ["Return", "returned"], ["Returned", "returned"],
  ["Return_in_Progress", null], ["On_Hold", null], ["Delivery_Failed", null], ["Exchange", null], ["Paid", null], ["Cancelled", "cancelled"],
];
const REDX_WORDS: Row[] = [
  ["pickup-pending", "booked"], ["ready-for-delivery", "in_transit"], ["delivery-in-progress", "in_transit"], ["delivered", "delivered"],
  ["agent-hold", null], ["agent-returning", null], ["returned", "returned"], ["agent-area-change", null], ["paid", "delivered"], ["cancelled", "cancelled"],
];
const CARRYBEE_WORDS: Row[] = [
  ["created", "booked"], ["pickup_requested", "booked"], ["assigned_for_pickup", "booked"], ["picked", "in_transit"], ["pickup_failed", null],
  ["pickup_cancelled", "cancelled"], ["at_sorting_hub", "in_transit"], ["in_transit", "in_transit"], ["at_central_warehouse", "in_transit"],
  ["received_at_last_mile_hub", "in_transit"], ["assigned_for_delivery", "in_transit"], ["delivery_on_hold", null], ["delivered", "delivered"],
  ["partial_delivery", "delivered"], ["delivery_failed", null], ["returned_at_sorting", null], ["returned_to_merchant", "returned"],
  ["exchange_initiated", null], ["exchange_completed", null], ["paid", null],
];

const TABLES: Array<[string, Row[], (raw: string) => { raw: string; label: string; move: OrderMove | null; partial: boolean }]> = [
  ["steadfast", STEADFAST_WORDS, steadfastStatus],
  ["pathao", PATHAO_WORDS, pathaoStatus],
  ["redx", REDX_WORDS, redxStatus],
  ["carrybee", CARRYBEE_WORDS, carrybeeStatus],
];

for (const [name, rows, read] of TABLES) {
  test(`${name}: every documented status word moves the order as written in the runbook, and keeps the word as it came`, () => {
    for (const [word, move] of rows) {
      const status = read(word);
      assert.equal(status.move, move, `${name} "${word}"`);
      assert.equal(status.raw, word);
      assert.ok(status.label.length > 0);
    }
  });

  test(`${name}: a word nobody has seen never moves an order`, () => {
    for (const word of ["zorp", "Out for banana", "", "   "]) {
      const status = read(word);
      assert.equal(status.move, null, `${name} "${word}"`);
    }
  });

  test(`${name}: only a partial delivery is flagged as partial`, () => {
    for (const [word] of rows) {
      const status = read(word);
      assert.equal(status.partial, /partial/i.test(word) && status.move === "delivered", `${name} "${word}"`);
    }
  });
}

test("paperfly: the milestone row decides, the newest milestone wins, and a row without milestones is only 'booked'", () => {
  const cases: Array<[Record<string, unknown>, OrderMove | null, string]> = [
    [{}, "booked", "booked"],
    [{ Pick: "2026-12-20" }, "in_transit", "picked"],
    [{ Pick: "2026-12-20", inTransit: "2026-12-21" }, "in_transit", "in_transit"],
    [{ Pick: "x", inTransit: "x", ReceivedAtPoint: "x" }, "in_transit", "received_at_point"],
    [{ Pick: "x", PickedForDelivery: "x" }, "in_transit", "picked_for_delivery"],
    [{ Pick: "x", onHoldSchedule: "x" }, null, "on_hold"],
    [{ Pick: "x", Delivered: "x" }, "delivered", "delivered"],
    [{ Pick: "x", Partial: "x" }, "delivered", "partial"],
    [{ Pick: "x", Returned: "x" }, "returned", "returned"],
    [{ Pick: "x", Delivered: "x", Returned: "x" }, "returned", "returned"],
    [{ Pick: "0", Delivered: "null", Returned: "" }, "booked", "booked"],
  ];
  for (const [row, move, raw] of cases) {
    const status = paperflyStatus({ trackingStatus: [row] });
    assert.equal(status.move, move, JSON.stringify(row));
    assert.equal(status.raw, raw, JSON.stringify(row));
  }
  assert.equal(paperflyStatus({ trackingStatus: [{ Delivered: "x", Partial: "x" }] }).partial, false, "delivered wins over partial");
  assert.equal(paperflyStatus({ trackingStatus: [{ Partial: "x" }] }).partial, true);
});

test("every courier can say a cancel word, in any spelling, and it is a cancellation", () => {
  for (const [, , read] of TABLES) assert.equal(read("Order Cancelled by Merchant").move, "cancelled");
});
