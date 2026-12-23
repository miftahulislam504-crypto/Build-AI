// Wires the AI core to real services (Supabase, Gemini, embeddings, email) from environment settings.
// Used by the Edge Functions; the pieces it joins are tested separately.
import { configFromEnv, embedImage, type FetchLike } from "../embedding.ts";
import { withTimeout } from "../timeouts.ts";
import { type AiConfig, loadAiConfig } from "./config.ts";
import { createSupabaseAiDb, type SupabaseLike } from "./db.ts";
import { meteredLlm, supabaseUsageSink } from "./metering.ts";
import { rollingSummary, supabaseSummaryStore } from "./summary.ts";
import { makeEmbedder } from "./embed.ts";
import { GeminiProvider, geminiConfigFromEnv } from "./gemini.ts";
import { type EmailConfig, emailConfigFromEnv, type NotifyDeps } from "./notify.ts";
import type { AiDb, LlmProvider } from "./types.ts";

export interface AiRuntime {
  config: AiConfig;
  db: AiDb;
  /** Null when GEMINI_API_KEY is not set. */
  llm: LlmProvider | null;
  embed: (texts: string[]) => Promise<number[][] | null>;
  embedImage: (image: { bytes: Uint8Array; mime: string }) => Promise<number[] | null>;
  email: EmailConfig | null;
  notifyDeps: NotifyDeps;
}

export function createRuntime(
  env: (name: string) => string | undefined,
  sb: SupabaseLike,
  fetchFn: FetchLike,
): AiRuntime {
  const config = loadAiConfig(env);
  const gemini = geminiConfigFromEnv(env);
  const db = createSupabaseAiDb(sb);
  const email = emailConfigFromEnv(env);
  // R-07: every outside call has a time limit.
  const llmFetch = withTimeout(fetchFn, config.llmTimeoutMs);
  const embedFetch = withTimeout(fetchFn, config.embedTimeoutMs);
  const emailFetch = withTimeout(fetchFn, config.emailTimeoutMs);
  const llm = gemini ? new GeminiProvider(gemini, llmFetch) : null;
  // The summary is a model call of its own; its tokens are counted in ai_token_log (the reply is counted in ai_runs).
  if (llm) {
    const sink = supabaseUsageSink(sb);
    db.loadSummary = (id, shopId) =>
      rollingSummary(supabaseSummaryStore(sb), meteredLlm(llm, sink, "summary", shopId ?? null), id, config.historyMessages);
  }
  return {
    config,
    db,
    llm,
    embed: makeEmbedder(configFromEnv(env), embedFetch),
    embedImage: (image) => embedImage(image, configFromEnv(env), embedFetch),
    email,
    notifyDeps: {
      db,
      config,
      email,
      fetchFn: emailFetch,
      now: () => new Date(),
      getOwnerEmail: async (ownerId: string) => {
        const { data } = await sb.auth.admin.getUserById(ownerId);
        return data?.user?.email ?? null;
      },
    },
  };
}
