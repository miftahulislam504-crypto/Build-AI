import assert from "node:assert/strict";
import { test } from "node:test";
import { agentCheck } from "./agent.ts";
import { pickBenchmarks } from "./budget.ts";
import { AGENT_OK, BENCHMARKS, BUDGET, SETTINGS } from "./testing/fixtures.ts";
import type { AgentInfo } from "./types.ts";

const bench = pickBenchmarks(BENCHMARKS, "messages_whatsapp", null);
const check = (info: AgentInfo, goal: "messages_whatsapp" | "messages_messenger" = "messages_whatsapp", daily = BUDGET.daily) =>
  agentCheck(goal, { ...BUDGET, daily, total: daily * BUDGET.days }, bench, info, SETTINGS);

test("only message goals get an agent check", () => {
  assert.equal(agentCheck("sales", BUDGET, bench, AGENT_OK, SETTINGS), null);
  assert.equal(agentCheck("traffic", BUDGET, bench, AGENT_OK, SETTINGS), null);
  assert.equal(agentCheck("awareness", BUDGET, bench, AGENT_OK, SETTINGS), null);
});

test("a connected agent with room is ok, with the numbers worked out", () => {
  // 500 a day at 10 to 50 taka a chat is 10 to 50 chats; 300 replies at 5 to 7 a chat covers 42 to 60 chats.
  const c = check(AGENT_OK, "messages_whatsapp", 300);
  assert.ok(c);
  assert.equal(c.verdict, "ok");
  assert.deepEqual(c.chats_per_day, { low: 6, high: 30 });
  assert.deepEqual(c.capacity_per_day, { low: 42, high: 60 });
  assert.ok(c.notes.some((n) => /ads-only mode/.test(n)));
  assert.ok(c.notes.some((n) => /6 to 30 chats/.test(n)));
});

test("a budget that brings more chats than the replies cover is tight, then over", () => {
  const small: AgentInfo = { ...AGENT_OK, planRepliesPerDay: 100 }; // 14 to 20 chats
  assert.equal(check(small, "messages_whatsapp", 500)?.verdict, "tight"); // 10 to 50 chats
  assert.equal(check(small, "messages_whatsapp", 2000)?.verdict, "over"); // 40 to 200 chats
  assert.match(check(small, "messages_whatsapp", 2000)?.notes.join(" ") ?? "", /unanswered/);
  assert.match(check(small, "messages_whatsapp", 500)?.notes.join(" ") ?? "", /tight/);
});

test("a channel that is not connected comes first, with the right place named", () => {
  const off: AgentInfo = { ...AGENT_OK, whatsapp: { connected: false, paused: false, needsReconnect: false } };
  const c = check(off);
  assert.equal(c?.verdict, "not_connected");
  assert.match(c?.notes[0] ?? "", /Connect your WhatsApp number/);
  const broken: AgentInfo = { ...AGENT_OK, messenger: { connected: false, paused: false, needsReconnect: true } };
  assert.match(check(broken, "messages_messenger")?.notes[0] ?? "", /Reconnect your Messenger Page/);
});

test("the goal decides the channel: WhatsApp state does not matter for a Messenger goal", () => {
  const info: AgentInfo = { ...AGENT_OK, whatsapp: { connected: false, paused: false, needsReconnect: false } };
  assert.equal(check(info, "messages_messenger")?.channel, "messenger");
  assert.notEqual(check(info, "messages_messenger")?.verdict, "not_connected");
});

test("a paused agent and a plan without replies are named", () => {
  assert.equal(check({ ...AGENT_OK, whatsapp: { ...AGENT_OK.whatsapp, paused: true } })?.verdict, "paused");
  assert.equal(check({ ...AGENT_OK, planRepliesPerDay: 0 })?.verdict, "no_plan");
});

test("ads-and-direct mode warns about the free allowance", () => {
  const info: AgentInfo = { ...AGENT_OK, whatsapp: { ...AGENT_OK.whatsapp, mode: "ads_and_direct" } };
  assert.ok(check(info)?.notes.some((n) => /free monthly allowance/.test(n)));
});

test("without a benchmark the number of chats is unknown, not invented", () => {
  const c = agentCheck("messages_whatsapp", BUDGET, [], AGENT_OK, SETTINGS);
  assert.equal(c?.verdict, "unknown");
  assert.equal(c?.chats_per_day, null);
});
