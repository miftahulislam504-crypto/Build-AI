// A model that plays back prepared answers, so pipeline tests run without any network.
import type { LlmProvider, LlmRequest, LlmResponse } from "../types.ts";

export type ScriptStep =
  | { text: string }
  | { calls: Array<{ name: string; args: Record<string, unknown> }> }
  | { blocked: string }
  | ((request: LlmRequest) => ScriptStep);

export class ScriptedLlm implements LlmProvider {
  readonly model = "scripted";
  requests: LlmRequest[] = [];
  private index = 0;
  private readonly steps: ScriptStep[];
  private readonly tokensPerCall: { input: number; output: number };

  constructor(steps: ScriptStep[], tokensPerCall = { input: 100, output: 20 }) {
    this.steps = steps;
    this.tokensPerCall = tokensPerCall;
  }

  async generate(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(JSON.parse(JSON.stringify(request)) as LlmRequest);
    let next: ScriptStep | undefined = this.steps[this.index++];
    if (next === undefined) throw new Error("ScriptedLlm ran out of steps");
    while (typeof next === "function") next = next(request);
    const step = next;

    const usage = { inputTokens: this.tokensPerCall.input, outputTokens: this.tokensPerCall.output };
    if ("blocked" in step) {
      return { content: { role: "model", parts: [] }, text: "", functionCalls: [], usage, finishReason: "SAFETY", blocked: step.blocked };
    }
    if ("calls" in step) {
      return {
        content: { role: "model", parts: step.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) },
        text: "",
        functionCalls: step.calls,
        usage,
        finishReason: "STOP",
        blocked: null,
      };
    }
    return { content: { role: "model", parts: [{ text: step.text }] }, text: step.text, functionCalls: [], usage, finishReason: "STOP", blocked: null };
  }
}
