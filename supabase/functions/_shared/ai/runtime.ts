// Wires the AI core to real services (Supabase, Gemini, embeddings, email) from environment settings.
// Used by the Edge Functions; the pieces it joins are tested separately.
import { configFromEnv, embedImage, type FetchLike } from "../embedding.ts";
import { type AiConfig, loadAiConfig } from "./config.ts";
import { createSupabaseAiDb, type SupabaseLike } from "./db.ts";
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
  const llm = gemini ? new GeminiProvider(gemini, fetchFn) : null;
  if (llm) db.loadSummary = (id) => rollingSummary(supabaseSummaryStore(sb), llm, id, config.historyMessages);
  return {
    config,
    db,
    llm,
    embed: makeEmbedder(configFromEnv(env), fetchFn),
    embedImage: (image) => embedImage(image, configFromEnv(env), fetchFn),
    email,
    notifyDeps: {
      db,
      config,
      email,
      fetchFn,
      now: () => new Date(),
      getOwnerEmail: async (ownerId: string) => {
        const { data } = await sb.auth.admin.getUserById(ownerId);
        return data?.user?.email ?? null;
      },
    },
  };
}
