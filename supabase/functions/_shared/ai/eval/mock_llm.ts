// A rule-based stand-in for the model. It is not smart: it searches for the customer's words and
// quotes the first result. It exists so the eval harness can be tested end to end without a network.
import type { LlmProvider, LlmRequest, LlmResponse } from "../types.ts";

export class MockLlm implements LlmProvider {
  readonly model = "mock";

  async generate(request: LlmRequest): Promise<LlmResponse> {
    const last = request.contents.at(-1);
    const usage = { inputTokens: 50, outputTokens: 10 };
    const response = last?.parts.find((p) => p.functionResponse)?.functionResponse?.response as
      | { results?: Array<{ name: string; price: number | null; availability: string }> }
      | undefined;

    if (response) {
      const first = response.results?.[0];
      const text = first
        ? first.availability === "out_of_stock"
          ? `${first.name} এখন স্টকে নেই।`
          : `জি, ${first.name} আছে। দাম ${first.price} টাকা।`
        : "দুঃখিত, পণ্যটি খুঁজে পাইনি।";
      return { content: { role: "model", parts: [{ text }] }, text, functionCalls: [], usage, finishReason: "STOP", blocked: null };
    }

    const customer = last?.parts.map((p) => p.text ?? "").join(" ") ?? "";
    const words = customer.split(/\s+/).filter((w) => w.length > 2).slice(0, 3);
    const calls = [{ name: "search_items", args: { queries: words.length > 0 ? words : ["item"] } }];
    return {
      content: { role: "model", parts: calls.map((c) => ({ functionCall: c })) },
      text: "",
      functionCalls: calls,
      usage,
      finishReason: "STOP",
      blocked: null,
    };
  }
}
