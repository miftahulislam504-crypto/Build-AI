import assert from "node:assert/strict";
import { test } from "node:test";
import { DeadlineError, withDeadline, withJitter, withTimeout } from "./timeouts.ts";

type Init = { signal?: AbortSignal };

// A fetch that never answers, but stops when its signal fires, like the real one.
const hangingFetch = (_url: string, init?: Init) =>
  new Promise<never>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });

test("withTimeout cuts off a call that never answers", async () => {
  // Node does not keep the process alive for AbortSignal.timeout (a real fetch does), so hold it open here.
  const keepAlive = setTimeout(() => {}, 5000);
  try {
    const started = Date.now();
    await assert.rejects(withTimeout(hangingFetch, 40)("https://example.test"), /aborted/);
    assert.ok(Date.now() - started < 1000);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("withTimeout leaves a fast call alone and keeps a signal that was passed in", async () => {
  let seen: AbortSignal | undefined;
  const fast = withTimeout(async (_url: string, init?: Init) => {
    seen = init?.signal;
    return "ok";
  }, 1000);
  assert.equal(await fast("https://example.test"), "ok");
  assert.ok(seen);
  const own = new AbortController();
  await fast("https://example.test", { signal: own.signal });
  assert.equal(seen, own.signal);
});

test("withTimeout with zero turns the limit off", () => {
  const f = async () => 1;
  assert.equal(withTimeout(f, 0), f);
});

test("withDeadline rejects late work with a DeadlineError and passes fast work through", async () => {
  await assert.rejects(withDeadline(new Promise(() => {}), 30, "too slow"), (e: Error) => e instanceof DeadlineError && e.message === "too slow");
  assert.equal(await withDeadline(Promise.resolve(5), 1000, "x"), 5);
});

test("withJitter stays between the wait and 30 percent more", () => {
  assert.equal(withJitter(1000, 0.3, () => 0), 1000);
  assert.equal(withJitter(1000, 0.3, () => 1), 1300);
});
