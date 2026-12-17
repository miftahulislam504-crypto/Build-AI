// Query embeddings for item and knowledge search. Reuses the Phase 1 embedding provider settings.
import { type EmbeddingConfig, embedTexts, type FetchLike } from "../embedding.ts";

/** Returns an embedder, or one that always answers null when no provider is configured. */
export function makeEmbedder(
  config: EmbeddingConfig | null,
  fetchFn: FetchLike,
): (texts: string[]) => Promise<number[][] | null> {
  if (!config) return async () => null;
  return async (texts: string[]) => {
    if (texts.length === 0) return [];
    return await embedTexts(texts, config, fetchFn, "query");
  };
}
