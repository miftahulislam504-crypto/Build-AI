// Text building and the embedding provider call. Pure except for the injected fetch.

export const EMBEDDING_DIMENSIONS = 1024;

export interface EmbeddingConfig {
  baseUrl: string; // OpenAI-compatible, for example https://api.openai.com/v1
  apiKey: string;
  model: string;
}

export interface ItemLike {
  name?: string | null;
  type?: string | null;
  category?: string | null;
  description?: string | null;
  attributes?: Record<string, unknown> | null;
  variants?: Array<Record<string, unknown>> | null;
}

/** The text that represents an item for semantic search. Price and stock are left out on purpose. */
export function buildItemText(item: ItemLike): string {
  const parts: string[] = [];
  if (item.name) parts.push(String(item.name).trim());
  if (item.category) parts.push(`Category: ${String(item.category).trim()}`);
  if (item.type === "service") parts.push("Type: service");
  if (item.description) parts.push(String(item.description).trim());
  if (item.attributes && typeof item.attributes === "object") {
    const pairs = Object.entries(item.attributes)
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
      .map(([k, v]) => `${k}: ${String(v)}`);
    if (pairs.length > 0) parts.push(pairs.join(", "));
  }
  if (Array.isArray(item.variants) && item.variants.length > 0) {
    const names = item.variants
      .map((v) => (v && typeof v.name === "string" ? v.name.trim() : ""))
      .filter((n) => n !== "");
    if (names.length > 0) parts.push(`Variants: ${names.join(", ")}`);
  }
  return parts.join("\n").slice(0, 4000);
}

export function buildKnowledgeText(entry: { question?: string | null; answer?: string | null }): string {
  const q = (entry.question ?? "").trim();
  const a = (entry.answer ?? "").trim();
  return `${q}\n${a}`.trim().slice(0, 4000);
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** pgvector text format: [0.1,0.2,...] */
export function toPgVector(values: number[]): string {
  return `[${values.join(",")}]`;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export function configFromEnv(get: (name: string) => string | undefined): EmbeddingConfig | null {
  const apiKey = get("EMBEDDING_API_KEY");
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (get("EMBEDDING_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: get("EMBEDDING_MODEL") ?? "text-embedding-3-small",
  };
}

/** Embeds texts with an OpenAI-compatible /embeddings endpoint, asking for 1024 dimensions. */
export async function embedTexts(
  texts: string[],
  config: EmbeddingConfig,
  fetchFn: FetchLike,
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const response = await fetchFn(`${config.baseUrl}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      input: texts,
      dimensions: EMBEDDING_DIMENSIONS,
      encoding_format: "float",
    }),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Embedding provider returned ${response.status}: ${detail}`);
  }

  const payload = (await response.json()) as { data?: Array<{ index?: number; embedding?: number[] }> };
  const data = payload.data;
  if (!Array.isArray(data) || data.length !== texts.length) {
    throw new Error("Embedding provider returned an unexpected number of vectors.");
  }

  const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return ordered.map((entry, i) => {
    const vector = entry.embedding;
    if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Vector ${i} has ${Array.isArray(vector) ? vector.length : "no"} numbers, expected ${EMBEDDING_DIMENSIONS}.`,
      );
    }
    return vector;
  });
}
