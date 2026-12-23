import assert from "node:assert/strict";
import { test } from "node:test";
import { collectHealth } from "./health.ts";
import { noteSecurityEvent } from "./security_events.ts";

type Answer = { data?: unknown; error?: { message: string } | null };

function fake(answers: Record<string, Answer>) {
  const calls: Array<[string, unknown]> = [];
  return {
    calls,
    rpc(name: string, args?: unknown) {
      calls.push([name, args]);
      return Promise.resolve({ data: null, error: null, ...(answers[name] ?? {}) });
    },
  };
}

const clean = { ok: true, checked_at: "2026-12-23T00:00:00Z", problems: [] };
const problem = (code: string) => ({ code, severity: "warning", count: 1, detail: "x" });
const quiet = () => {};

test("health is ok only when all three checks find nothing", async () => {
  const health = await collectHealth(fake({ ops_health: { data: clean }, ai_usage_spikes: { data: [] }, ops_health_extra: { data: [] } }), quiet);
  assert.equal(health?.ok, true);
  assert.deepEqual(health?.problems, []);
});

test("an extra check's problem turns the answer not ok", async () => {
  const health = await collectHealth(fake({ ops_health: { data: clean }, ops_health_extra: { data: [problem("backup_failed")] } }), quiet);
  assert.equal(health?.ok, false);
  assert.deepEqual(health?.problems.map((p) => p.code), ["backup_failed"]);
});

test("a broken main check is null, never 'all fine'", async () => {
  assert.equal(await collectHealth(fake({ ops_health: { error: { message: "no function" } } }), quiet), null);
});

test("broken additions are logged and the main answer is still given", async () => {
  const logged: string[] = [];
  const health = await collectHealth(
    fake({
      ops_health: { data: { ...clean, ok: false, problems: [problem("queue_backlog")] } },
      ai_usage_spikes: { error: { message: "missing" } },
      ops_health_extra: { error: { message: "missing" } },
    }),
    (message) => logged.push(message),
  );
  assert.equal(health?.ok, false);
  assert.deepEqual(health?.problems.map((p) => p.code), ["queue_backlog"]);
  assert.equal(logged.length, 2);
});

test("a refused request is counted with its kind and function only", async () => {
  const sb = fake({});
  await noteSecurityEvent(sb, "bad_signature", "messenger-webhook", quiet);
  assert.deepEqual(sb.calls, [["note_security_event", { p_kind: "bad_signature", p_source: "messenger-webhook" }]]);
});

test("counting never throws, also before the migration is applied or with the database down", async () => {
  const logged: string[] = [];
  const log = (message: string) => logged.push(message);
  await noteSecurityEvent(fake({ note_security_event: { error: { message: "function does not exist" } } }), "access_denied", "admin", log);
  await noteSecurityEvent({ rpc: () => Promise.reject(new Error("network")) }, "access_denied", "admin", log);
  assert.equal(logged.length, 2);
});
