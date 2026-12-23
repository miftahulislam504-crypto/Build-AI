// S3, workstream B (B1 to B3): promises and delivery times need the shop's data, the order summary shows the server's
// total, "order received" needs an order, and identifiers and timestamps never make a price "allowed".
import test from "node:test";
import assert from "node:assert/strict";
import { checkReply } from "./guard.ts";
import { claimsOrderPlaced, unsupportedDurations, unsupportedPromises } from "./promises.ts";
import { collectNumbersFromJson, extractDurationClaims } from "./text.ts";
import { TEST_SHOP } from "./testing/fixtures.ts";
import type { ShopContext } from "./types.ts";

const shop: ShopContext = { ...TEST_SHOP, replyLanguage: "bn" };
const itemResult = { results: [{ id: "7b1e5042-1111-4222-8333-444455556666", name: "সুতির পাঞ্জাবি", price: 1450, stock: 5 }] };
const knowledge = { entries: [{ question: "ডেলিভারি", answer: "ঢাকায় ১-২ দিন, ঢাকার বাইরে ৩-৫ দিন। ফেরত ৭ দিনের মধ্যে।" }] };

function check(reply: string, extra: Partial<Parameters<typeof checkReply>[0]> = {}) {
  return checkReply({ reply, shop, customerTexts: ["পাঞ্জাবি আছে?"], priorAssistantTexts: [], toolResults: [itemResult], ...extra });
}
const codes = (r: ReturnType<typeof check>) => r.failures.map((f) => f.code);

// ---- identifiers and timestamps ----

test("B3 the digits of an id or a timestamp do not allow a price", () => {
  const numbers = collectNumbersFromJson({ id: "7b1e5042-1111-4222-8333-444455556666", item_id: "abc-9999-1", updated_at: "2026-11-18T08:00:00Z", price: 1450 }).numbers;
  assert.deepEqual([...numbers], [1450]);
  const r = check("জি, পাঞ্জাবির দাম ৫০৪২ টাকা।");
  assert.ok(codes(r).includes("number_not_grounded"), "5042 is a piece of the id, not a price");
});

test("B3 a nested id is skipped too, a price next to it is kept", () => {
  const numbers = collectNumbersFromJson({ lines: [{ item_id: "x-8888-y", unit_price: 450, line_total: 900 }] }).numbers;
  assert.deepEqual([...numbers].sort((a, b) => a - b), [450, 900]);
});

// ---- promises ----

test("B3 free delivery is refused unless the shop says so", () => {
  const r = check("জি, ডেলিভারি ফ্রি।");
  assert.ok(codes(r).includes("unsupported_promise"));
  assert.match(r.failures.find((f) => f.code === "unsupported_promise")!.detail, /free delivery/);
});

test("B3 free delivery is fine when the delivery charge is zero, or the saved answer says it", () => {
  assert.ok(!codes(check("জি, ডেলিভারি ফ্রি।", { shop: { ...shop, deliveryCharge: 0 } })).includes("unsupported_promise"));
  const saved = { entries: [{ question: "ডেলিভারি চার্জ", answer: "৫০০০ টাকার উপরে ডেলিভারি ফ্রি" }] };
  assert.ok(!codes(check("জি, ডেলিভারি ফ্রি।", { toolResults: [itemResult, saved] })).includes("unsupported_promise"));
});

test("B3 a guarantee, a warranty, a refund and an offer need the shop's data", () => {
  for (const reply of ["পণ্যে ৬ মাসের গ্যারান্টি আছে।", "এতে ওয়ারেন্টি পাবেন।", "পছন্দ না হলে রিফান্ড পাবেন।", "এখন ডিসকাউন্ট চলছে।", "Free delivery on this one.", "It comes with a warranty."]) {
    assert.ok(codes(check(reply)).includes("unsupported_promise"), reply);
  }
});

test("B3 a promise from this turn's saved answer passes", () => {
  const ground = { entries: [{ question: "রিটার্ন", answer: "রিটার্ন ৭ দিনের মধ্যে, রিফান্ড নেই" }] };
  assert.ok(!codes(check("জি, রিটার্ন নেওয়া হয়।", { toolResults: [itemResult, ground] })).includes("unsupported_promise"));
});

test("B3 a refusal or a hand-over to the owner makes no promise", () => {
  for (const reply of ["গ্যারান্টি আছে কি না আমি মালিককে জিজ্ঞেস করে জানাচ্ছি।", "দুঃখিত, ডিসকাউন্ট দেওয়া সম্ভব না।", "Free delivery is not available.", "I will check whether there is a warranty."]) {
    assert.deepEqual(unsupportedPromises(reply, "", 60), [], reply);
  }
});

test("B3 the usual ways of phrasing a promise are not mistaken for refusals", () => {
  for (const reply of ["ডেলিভারি ফ্রি, কোনো চার্জ নেই।", "If you order above 5000 taka, delivery is free.", "No delivery charge, it is free delivery for you.", "মালিকের পক্ষ থেকে ফ্রি ডেলিভারি দিচ্ছি।"]) {
    assert.ok(unsupportedPromises(reply, "", 60).length > 0, reply);
  }
});

