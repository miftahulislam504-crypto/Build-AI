// Text building and the embedding provider call. Pure except for the injected fetch.

export const EMBEDDING_DIMENSIONS = 1024;

export interface EmbeddingConfig {
  baseUrl: string; // OpenAI-compatible, for example https://api.openai.com/v1
  apiKey: string;
  model: string;
  /** True when the Gemini API is used directly (text and pictures share one vector space). */
  gemini?: boolean;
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
  if (!apiKey) {
    // No separate provider: use the Gemini key the AI already has.
    const geminiKey = get("GEMINI_API_KEY");
    if (!geminiKey) return null;
    const model = get("EMBEDDING_MODEL");
    return {
      apiKey: geminiKey,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: model?.startsWith("gemini-") ? model : "gemini-embedding-2",
      gemini: true,
    };
  }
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
  kind: "query" | "document" = "document",
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (config.gemini) {
    // The task prefixes Google recommends for retrieval with this model.
    const prefix = kind === "query" ? "task: search result | query: " : "title: none | text: ";
    return await Promise.all(texts.map((text) => embedGemini([{ text: prefix + text }], config, fetchFn)));
  }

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

async function embedGemini(parts: unknown[], config: EmbeddingConfig, fetchFn: FetchLike): Promise<number[]> {
  const response = await fetchFn(`${config.baseUrl}/models/${config.model}:embedContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
    body: JSON.stringify({
      model: `models/${config.model}`,
      content: { parts },
      output_dimensionality: EMBEDDING_DIMENSIONS,
    }),
  });
  if (!response.ok) {
    throw new Error(`Embedding provider returned ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const payload = (await response.json()) as { embedding?: { values?: number[] } };
  const values = payload.embedding?.values;
  if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error("Embedding provider returned an unexpected vector.");
  }
  return values;
}

/** A picture's vector, comparable with item text vectors. Null when the provider cannot read pictures. */
export async function embedImage(
  image: { bytes: Uint8Array; mime: string },
  config: EmbeddingConfig | null,
  fetchFn: FetchLike,
): Promise<number[] | null> {
  if (!config?.gemini) return null;
  let binary = "";
  for (let i = 0; i < image.bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...image.bytes.subarray(i, i + 0x8000));
  }
  return await embedGemini([{ inline_data: { mime_type: image.mime, data: btoa(binary) } }], config, fetchFn);
}
