// Counts the tokens of model calls that are not a chat reply: the rolling summary, the content writer, the ad plan
// and the daily sample chips. A chat reply is already one row of ai_runs. The count goes to the table ai_token_log,
// next to ai_runs, so the monthly budget email and the usage report see all of it (Release 5, H4).
//
// It wraps a provider and changes nothing about the call. Counting never breaks the feature it counts: a failed
// insert is ignored, and a call that fails or times out returns no usage, so it is not counted (the provider may
// still bill it; the invoice is the last word).
import type { LlmProvider } from "./types.ts";

export type UsageFeature = "summary" | "content" | "ad_plan" | "chips";

export interface UsageRecord {
  /** Null for work that belongs to no shop (the daily sample chips). */
  shopId: string | null;
  feature: UsageFeature;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export type UsageSink = (record: UsageRecord) => Promise<void>;

export function meteredLlm(llm: LlmProvider, sink: UsageSink, feature: UsageFeature, shopId: string | null): LlmProvider {
  return {
    model: llm.model,
    async generate(request) {
      const response = await llm.generate(request);
      try {
        await sink({
          shopId,
          feature,
          model: llm.model,
          inputTokens: response.usage.inputTokens,
          outputTokens: response.usage.outputTokens,
          cachedTokens: response.usage.cachedTokens ?? 0,
        });
      } catch {
        // Counting must never fail the feature.
      }
      return response;
    },
  };
}

// deno-lint-ignore no-explicit-any
export function supabaseUsageSink(sb: any): UsageSink {
  return async (record) => {
    const { error } = await sb.from("ai_token_log").insert({
      shop_id: record.shopId,
      feature: record.feature,
      model: record.model,
      input_tokens: Math.max(0, Math.round(record.inputTokens)),
      output_tokens: Math.max(0, Math.round(record.outputTokens)),
      cached_tokens: Math.max(0, Math.round(record.cachedTokens)),
    });
    if (error) throw error;
  };
}
