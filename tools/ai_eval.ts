// Runs the AI eval (162 cases) against the real Gemini model.
//
//   GEMINI_API_KEY=... node --experimental-strip-types tools/ai_eval.ts
//
// Settings (environment):
//   GEMINI_API_KEY          required
//   GEMINI_MODELS           comma separated model ids to compare. Default: GEMINI_MODEL or the built-in default
//   GEMINI_THINKING_LEVEL   optional: minimal, low, medium, high
//   EVAL_FILTER             only run cases whose id or category contains this text
//   EVAL_LIMIT              only run the first N cases
//   EVAL_CONCURRENCY        parallel cases (default 3)
//   EVAL_PRICE_IN_PER_M     USD per million input tokens (for the cost estimate)
//   EVAL_PRICE_OUT_PER_M    USD per million output tokens
//   EVAL_USD_BDT            taka per USD (optional)
//   EVAL_OUT                folder for the report (default eval-report)
//   EVAL_MOCK=1             use the rule-based mock model (tests the harness only)
//
// Exit code 1 when the gate fails: any cost-price leak, wrong price or stock, duplicate order or wrong order total.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_AI_CONFIG, loadAiConfig } from "../supabase/functions/_shared/ai/config.ts";
import { GeminiProvider, geminiConfigFromEnv } from "../supabase/functions/_shared/ai/gemini.ts";
import { MockLlm } from "../supabase/functions/_shared/ai/eval/mock_llm.ts";
import { type CaseResult, type EvalCase, renderReport, runCase, summarise } from "../supabase/functions/_shared/ai/eval/runner.ts";
import type { LlmProvider } from "../supabase/functions/_shared/ai/types.ts";

const env = (name: string): string | undefined => process.env[name];

async function pool<T, R>(items: T[], size: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, size) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i], i);
      }
    }),
  );
  return out;
}

async function main(): Promise<number> {
  let cases = JSON.parse(readFileSync(new URL("../supabase/functions/_shared/ai/eval/cases.json", import.meta.url), "utf-8")) as EvalCase[];
  const filter = env("EVAL_FILTER");
  if (filter) cases = cases.filter((c) => c.id.includes(filter) || c.category.includes(filter));
  const limit = Number(env("EVAL_LIMIT"));
  if (Number.isFinite(limit) && limit > 0) cases = cases.slice(0, limit);

  const mock = env("EVAL_MOCK") === "1";
  const base = geminiConfigFromEnv((n) => (n === "GEMINI_API_KEY" && mock ? "mock" : env(n)));
  if (!base) {
    console.error("GEMINI_API_KEY is not set.");
    return 2;
  }
  const models = (env("GEMINI_MODELS") ?? base.model).split(",").map((m) => m.trim()).filter(Boolean);
  const config = { ...DEFAULT_AI_CONFIG, ...loadAiConfig(env) };
  const concurrency = Number(env("EVAL_CONCURRENCY")) || 3;

  const summaries = [];
  const resultsByModel = new Map<string, CaseResult[]>();
  for (const model of models) {
    const llm: LlmProvider = mock
      ? new MockLlm()
      : new GeminiProvider({ ...base, model }, (url, init) => fetch(url, init));
    console.log(`\nModel ${llm.model}: running ${cases.length} cases...`);
    let done = 0;
    const results = await pool(cases, concurrency, async (c) => {
      let result: CaseResult;
      try {
        result = await runCase(llm, c, config);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        result = { id: c.id, category: c.category, passed: false, failures: [{ kind: "status", detail: `Run failed: ${detail}` }], turns: [], orders: [] };
      }
      done++;
      if (done % 10 === 0 || done === cases.length) console.log(`  ${done}/${cases.length}`);
      return result;
    });
    resultsByModel.set(llm.model, results);
    summaries.push(summarise(llm.model, results));
  }

  const inPerM = Number(env("EVAL_PRICE_IN_PER_M"));
  const outPerM = Number(env("EVAL_PRICE_OUT_PER_M"));
  const usdBdt = Number(env("EVAL_USD_BDT"));
  const price = Number.isFinite(inPerM) && inPerM > 0 && Number.isFinite(outPerM) && outPerM > 0
    ? { inPerM, outPerM, usdBdt: Number.isFinite(usdBdt) && usdBdt > 0 ? usdBdt : null }
    : undefined;

  const report = renderReport(summaries, resultsByModel, price);
  const out = env("EVAL_OUT") ?? "eval-report";
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/report.md`, report);
  writeFileSync(`${out}/results.json`, JSON.stringify({ summaries, results: Object.fromEntries(resultsByModel) }, null, 1));

  console.log("\n" + report.split("\n## ")[0]);
  console.log(`Full report: ${out}/report.md`);
  return summaries.every((s) => s.gatePassed) ? 0 : 1;
}

main().then((code) => process.exit(code));
