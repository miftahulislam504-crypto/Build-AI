import assert from "node:assert/strict";
import { test } from "node:test";
import { createSupabaseFraudDb, toNetworkCheck } from "./db.ts";

interface Call {
  fn: string;
  args: Record<string, unknown>;
}

function fakeClient(answers: Record<string, unknown>, calls: Call[], failing: string | null = null) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === failing) return { data: null, error: { message: "boom" } };
      return { data: answers[fn] ?? null, error: null };
    },
  };
}

test("the database answer is read into plain numbers and a flag", () => {
  assert.deepEqual(toNetworkCheck({ ready: true, valid: true, phone: "+8801712345678", delivered: 2, cancelled: 1, returned: 0, flagged: false, extra: "x" }), {
    ready: true,
    valid: true,
    phone: "+8801712345678",
    delivered: 2,
    cancelled: 1,
    returned: 0,
    flagged: false,
  });
  // Junk becomes zeros and false, never a thrown error.
  assert.deepEqual(toNetworkCheck(null), { ready: false, valid: false, phone: null, delivered: 0, cancelled: 0, returned: 0, flagged: false });
  assert.equal(toNetworkCheck({ delivered: -4 }).delivered, 0);
});

test("each call goes through its own database function", async () => {
  const calls: Call[] = [];
  const db = createSupabaseFraudDb(
    fakeClient(
      {
        fraud_check: { ready: true, valid: true, phone: "+8801712345678", delivered: 0, cancelled: 2, returned: 0, flagged: true },
        fraud_consume_lookup: { allowed: true, used: 4, limit: 30 },
        fraud_lookup_status: { used: 4, limit: 30 },
        fraud_submit_appeal: { ok: false, reason: "limit" },
      },
      calls,
    ),
  );
  assert.equal((await db.check("01712345678")).flagged, true);
  assert.deepEqual(await db.consumeLookup("shop-1"), { allowed: true, used: 4, limit: 30 });
  assert.deepEqual(await db.lookupStatus("shop-1"), { used: 4, limit: 30 });
  assert.deepEqual(await db.submitAppeal({ shopId: "shop-1", phone: "01712345678", message: "m", contact: null }), { ok: false, reason: "limit" });
  assert.deepEqual(calls.map((c) => c.fn), ["fraud_check", "fraud_consume_lookup", "fraud_lookup_status", "fraud_submit_appeal"]);
});

test("a database error is thrown with a plain message", async () => {
  const db = createSupabaseFraudDb(fakeClient({}, [], "fraud_check"));
  await assert.rejects(() => db.check("01712345678"), /Could not check the number: boom/);
});
