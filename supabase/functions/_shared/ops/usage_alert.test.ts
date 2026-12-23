import test from "node:test";
import assert from "node:assert/strict";
import { spikeProblems } from "./usage_alert.ts";

test("H4 no spike rows, no problem", () => {
  assert.deepEqual(spikeProblems([]), []);
  assert.deepEqual(spikeProblems(null), []);
  assert.deepEqual(spikeProblems(undefined), []);
});

test("H4 a spike is one warning with a short shop reference and both numbers", () => {
  const problems = spikeProblems([{ shop_id: "bbbbbbbb-0000-0000-0000-00000000000b", tokens_24h: "900000", daily_average_7d: 50000 }]);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].code, "ai_usage_spike");
  assert.equal(problems[0].severity, "warning");
  assert.equal(problems[0].count, 1);
  assert.match(problems[0].detail, /shop bbbbbbbb: 900000 tokens in 24 hours, usually 50000 a day/);
  assert.ok(!problems[0].detail.includes("bbbbbbbb-0000"), "the full shop id is not in the answer");
  assert.match(problems[0].detail, /ai_usage\(/);
});

test("H4 several shops are one problem that lists them all", () => {
  const problems = spikeProblems([
    { shop_id: "11111111-aaaa", tokens_24h: 1000000, daily_average_7d: 1 },
    { shop_id: "22222222-aaaa", tokens_24h: 700000, daily_average_7d: 0 },
  ]);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].count, 2);
  assert.match(problems[0].detail, /shop 11111111.*shop 22222222/);
});