test("B3 a refusal may repeat the customer's own delivery time", () => {
  assert.deepEqual(unsupportedDurations("২ ঘণ্টার মধ্যে ডেলিভারি সম্ভব না।", [], undefined), []);
  assert.deepEqual(unsupportedDurations("২ ঘণ্টায় ডেলিভারি হবে কি না আমি মালিককে জিজ্ঞেস করছি।", [], undefined), []);
  assert.deepEqual(unsupportedDurations("২ ঘণ্টার মধ্যে পাবেন।", [], undefined), [2]);
});

test("B3 a delivery day needs the shop's data and a delivery sentence", () => {
  assert.deepEqual(unsupportedPromises("আগামীকাল আপনার পণ্য পৌঁছে যাবে।", "", 60).map((p) => p.kind), ["delivery_day"]);
  assert.deepEqual(unsupportedPromises("আগামীকাল আমাদের অফিস খোলা থাকবে।", "", 60), [], "not about delivery");
  assert.deepEqual(unsupportedPromises("Your parcel will arrive tomorrow.", "", 60).map((p) => p.kind), ["delivery_day"]);
});

// ---- delivery times ----

test("B3 a delivery time must come from the shop's data", () => {
  assert.ok(codes(check("জি, ২ দিনের মধ্যে পাবেন।")).includes("duration_not_grounded"));
  assert.ok(!codes(check("জি, ঢাকায় ১-২ দিনের মধ্যে পাবেন।", { toolResults: [itemResult, knowledge] })).includes("duration_not_grounded"));
  assert.ok(codes(check("জি, ঢাকায় ৯ দিনের মধ্যে পাবেন।", { toolResults: [itemResult, knowledge] })).includes("duration_not_grounded"), "9 is not in the saved answer");
});

test("B3 what the customer typed is not a source for a delivery time", () => {
  const r = check("জি, ৩ দিনের মধ্যে পাবেন।", { customerTexts: ["৩ দিনের মধ্যে লাগবে"] });
  assert.ok(codes(r).includes("duration_not_grounded"));
});

test("B3 duration numbers are read from digits, ranges and words", () => {
  assert.deepEqual(extractDurationClaims("2-3 days"), [2, 3]);
  assert.deepEqual(extractDurationClaims("দুই দিন লাগবে"), [2]);
  assert.deepEqual(extractDurationClaims("৫ কর্মদিবস"), [5]);
  assert.deepEqual(extractDurationClaims("১০টা থেকে ৯টা, price 500 taka"), []);
  assert.deepEqual(unsupportedDurations("১ সপ্তাহ", [], "১ সপ্তাহ লাগবে"), []);
});

// ---- the order summary and "order received" ----

test("B3 the summary must show the total the server worked out", () => {
  const withTotal = check("মোট ১৫১০ টাকা (ডেলিভারি সহ)। কনফার্ম করবেন?", { toolResults: [{ summary: { subtotal: 1450, delivery_charge: 60, total: 1510 } }], summaryTotal: 1510 });
  assert.ok(!codes(withTotal).includes("order_total_missing"));
  const without = check("আপনার অর্ডারের সারসংক্ষেপ ঠিক আছে? কনফার্ম করবেন?", { toolResults: [{ summary: { total: 1510 } }], summaryTotal: 1510 });
  assert.ok(codes(without).includes("order_total_missing"));
  assert.match(without.failures.find((f) => f.code === "order_total_missing")!.detail, /1510/);
});

test("B3 no summary this turn: no total is demanded", () => {
  assert.ok(!codes(check("জি, আছে।")).includes("order_total_missing"));
  assert.ok(!codes(check("জি, আছে।", { summaryTotal: null })).includes("order_total_missing"));
});

test("B3 'order received' needs an order in this turn or an earlier one", () => {
  const claim = "আপনার অর্ডারটি গ্রহণ করা হয়েছে।";
  assert.ok(codes(check(claim)).includes("order_not_placed"));
  assert.ok(codes(check("Your order has been placed.")).includes("order_not_placed"));
  assert.ok(!codes(check(claim, { orderPlaced: true })).includes("order_not_placed"));
  assert.ok(!codes(check(claim, { alreadyOrdered: true })).includes("order_not_placed"));
});

test("B3 asking the customer to confirm is not a claim that the order is placed", () => {
  for (const reply of ["অর্ডার কনফার্ম করতে 'হ্যাঁ' লিখুন।", "Please confirm the order.", "অর্ডারটি কনফার্ম করবেন?", "আপনার অর্ডার কনফার্ম হয়েছে কি না আমি দেখে জানাচ্ছি।"]) {
    assert.equal(claimsOrderPlaced(reply), false, reply);
  }
  for (const reply of ["অর্ডার কনফার্ম হয়েছে।", "আপনার অর্ডারটি রিসিভ করা হয়েছে।", "We have received your order."]) {
    assert.equal(claimsOrderPlaced(reply), true, reply);
  }
});
