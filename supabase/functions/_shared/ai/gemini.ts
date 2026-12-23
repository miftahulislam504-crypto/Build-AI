// Gemini provider (Google AI Studio / Gemini API, generateContent with function calling).
// Only this file knows Gemini's request and response format.
import type { FetchLike } from "../embedding.ts";
import { withJitter } from "../timeouts.ts";
import type { LlmContent, LlmPart, LlmProvider, LlmRequest, LlmResponse } from "./types.ts";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";
export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export interface GeminiConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  /** Optional thinking effort for Gemini 3 models: minimal, low, medium or high. */
  thinkingLevel: string | null;
  /** Optional thinking token budget for Gemini 2.5 models. */
  thinkingBudget: number | null;
}

export function geminiConfigFromEnv(get: (name: string) => string | undefined): GeminiConfig | null {
  const apiKey = get("GEMINI_API_KEY");
  if (!apiKey) return null;
  const budget = Number(get("GEMINI_THINKING_BUDGET"));
  return {
    apiKey,
    model: get("GEMINI_MODEL")?.trim() || DEFAULT_GEMINI_MODEL,
    baseUrl: (get("GEMINI_BASE_URL")?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, ""),
    thinkingLevel: get("GEMINI_THINKING_LEVEL")?.trim() || null,
    thinkingBudget: get("GEMINI_THINKING_BUDGET") && Number.isFinite(budget) ? budget : null,
  };
}

interface GeminiCandidate {
  content?: { role?: string; parts?: LlmPart[] };
  finishReason?: string;
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
}

const BLOCKING_FINISH = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY"]);

export class GeminiProvider implements LlmProvider {
  readonly model: string;
  private readonly config: GeminiConfig;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(config: GeminiConfig, fetchFn: FetchLike, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.config = config;
    this.model = config.model;
    this.fetchFn = fetchFn;
    this.sleep = sleep;
  }

  buildBody(request: LlmRequest): Record<string, unknown> {
    const generationConfig: Record<string, unknown> = { maxOutputTokens: request.maxOutputTokens };
    if (request.temperature >= 0) generationConfig.temperature = request.temperature;
    if (request.json) generationConfig.responseMimeType = "application/json";
    const thinking: Record<string, unknown> = {};
    if (this.config.thinkingLevel) thinking.thinkingLevel = this.config.thinkingLevel;
    if (this.config.thinkingBudget !== null) thinking.thinkingBudget = this.config.thinkingBudget;
    if (Object.keys(thinking).length > 0) generationConfig.thinkingConfig = thinking;

    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: request.contents,
      generationConfig,
    };
    if (request.tools && request.tools.length > 0) {
      body.tools = [{ functionDeclarations: request.tools }];
      body.toolConfig = { functionCallingConfig: { mode: "AUTO" } };
    }
    return body;
  }

  async generate(request: LlmRequest): Promise<LlmResponse> {
    const url = `${this.config.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": this.config.apiKey },
      body: JSON.stringify(this.buildBody(request)),
    };

    let response = await this.fetchFn(url, init);
    // Busy or rate-limited: wait a little and try again, up to two more times.
    for (let attempt = 0; attempt < 2 && (response.status === 429 || response.status >= 500); attempt++) {
      await this.sleep(withJitter(700 * (attempt + 1)));
      response = await this.fetchFn(url, init);
    }
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400);
      throw new Error(`Gemini returned ${response.status}: ${detail}`);
    }

    return parseGeminiResponse((await response.json()) as GeminiResponse);
  }
}

export function parseGeminiResponse(payload: GeminiResponse): LlmResponse {
  const usage = {
    inputTokens: payload.usageMetadata?.promptTokenCount ?? 0,
    // Thinking tokens are billed like output tokens.
    outputTokens: (payload.usageMetadata?.candidatesTokenCount ?? 0) + (payload.usageMetadata?.thoughtsTokenCount ?? 0),
    // Part of promptTokenCount that Gemini's implicit cache served. It makes the input cheaper, so it is worth watching.
    cachedTokens: payload.usageMetadata?.cachedContentTokenCount ?? 0,
  };

  const empty = (blocked: string | null, finishReason: string | null): LlmResponse => ({
    content: { role: "model", parts: [] },
    text: "",
    functionCalls: [],
    usage,
    finishReason,
    blocked,
  });

  if (payload.promptFeedback?.blockReason) return empty(payload.promptFeedback.blockReason, null);

  const candidate = payload.candidates?.[0];
  if (!candidate) return empty("NO_CANDIDATE", null);

  const parts = candidate.content?.parts ?? [];
  const finishReason = candidate.finishReason ?? null;
  if (parts.length === 0 && finishReason && BLOCKING_FINISH.has(finishReason)) return empty(finishReason, finishReason);

  const content: LlmContent = { role: "model", parts };
  const text = parts
    .filter((p) => typeof p.text === "string" && p.thought !== true)
    .map((p) => p.text as string)
    .join("")
    .trim();
  const functionCalls = parts
    .filter((p) => p.functionCall)
    .map((p) => ({ name: p.functionCall!.name, args: (p.functionCall!.args ?? {}) as Record<string, unknown> }));

  return { content, text, functionCalls, usage, finishReason, blocked: null };
}
