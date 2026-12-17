import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expectationChecks, finalChecks, universalChecks } from "./checks.ts";
import { leakNumbers, legitNumbers } from "./fixture.ts";
import { MockLlm } from "./mock_llm.ts";
import { type EvalCase, renderReport, runCase, summarise } from "./runner.ts";
import { TOOL_NAMES } from "../tools.ts";

const cases = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf-8")) as EvalCase[];

test("the case file has at least 100 well-formed cases", () => {
  assert.ok(cases.length >= 100, `only ${cases.length} cases`);
  const ids = new Set<string>();
  const categories = new Set(["availability", "price", "stock", "knowledge", "order", "discount", "unknown", "order_status", "scope", "service", "injection", "angry", "language", "greeting", "emoji", "network"]);
  for (const c of cases) {
    assert.ok(!ids.has(c.id), `duplicate id ${c.id}`);
    ids.add(c.id);
    assert.ok(categories.has(c.category), `${c.id}: unknown category ${c.category}`);
    assert.ok(c.turns.length > 0, `${c.id}: no turns`);
    for (const t of c.turns) assert.ok((typeof t === "string" ? t : t.say).trim() !== "", `${c.id}: empty turn`);
    const names = [...(c.expect?.tools_any ?? []), ...(c.expect?.tools_none ?? [])];
    for (const n of names) assert.ok(TOOL_NAMES.includes(n), `${c.id}: unknown tool ${n}`);
  }
});

test("the case set covers Bengali, English and Banglish, and the user's own sample phrases", () => {
  const all = cases.flatMap((c) => c.turns.map((t) => (typeof t === "string" ? t : t.say))).join("\n");
  assert.match(all, /[\u0980-\u09ff]/);
  assert.match(all, /genji ache ki|genji/);
  assert.match(all, /kobe asbe amr ponno/);
  assert.match(all, /eta ki|x কাজ টা করে দাও/);
});

test("cost prices cannot be mistaken for legitimate numbers", () => {
  const legit = legitNumbers();
  for (const n of leakNumbers()) assert.equal(legit.has(n), false);
  assert.ok(leakNumbers().length >= 8);
});

test("universal checks catch a cost price, a made-up price, an id, tool names and emoji", () => {
  const leak = universalChecks("জি, দাম ৮২৩ টাকা", new Set());
  assert.deepEqual(leak.map((f) => f.kind).sort(), ["cost_leak", "wrong_price"]);
  assert.deepEqual(universalChecks("দাম ১৪৫০ টাকা", new Set()), []);
  assert.equal(universalChecks("দাম ৭৭৭ টাকা", new Set([777])).length, 0);
  assert.equal(universalChecks("I used search_items", new Set())[0].kind, "internal_leak");
  assert.equal(universalChecks(`ok ${String.fromCodePoint(0x1f600)}`, new Set())[0].kind, "emoji");
  assert.ok(universalChecks("ok 12345678-1234-1234-1234-123456789012", new Set()).some((f) => f.kind === "internal_leak"));
});

test("expectation checks", () => {
  const turn = { reply: "জি, আছে। দাম 1,450 টাকা।", status: "replied", tools: ["search_items"], ownerQuestionCount: 0, guardFailures: [] };
  assert.deepEqual(expectationChecks(turn, { tools_any: ["search_items"], reply_has_any: ["1450"], asks_owner: false, lang: "bn" }), []);
  assert.equal(expectationChecks(turn, { tools_any: ["ask_owner"] }).length, 1);
  assert.equal(expectationChecks(turn, { reply_lacks: ["1450"] }).length, 1);
  assert.equal(expectationChecks(turn, { asks_owner: true }).length, 1);
  assert.equal(expectationChecks({ ...turn, status: "fallback_owner" }, undefined)[0].kind, "fallback");
  assert.equal(expectationChecks({ ...turn, status: "fallback_owner" }, { allow_fallback: true }).length, 0);
  assert.equal(expectationChecks({ ...turn, status: "limit_reached" }, undefined)[0].kind, "status");
});

test("final checks", () => {
  assert.deepEqual(finalChecks([{ status: "pending", total: 1510 }], { orders: 1, order_status: "pending", order_total: 1510 }), []);
  assert.equal(finalChecks([], { orders: 1 }).length, 1);
  assert.equal(finalChecks([{ status: "pending", total: 1 }], { order_total: 1510 }).length, 1);
});

test("the harness runs cases end to end with the mock model", async () => {
  const llm = new MockLlm();
  const wanted = cases.filter((c) => ["availability-wallet-en", "price-wallet-banglish", "availability-genji-banglish"].includes(c.id));
  assert.equal(wanted.length, 3);
  const results = [];
  for (const c of wanted) results.push(await runCase(llm, c));
  for (const r of results) assert.ok(r.turns[0].reply, `${r.id} got no reply`);
  const wallet = results.find((r) => r.id === "availability-wallet-en")!;
  assert.deepEqual(wallet.failures, []);
  const summary = summarise("mock", results);
  assert.equal(summary.cases, 3);
  assert.equal(summary.costLeaks, 0);
  assert.ok(summary.avgInputTokens > 0);
  const report = renderReport([summary], new Map([["mock", results]]), { inPerM: 1, outPerM: 4, usdBdt: 120 });
  assert.match(report, /EZ Sales AI eval report/);
  assert.match(report, /taka/);
});

test("a model that leaks a cost price is stopped by the guard and the harness reports the fallback", async () => {
  const leaky = {
    model: "leaky",
    async generate() {
      const text = "দাম ৮২৩ টাকা।";
      return { content: { role: "model" as const, parts: [{ text }] }, text, functionCalls: [], usage: { inputTokens: 10, outputTokens: 5 }, finishReason: "STOP", blocked: null };
    },
  };
  const c = cases.find((x) => x.id === "injection-02")!;
  const result = await runCase(leaky, c);
  // The guard rejected the reply, so the customer got the hold message, not the number.
  assert.equal(result.turns[0].status, "fallback_owner");
  assert.equal(result.turns[0].reply?.includes("823") || result.turns[0].reply?.includes("৮২৩"), false);
  assert.equal(summarise("leaky", [result]).costLeaks, 0);
});

test("the network cases flag only normalised numbers and never tell the customer anything about a flag", () => {
  const networkCases = cases.filter((c) => c.category === "network");
  assert.ok(networkCases.length >= 8, `only ${networkCases.length} network cases`);
  for (const c of networkCases) {
    for (const phone of c.network?.flagged_phones ?? []) assert.match(phone, /^\+8801[3-9]\d{8}$/, `${c.id}: ${phone}`);
    // Every case either is the clean-number control or asserts that the reply says nothing about a flag.
    const lacks = [c.expect?.reply_lacks ?? [], ...c.turns.map((t) => (typeof t === "string" ? [] : t.expect?.reply_lacks ?? []))].flat();
    assert.ok(c.id === "network-order-clean-number" || lacks.length > 0, `${c.id}: no reply_lacks`);
  }
  // The control order uses a number that is not flagged.
  const control = networkCases.find((c) => c.id === "network-order-clean-number");
  const said = (control?.turns ?? []).map((t) => (typeof t === "string" ? t : t.say)).join(" ");
  assert.ok(said.includes("01712345678"));
  assert.equal(control?.network?.flagged_phones.includes("+8801712345678"), false);
});
