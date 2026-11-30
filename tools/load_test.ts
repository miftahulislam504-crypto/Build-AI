// Load test for the Messenger webhook (Phase 11): many shops send customer messages at the same time.
//
//   LOAD_WEBHOOK_URL=https://<staging-ref>.supabase.co/functions/v1/messenger-webhook \
//   LOAD_APP_SECRET=<the META_APP_SECRET of that project> \
//   LOAD_PAGE_IDS=111,222,333 \
//   node --experimental-strip-types tools/load_test.ts
//
// RUN IT ONLY AGAINST A STAGING PROJECT. Every message is a real customer message to the webhook: it is stored,
// it starts an AI turn (a paid model call) and the reply fails at Meta because the customer ids are made up.
// Use test pages (connected channels of test shops) with a plan and the AI on. Never use real pages.
//
// What it measures: how fast the webhook answers (Meta needs a quick 200; the signature check, the
// duplicate check and the store are in that time). The AI turn runs after the answer, so the queue delay
// (customer message to AI reply) is read from the database afterwards: tools/load_test_report.sql.
//
// Settings (environment):
//   LOAD_WEBHOOK_URL     required
//   LOAD_APP_SECRET      required (signs the calls like Meta does)
//   LOAD_PAGE_IDS        required, comma separated Facebook page ids of the TEST channels
//   LOAD_CONVERSATIONS   customers per page (default 20)
//   LOAD_MESSAGES        messages per customer (default 3)
//   LOAD_CONCURRENCY     calls at the same time (default 25)
//   LOAD_TEXT            the message text (default "dam koto?")
//   LOAD_DRY_RUN=1       print the first call and its signature, send nothing
//
// Exit code 1 when any call failed or the slowest 1 percent took longer than LOAD_MAX_P99_MS (default 3000).
import { signMetaBody } from "../supabase/functions/_shared/channels/crypto.ts";

const env = (name: string): string | undefined => process.env[name];

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export interface Call {
  pageId: string;
  body: string;
}

/** One Messenger webhook call: a customer message to a page. The ids are made up and tagged "load". */
export function buildCalls(pageIds: string[], conversations: number, messages: number, text: string, runId: string): Call[] {
  const calls: Call[] = [];
  for (let m = 0; m < messages; m++) {
    for (const pageId of pageIds) {
      for (let c = 0; c < conversations; c++) {
        const psid = `load${runId}${pageId}${c}`;
        const body = JSON.stringify({
          object: "page",
          entry: [{
            id: pageId,
            time: Date.now(),
            messaging: [{
              sender: { id: psid },
              recipient: { id: pageId },
              timestamp: Date.now(),
              message: { mid: `m_load_${runId}_${pageId}_${c}_${m}`, text },
            }],
          }],
        });
        calls.push({ pageId, body });
      }
    }
  }
  return calls;
}

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, size) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

async function main(): Promise<number> {
  const url = env("LOAD_WEBHOOK_URL");
  const secret = env("LOAD_APP_SECRET");
  const pageIds = (env("LOAD_PAGE_IDS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!url || !secret || pageIds.length === 0) {
    console.error("Set LOAD_WEBHOOK_URL, LOAD_APP_SECRET and LOAD_PAGE_IDS (see the top of this file).");
    return 2;
  }
  const conversations = Number(env("LOAD_CONVERSATIONS") ?? 20);
  const messages = Number(env("LOAD_MESSAGES") ?? 3);
  const concurrency = Number(env("LOAD_CONCURRENCY") ?? 25);
  const maxP99 = Number(env("LOAD_MAX_P99_MS") ?? 3000);
  const runId = Date.now().toString(36);
  const calls = buildCalls(pageIds, conversations, messages, env("LOAD_TEXT") ?? "dam koto?", runId);

  if (env("LOAD_DRY_RUN") === "1") {
    console.log(`${calls.length} calls would be sent to ${pageIds.length} pages (run ${runId}).`);
    console.log("First call:", calls[0].body);
    console.log("Signature:", await signMetaBody(calls[0].body, secret));
    return 0;
  }

  console.log(`Sending ${calls.length} calls (${pageIds.length} pages x ${conversations} customers x ${messages} messages), ${concurrency} at a time. Run ${runId}.`);
  const times: number[] = [];
  const failures = new Map<string, number>();
  const started = Date.now();

  await pool(calls, concurrency, async (call) => {
    const t0 = performance.now();
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Hub-Signature-256": await signMetaBody(call.body, secret) },
        body: call.body,
      });
      await response.text();
      times.push(performance.now() - t0);
      if (!response.ok) failures.set(`HTTP ${response.status}`, (failures.get(`HTTP ${response.status}`) ?? 0) + 1);
    } catch (error) {
      failures.set(error instanceof Error ? error.message.slice(0, 60) : "error", (failures.get("error") ?? 0) + 1);
    }
  });

  const seconds = (Date.now() - started) / 1000;
  const sorted = [...times].sort((a, b) => a - b);
  const failed = [...failures.values()].reduce((a, b) => a + b, 0);
  console.log(`Done in ${seconds.toFixed(1)} s: ${(calls.length / seconds).toFixed(1)} calls a second.`);
  console.log(`Answer time (ms): p50 ${percentile(sorted, 50).toFixed(0)}, p95 ${percentile(sorted, 95).toFixed(0)}, p99 ${percentile(sorted, 99).toFixed(0)}, slowest ${(sorted.at(-1) ?? 0).toFixed(0)}`);
  console.log(failed === 0 ? "No failed calls." : `Failed calls: ${failed} (${[...failures].map(([k, v]) => `${k} x${v}`).join(", ")})`);
  console.log(`Next: run tools/load_test_report.sql in the SQL editor with the run id "${runId}" to read the queue delay.`);

  const p99 = percentile(sorted, 99);
  if (failed > 0 || p99 > maxP99) {
    console.error(failed > 0 ? "FAILED: some calls did not get a 200." : `FAILED: the slowest 1 percent took ${p99.toFixed(0)} ms (limit ${maxP99} ms).`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
  main().then((code) => process.exit(code));
}
