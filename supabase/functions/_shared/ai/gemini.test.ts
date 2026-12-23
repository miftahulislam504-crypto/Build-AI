import test from "node:test";
import assert from "node:assert/strict";
import { GeminiProvider, geminiConfigFromEnv, parseGeminiResponse } from "./gemini.ts";
import { TOOL_DECLARATIONS } from "./tools.ts";

const config = { apiKey: "k", model: "gemini-test", baseUrl: "https://example.test/v1beta", thinkingLevel: null, thinkingBudget: null };

function reply(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) };
}

test("config reads the environment with sensible defaults", () => {
  assert.equal(geminiConfigFromEnv(() => undefined), null);
  const c = geminiConfigFromEnv((n) => ({ GEMINI_API_KEY: "abc", GEMINI_THINKING_LEVEL: "low" } as Record<string, string>)[n]);
  assert.equal(c?.model, "gemini-3.5-flash");
  assert.equal(c?.thinkingLevel, "low");
  assert.equal(c?.thinkingBudget, null);
  const d = geminiConfigFromEnv((n) => ({ GEMINI_API_KEY: "abc", GEMINI_MODEL: "gemini-3.1-flash-lite", GEMINI_THINKING_BUDGET: "0" } as Record<string, string>)[n]);
  assert.equal(d?.model, "gemini-3.1-flash-lite");
  assert.equal(d?.thinkingBudget, 0);
});

test("the request has the system prompt, tools, history and generation settings", async () => {
  type Seen = { url: string; headers: Record<string, string>; body: Record<string, any> };
  const captured: Seen[] = [];
  const provider = new GeminiProvider({ ...config, thinkingLevel: "low" }, async (url, init) => {
    captured.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return reply({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 } });
  });
  await provider.generate({
    system: "SYS",
    contents: [{ role: "user", parts: [{ text: "hi" }] }],
    tools: TOOL_DECLARATIONS,
    maxOutputTokens: 500,
    temperature: 0.2,
  });
  const s = captured[0];
  assert.equal(s.url, "https://example.test/v1beta/models/gemini-test:generateContent");
  assert.equal(s.headers["x-goog-api-key"], "k");
  assert.equal(s.body.systemInstruction.parts[0].text, "SYS");
  assert.equal(s.body.contents[0].parts[0].text, "hi");
  assert.equal(s.body.tools[0].functionDeclarations.length, 6);
  assert.equal(s.body.generationConfig.maxOutputTokens, 500);
  assert.equal(s.body.generationConfig.temperature, 0.2);
  assert.deepEqual(s.body.generationConfig.thinkingConfig, { thinkingLevel: "low" });
});

test("a negative temperature is left out so the model default applies", async () => {
  const captured: Array<Record<string, any>> = [];
  const provider = new GeminiProvider(config, async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return reply({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
  });
  await provider.generate({ system: "s", contents: [], maxOutputTokens: 100, temperature: -1 });
  assert.equal("temperature" in captured[0].generationConfig, false);
});

test("function declarations use only schema fields Gemini accepts", () => {
  const allowed = new Set(["type", "description", "enum", "items", "properties", "required"]);
  const visit = (node: unknown, path: string): void => {
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    if ("type" in obj) {
      for (const key of Object.keys(obj)) assert.ok(allowed.has(key), `${path}: field ${key} may not be accepted`);
      if (obj.type === "object") assert.ok(obj.properties && Object.keys(obj.properties as object).length > 0, `${path}: an object needs properties`);
    }
    for (const [key, value] of Object.entries(obj)) {
      if (key === "properties") for (const [name, child] of Object.entries(value as object)) visit(child, `${path}.${name}`);
      else if (key === "items") visit(value, `${path}[]`);
    }
  };
  for (const tool of TOOL_DECLARATIONS) visit(tool.parameters, tool.name);
});

test("function calls keep their thought signature and usage counts thinking tokens", () => {
  const parsed = parseGeminiResponse({
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ functionCall: { name: "search_items", args: { queries: ["x"] } }, thoughtSignature: "SIG" }],
        },
        finishReason: "STOP",
      },
    ],
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 15, thoughtsTokenCount: 40 },
  });
  assert.deepEqual(parsed.functionCalls, [{ name: "search_items", args: { queries: ["x"] } }]);
  assert.equal(parsed.content.parts[0].thoughtSignature, "SIG");
  assert.deepEqual(parsed.usage, { inputTokens: 120, outputTokens: 55, cachedTokens: 0 });
  assert.equal(parsed.text, "");
});

test("tokens that Gemini served from its cache are reported, and stay part of the input count", () => {
  const parsed = parseGeminiResponse({
    candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 30, cachedContentTokenCount: 4096 },
  });
  assert.deepEqual(parsed.usage, { inputTokens: 5000, outputTokens: 30, cachedTokens: 4096 });
});

test("a blocked answer still reports its usage, with no cached tokens when none are given", () => {
  const parsed = parseGeminiResponse({ promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 10 } });
  assert.deepEqual(parsed.usage, { inputTokens: 10, outputTokens: 0, cachedTokens: 0 });
});

test("thought parts are not part of the reply text", () => {
  const parsed = parseGeminiResponse({
    candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: "জি, আছে।" }] }, finishReason: "STOP" }],
  });
  assert.equal(parsed.text, "জি, আছে।");
});

test("blocked prompts and safety stops are reported", () => {
  assert.equal(parseGeminiResponse({ promptFeedback: { blockReason: "SAFETY" } }).blocked, "SAFETY");
  assert.equal(parseGeminiResponse({ candidates: [{ finishReason: "SAFETY" }] }).blocked, "SAFETY");
  assert.equal(parseGeminiResponse({}).blocked, "NO_CANDIDATE");
  const malformed = parseGeminiResponse({ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] });
  assert.equal(malformed.blocked, null);
  assert.equal(malformed.text, "");
});

test("busy responses are retried, other errors throw", async () => {
  let calls = 0;
  const provider = new GeminiProvider(
    config,
    async () => {
      calls++;
      return calls < 3 ? reply({ error: "busy" }, 503) : reply({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
    },
    async () => {},
  );
  const result = await provider.generate({ system: "s", contents: [], maxOutputTokens: 10, temperature: 0 });
  assert.equal(result.text, "ok");
  assert.equal(calls, 3);

  const failing = new GeminiProvider(config, async () => reply({ error: { message: "bad key" } }, 400), async () => {});
  await assert.rejects(() => failing.generate({ system: "s", contents: [], maxOutputTokens: 10, temperature: 0 }), /Gemini returned 400/);
});
