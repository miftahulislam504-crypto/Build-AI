// Types for opening the pictures and voice messages customers send (Phase 5).
import type { AiDb, LlmProvider, MediaUsage } from "../ai/types.ts";
import type { MediaConfig } from "./config.ts";
import type { MediaDb } from "./db.ts";
import type { MediaFetch } from "./fetch.ts";

export interface MediaDeps {
  llm: LlmProvider;
  /** Used only to search the shop's items with the words the picture step came up with. */
  ai: AiDb;
  mediaDb: MediaDb;
  /** Embeds search words (null when no embedding provider is set up). */
  embed: (texts: string[]) => Promise<number[][] | null>;
  embedImage?: (image: { bytes: Uint8Array; mime: string }) => Promise<number[] | null>;
  fetchFn: MediaFetch;
  config: MediaConfig;
  /** Same score threshold the AI's own item search uses. */
  searchMinScore: number;
  /** Where to write why a file could not be opened (function logs). Never receives customer content. */
  log?: (line: string) => void;
}

export function emptyUsage(): MediaUsage {
  return { inputTokens: 0, outputTokens: 0, llmCalls: 0 };
}

export function addUsage(total: MediaUsage, more: { inputTokens: number; outputTokens: number }): void {
  total.inputTokens += more.inputTokens;
  total.outputTokens += more.outputTokens;
  total.llmCalls += 1;
}

/** What the picture step concluded. Item names only: ids never reach the AI. */
export type PictureOutcome =
  /** One shop item, compared with its photo and clearly the same. */
  | { kind: "matched"; item: string }
  /** Several possible items, or text-only candidates that could not be checked against a photo. */
  | { kind: "options"; items: string[]; verified: boolean }
  /** A product photo that is not in the shop's catalog. */
  | { kind: "no_match"; summary: string }
  /** A mobile payment or bank screen. */
  | { kind: "payment" }
  /** Not a product: a selfie, a chat screenshot, a damaged parcel, anything else. */
  | { kind: "other"; summary: string }
  | { kind: "failed"; reason: string };

export interface PictureResult {
  outcome: PictureOutcome;
  usage: MediaUsage;
}

export type TranscriptConfidence = "high" | "medium" | "low";

export type VoiceOutcome =
  | { kind: "transcript"; text: string; confidence: TranscriptConfidence; hasNumbers: boolean }
  /** Silence, noise or a language that could not be understood. */
  | { kind: "unclear"; heard: string }
  | { kind: "failed"; reason: string };

export interface VoiceResult {
  outcome: VoiceOutcome;
  usage: MediaUsage;
}
