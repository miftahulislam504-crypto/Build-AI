import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryBillingDb } from "../billing/testing/memory_db.ts";
import { handleAdmin, type AdminDeps } from "./service.ts";
import { MemoryAdminDb } from "./testing/memory_db.ts";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GONE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function setup() {
  const billing = new MemoryBillingDb();
  billing.addShop(SHOP);
  const admin = new MemoryAdminDb(billing);
  const notified: string[] = [];
  const deps: AdminDeps = { admin, billing, notify: (id) => { notified.push(id); return Promise.resolve(); } };
  const call = (body: Record<string, unknown>) => handleAdmin(deps, ADMIN, body);
  return { billing, admin, notified, call };
}

test("approving a payment gives the plan, tells the owner and writes the log; twice is harmless", async () => {
  const { billing, admin, notified, call } = setup();
  await billing.submitPayment({ shopId: SHOP, kind: "plan", productId: "growth", trxId: "9G4HAB12CD", senderPhone: "+8801711223344" });
  const id = billing.payments[0].id;
  // The memory db ids are not UUIDs, so the check refuses them: use a UUID-shaped id.
  billing.payments[0].id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  void id;

  const result = await call({ action: "payment_approve", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
  assert.equal(result.status, 200);
  assert.equal(billing.shops.get(SHOP)?.planId, "growth");
  assert.deepEqual(notified, ["cccccccc-cccc-4ccc-8ccc-cccccccccccc"]);
  assert.equal(admin.logs.length, 1);
  assert.equal(admin.logs[0].action, "payment_approve");

  const again = await call({ action: "payment_approve", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
  assert.equal(again.body["already"], true);
  assert.equal(notified.length, 1, "no second email");
  assert.equal(admin.logs.length, 1, "no second log line");
});

test("rejecting needs a reason, which the owner will read", async () => {
  const { billing, admin, notified, call } = setup();
  await billing.submitPayment({ shopId: SHOP, kind: "plan", productId: "growth", trxId: "9G4HAB12CD", senderPhone: "+8801711223344" });
  billing.payments[0].id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const noReason = await call({ action: "payment_reject", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", reason: " " });
  assert.equal(noReason.status, 400);
  const ok = await call({ action: "payment_reject", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", reason: "Amount was too low" });
  assert.equal(ok.status, 200);
  assert.equal(billing.payments[0].status, "rejected");
  assert.equal(notified.length, 1);
  assert.equal(admin.logs[0].detail["reason"], "Amount was too low");
  const late = await call({ action: "payment_approve", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
  assert.equal(late.status, 400);
  assert.equal(late.body["error"], "not_pending");
});

test("the operator can give a plan for some days, which wakes the AI, and end it", async () => {
  const { billing, admin, call } = setup();
  const give = await call({ action: "grant_plan", shop_id: SHOP, plan_id: "growth", days: 7, note: "Trial" });
  assert.equal(give.status, 200);
  assert.equal(billing.shops.get(SHOP)?.aiState, "active");
  assert.equal(billing.shops.get(SHOP)?.planExpiresAt, "2026-12-05T06:00:00.000Z");
  assert.equal(admin.logs[0].action, "grant_plan");

  assert.equal((await call({ action: "grant_plan", shop_id: SHOP, plan_id: "nope1", days: 7 })).body["error"], "unknown_plan");
  assert.equal((await call({ action: "grant_plan", shop_id: SHOP, plan_id: "growth", days: 0 })).status, 400);
  assert.equal((await call({ action: "grant_plan", shop_id: SHOP, plan_id: "growth", days: 400 })).status, 400);
  assert.equal((await call({ action: "grant_plan", shop_id: GONE, plan_id: "growth", days: 7 })).body["error"], "no_shop");

  assert.equal((await call({ action: "end_plan", shop_id: SHOP })).status, 200);
  assert.equal(billing.shops.get(SHOP)?.planId, null);
  assert.equal(billing.shops.get(SHOP)?.aiState, "off");
  assert.equal((await call({ action: "end_plan", shop_id: SHOP })).body["error"], "no_plan");
});

test("credits can be added or taken back, never below zero, and a note is required", async () => {
  const { billing, admin, call } = setup();
  assert.equal((await call({ action: "credits", shop_id: SHOP, delta: 500, note: "Goodwill" })).status, 200);
  assert.equal(billing.shops.get(SHOP)?.credits, 500);
  assert.equal((await call({ action: "credits", shop_id: SHOP, delta: -600, note: "Too much" })).body["error"], "below_zero");
  assert.equal((await call({ action: "credits", shop_id: SHOP, delta: -100, note: "Correction" })).status, 200);
  assert.equal((await call({ action: "credits", shop_id: SHOP, delta: 100, note: "" })).status, 400);
  assert.equal((await call({ action: "credits", shop_id: SHOP, delta: 0, note: "x" })).status, 400);
  assert.equal((await call({ action: "credits", shop_id: SHOP, delta: 1.5, note: "x" })).status, 400);
  assert.equal(admin.logs.filter((l) => l.action === "credits").length, 2);
});

test("plan and pack prices are edited with checks; nothing to change is an error", async () => {
  const { billing, call } = setup();
  assert.equal((await call({ action: "plan_update", id: "growth", price_bdt: 1299, ai_replies_per_day: 120 })).status, 200);
  assert.equal(billing.plans.find((p) => p.id === "growth")?.priceBdt, 1299);
  assert.equal(billing.plans.find((p) => p.id === "growth")?.aiRepliesPerDay, 120);
  assert.equal((await call({ action: "plan_update", id: "growth", price_bdt: -1 })).status, 400);
  assert.equal((await call({ action: "plan_update", id: "growth" })).status, 400);
  assert.equal((await call({ action: "plan_update", id: "missing", price_bdt: 5 })).status, 404);
  assert.equal((await call({ action: "pack_update", id: "pack-300", price_bdt: 349 })).status, 200);
  assert.equal((await call({ action: "pack_update", id: "pack-300", replies: 0 })).status, 400);
  assert.equal((await call({ action: "plan_update", id: "growth", name: "Growth \u{1F680}" })).status, 400, "no emoji");
});

test("billing settings: a bKash number is checked and payments cannot be switched on without one", async () => {
  const { billing, call } = setup();
  billing.settings.enabled = false;
  billing.settings.bkashNumber = "";
  assert.equal((await call({ action: "settings_update", enabled: true })).status, 400);
  assert.equal((await call({ action: "settings_update", bkash_number: "12345" })).status, 400);
  assert.equal((await call({ action: "settings_update", bkash_number: "+8801711223344", enabled: true, grace_days: 3, auto_approve: true })).status, 200);
  assert.equal(billing.settings.bkashNumber, "01711223344");
  assert.equal(billing.settings.enabled, true);
  assert.equal(billing.settings.graceDays, 3);
  assert.equal(billing.settings.autoApprove, true);
  assert.equal((await call({ action: "settings_update", grace_days: 99 })).status, 400);
  assert.equal((await call({ action: "settings_update", auto_approve: "yes" })).status, 400);
});

test("fraud reports: list, close with a status, clear a number only when confirmed; the number is not logged", async () => {
  const { admin, call } = setup();
  admin.appeals.push({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", createdAt: "2026-11-27T00:00:00Z", source: "customer", verified: true, status: "open", message: "I never cancelled", contact: null });
  const open = await call({ action: "appeals" });
  assert.equal((open.body["appeals"] as unknown[]).length, 1);

  assert.equal((await call({ action: "appeal_resolve", id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "maybe" })).status, 400);
  assert.equal((await call({ action: "appeal_resolve", id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "resolved", note: "Cleared" })).status, 200);
  assert.equal((await call({ action: "appeal_resolve", id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "resolved" })).status, 404, "already closed");

  assert.equal((await call({ action: "fraud_clear", phone: "01711223344" })).status, 400, "needs confirm");
  assert.equal((await call({ action: "fraud_clear", phone: "123" , confirm: true })).status, 400);
  assert.equal((await call({ action: "fraud_clear", phone: "01711223344", confirm: true })).status, 200);
  assert.deepEqual(admin.clearedPhones, ["+8801711223344"]);
  assert.ok(!JSON.stringify(admin.logs).includes("1711223344"));
});

test("the AI trace lists runs by shop and status without any message text", async () => {
  const { admin, call } = setup();
  admin.runs.push(
    { id: "r1", shopId: SHOP, channel: "messenger", model: "m", status: "replied", llmCalls: 2, inputTokens: 900, outputTokens: 120, tools: ["search_items"], guardFailures: [], latencyMs: 1200, createdAt: "2026-11-28T00:00:00Z" },
    { id: "r2", shopId: SHOP, channel: "whatsapp", model: "m", status: "error", llmCalls: 1, inputTokens: 10, outputTokens: 0, tools: [], guardFailures: ["price"], latencyMs: null, createdAt: "2026-11-28T00:01:00Z" },
  );
  const all = await call({ action: "ai_runs" });
  assert.equal((all.body["runs"] as unknown[]).length, 2);
  const errors = await call({ action: "ai_runs", status: "error", shop_id: SHOP });
  assert.equal((errors.body["runs"] as unknown[]).length, 1);
  assert.equal((await call({ action: "ai_runs", status: "bogus" })).status, 400);
  assert.equal((await call({ action: "ai_runs", shop_id: "x" })).status, 400);
  for (const run of all.body["runs"] as Record<string, unknown>[]) {
    for (const key of Object.keys(run)) assert.ok(!/text|message|content|phone/i.test(key), key);
  }
  assert.equal((await call({ action: "overview" })).body["overview"] !== undefined, true);
});

test("config: season adjust, benchmarks and a new knowledge pack version", async () => {
  const { admin, call } = setup();
  admin.seasons.push({ key: "eid_ul_fitr", nameEn: "Eid ul-Fitr", kind: "hijri", month: 10, day: 1, dateAdjustDays: 0, active: true });
  assert.equal((await call({ action: "season_adjust", key: "eid_ul_fitr", days: 1 })).status, 200);
  assert.equal(admin.seasons[0].dateAdjustDays, 1);
  assert.equal((await call({ action: "season_adjust", key: "eid_ul_fitr", days: 2 })).status, 400);
  assert.equal((await call({ action: "season_adjust", key: "missing_one", days: 1 })).status, 404);

  assert.equal((await call({ action: "benchmark_update", metric: "ctr", category: "all", low: 1, high: 3, basis: "measured" })).status, 200);
  assert.equal(admin.benchmarks[0].unit, "percent");
  assert.equal((await call({ action: "benchmark_update", metric: "cpc", category: "all", low: 5, high: 2 })).status, 400);
  assert.equal((await call({ action: "benchmark_update", metric: "nope", category: "all", low: 1, high: 2 })).status, 400);

  const published = await call({ action: "pack_publish", sections: { pixel: "Use the Meta Pixel." }, source_note: "Checked today" });
  assert.equal(published.body["version"], 1);
  assert.equal((await call({ action: "pack_publish", sections: { other: "x" } })).status, 400);
  assert.equal((await call({ action: "pack_publish", sections: {} })).status, 400);
  assert.equal(((await call({ action: "config" })).body["pack"] as { version: number }).version, 1);
});

test("reads write no log line; an unknown action is refused", async () => {
  const { admin, call } = setup();
  await call({ action: "overview" });
  await call({ action: "payments" });
  await call({ action: "shops", query: "shop" });
  await call({ action: "plans" });
  assert.equal(admin.logs.length, 0);
  assert.equal((await call({ action: "drop_everything" })).status, 400);
  assert.equal((await call({ action: "shop", shop_id: GONE })).status, 404);
  assert.equal((await call({ action: "shop", shop_id: SHOP })).status, 200);
});

// Release 5: the AI health numbers are counted in the database (ai_run_summary), not from the first rows the API returns.
import { createSupabaseAdminDb } from "./db.ts";

test("H4 the run summary comes from ai_run_summary for the last 24 hours and keeps every status", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const sb = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data: [{ status: "replied", runs: "5200" }, { status: "error", runs: 3 }], error: null };
    },
  };
  // deno-lint-ignore no-explicit-any
  const db = createSupabaseAdminDb(sb as any, {} as any);
  const summary = await db.runSummary();
  assert.deepEqual(summary, [{ status: "replied", count: 5200 }, { status: "error", count: 3 }]);
  assert.equal(calls[0].name, "ai_run_summary");
  const since = Date.parse(String(calls[0].args["p_since"]));
  assert.ok(Math.abs(Date.now() - 86_400_000 - since) < 5000);
});

test("H4 a failed summary read is an error, not an empty panel", async () => {
  const sb = { rpc: async () => ({ data: null, error: { message: "boom", code: "XX000" } }) };
  // deno-lint-ignore no-explicit-any
  const db = createSupabaseAdminDb(sb as any, {} as any);
  await assert.rejects(db.runSummary());
});

test("the health view passes checks and counts through, and a read is not logged", async () => {
  const { admin, call } = setup();
  admin.ops = { checkedAt: "2026-12-23T00:00:00Z", problems: null, snapshot: { queue: { waiting: 3 } } };
  const result = await call({ action: "ops" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body["ops"], admin.ops);
  assert.equal(admin.logs.length, 0);
});
