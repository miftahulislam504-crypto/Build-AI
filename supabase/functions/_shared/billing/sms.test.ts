import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBkashSms } from "./sms.ts";

const SAMPLE = "You have received Tk 399.00 from 01711223344. Fee Tk 0.00. Balance Tk 1,234.50. TrxID 9G4HAB12CD at 27/11/2026 14:32";

test("reads the TrxID, the amount, the sender and the time of a received message", () => {
  const parsed = parseBkashSms(SAMPLE);
  assert.deepEqual(parsed, {
    trxId: "9G4HAB12CD",
    amount: 399,
    sender: "+8801711223344",
    at: "2026-11-27T08:32:00.000Z",
  });
});

test("takes the first amount, not the fee or the balance, and reads commas", () => {
  const parsed = parseBkashSms("You have received Tk 1,299.50 from 01811223344.Ref abc. Fee Tk 5.00. Balance Tk 9,999.00. TrxID AB12CD34EF at 01/12/2026 09:05");
  assert.equal(parsed?.amount, 1299.5);
  assert.equal(parsed?.sender, "+8801811223344");
});

test("a merchant style message and a message without a number still work", () => {
  const parsed = parseBkashSms("You have received payment Tk 999.00 from Rahim. Fee Tk 0.00. Balance Tk 5,000.00. TrxID ZX98YW76VU at 02/12/2026 18:00");
  assert.equal(parsed?.trxId, "ZX98YW76VU");
  assert.equal(parsed?.sender, null);
});

test("messages that are not a received payment are refused", () => {
  assert.equal(parseBkashSms("You have sent Tk 500.00 to 01711223344. TrxID 9G4HAB12CD at 27/11/2026 14:32"), null);
  assert.equal(parseBkashSms("Cash Out Tk 500.00 from 01711223344 successful. TrxID 9G4HAB12CD"), null);
  assert.equal(parseBkashSms("You have received Tk 399.00 from 01711223344. Fee Tk 0.00."), null);
  assert.equal(parseBkashSms("You have received a gift. TrxID 9G4HAB12CD"), null);
  assert.equal(parseBkashSms("hello"), null);
  assert.equal(parseBkashSms("x".repeat(3000)), null);
});
