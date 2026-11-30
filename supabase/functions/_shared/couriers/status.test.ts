import assert from "node:assert/strict";
import { test } from "node:test";
import { carrybeeStatus, paperflyStatus, pathaoStatus, prettify, redxStatus, steadfastStatus } from "./status.ts";

test("prettify turns courier words into plain text", () => {
  assert.equal(prettify("Pickup_Requested"), "Pickup requested");
  assert.equal(prettify("delivery-in-progress"), "Delivery in progress");
  assert.equal(prettify("  "), "Unknown");
});

test("Steadfast: pending stays booked, only delivered or cancelled move the order", () => {
  assert.equal(steadfastStatus("in_review").move, "booked");
  assert.equal(steadfastStatus("pending").move, "booked");
  assert.equal(steadfastStatus("hold").move, null);
  assert.equal(steadfastStatus("delivered").move, "delivered");
  const partial = steadfastStatus("partial_delivered");
  assert.equal(partial.move, "delivered");
  assert.equal(partial.partial, true);
  assert.equal(steadfastStatus("cancelled").move, "cancelled");
});

test("Steadfast: an approval pending status never moves the order", () => {
  for (const raw of ["delivered_approval_pending", "partial_delivered_approval_pending", "cancelled_approval_pending", "unknown_approval_pending"]) {
    assert.equal(steadfastStatus(raw).move, null, raw);
  }
  assert.equal(steadfastStatus("something_new").move, null);
  assert.equal(steadfastStatus("something_new").raw, "something_new");
  // A cancel word is a cancellation even when the table does not list it.
  assert.equal(steadfastStatus("cancelled_by_courier").move, "cancelled");
});

test("Pathao: words in several styles map by their parts", () => {
  const cases: Array<[string, string | null]> = [
    ["Pending", "booked"],
    ["Pickup_Requested", "booked"],
    ["Assigned_For_Pickup", "booked"],
    ["Picked", "in_transit"],
    ["At the Sorting Hub", "in_transit"],
    ["In Transit", "in_transit"],
    ["Received at Last Mile Hub", "in_transit"],
    ["Assigned for Delivery", "in_transit"],
    ["Delivered", "delivered"],
    ["Returned", "returned"],
    ["Returned to Merchant", "returned"],
    ["Cancelled", "cancelled"],
    ["Pickup Cancelled", "cancelled"],
    ["On Hold", null],
    ["Delivery Failed", null],
    ["Pickup Failed", null],
    ["Return In Transit", null],
    ["Paid", null],
    ["Payment Invoice", null],
    ["Exchange", null],
    ["Some New Word", null],
  ];
  for (const [raw, move] of cases) assert.equal(pathaoStatus(raw).move, move, raw);
  assert.equal(pathaoStatus("Partial Delivery").partial, true);
  assert.equal(pathaoStatus("Partial Delivery").move, "delivered");
  assert.equal(pathaoStatus("Pending").label, "Waiting for pickup");
});

test("RedX: hyphenated words; paid counts as delivered; unknown words never move", () => {
  assert.equal(redxStatus("pickup-pending").move, "booked");
  assert.equal(redxStatus("ready-for-delivery").move, "in_transit");
  assert.equal(redxStatus("delivery-in-progress").move, "in_transit");
  assert.equal(redxStatus("delivered").move, "delivered");
  assert.equal(redxStatus("agent-hold").move, null);
  assert.equal(redxStatus("agent-returning").move, null);
  assert.equal(redxStatus("returned").move, "returned");
  assert.equal(redxStatus("paid").move, "delivered");
  assert.equal(redxStatus("agent-area-change").move, null);
  assert.equal(redxStatus("brand-new").move, null);
});

test("CarryBee: the documented lifecycle", () => {
  assert.equal(carrybeeStatus("created").move, "booked");
  assert.equal(carrybeeStatus("picked").move, "in_transit");
  assert.equal(carrybeeStatus("assigned_for_delivery").move, "in_transit");
  assert.equal(carrybeeStatus("delivery_on_hold").move, null);
  assert.equal(carrybeeStatus("delivery_failed").move, null);
  assert.equal(carrybeeStatus("returned_at_sorting").move, null);
  assert.equal(carrybeeStatus("returned_to_merchant").move, "returned");
  assert.equal(carrybeeStatus("partial_delivery").partial, true);
  assert.equal(carrybeeStatus("paid").move, null);
});

test("Paperfly: the newest reached milestone decides; null and empty text mean not reached", () => {
  const row = (fields: Record<string, unknown>) => ({ trackingStatus: [{ Pick: null, PickTime: "", inTransit: "", inTransitTime: "", ...fields }] });
  assert.equal(paperflyStatus(row({})).move, "booked");
  assert.equal(paperflyStatus(row({ PickTime: "2026-11-20 10:00:00" })).move, "in_transit");
  assert.equal(paperflyStatus(row({ inTransit: "Y", PickedForDeliveryTime: "2026-11-21 09:00:00" })).label, "Out for delivery");
  assert.equal(paperflyStatus(row({ DeliveredTime: "2026-11-22 12:00:00" })).move, "delivered");
  assert.equal(paperflyStatus(row({ Delivered: "Y", Returned: "", ReturnedTime: null })).move, "delivered");
  assert.equal(paperflyStatus(row({ ReturnedTime: "2026-11-23 12:00:00", DeliveredTime: "2026-11-22" })).move, "returned");
  assert.equal(paperflyStatus(row({ PartialTime: "2026-11-22" })).partial, true);
  assert.equal(paperflyStatus(row({ onHoldSchedule: "Y" })).move, null);
  // No row at all (unknown reference): still booked.
  assert.equal(paperflyStatus({ trackingStatus: [] }).move, "booked");
  assert.equal(paperflyStatus(null).move, "booked");
});

test("Paperfly: the milestone row may be the answer itself, with any key case", () => {
  assert.equal(paperflyStatus({ DELIVEREDTIME: "2026-11-22" }).move, "delivered");
  assert.equal(paperflyStatus({ trackingStatus: { picked_for_delivery: "Y", pickedfordeliverytime: "x" } }).move, "in_transit");
});
