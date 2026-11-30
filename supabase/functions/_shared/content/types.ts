// Types of the Content Generator (Phase 9). Plain TypeScript, no Deno or npm imports.
import type { ActiveSeason, SeasonRow } from "./seasons.ts";

export type ContentKind = "short_post" | "full_post";
export type ContentLanguage = "bn" | "en" | "both";
export type VersionLanguage = "bn" | "en";
export type ContentSourceType = "item" | "manual" | "photo";

export const CONTENT_KINDS: readonly ContentKind[] = ["short_post", "full_post"];
export const CONTENT_LANGUAGES: readonly ContentLanguage[] = ["bn", "en", "both"];

/** What the writer is allowed to say about a product. Only these facts, never a cost price. */
export interface ProductFacts {
  name: string;
  category: string | null;
  /** The shop's description or the owner's own words about the product. */
  description: string | null;
  features: string[];
  /** In taka. The only price a post may name. */
  price: number | null;
  /** Variant names only (sizes, colours). */
  variants: string[];
}

export interface ShopStyle {
  name: string;
  businessType: string;
  useEmoji: boolean;
  planId: string;
}

export interface PinnedComment {
  /** Answers the question people ask first (price, size, availability), from the facts only. */
  opener: string;
  /** Tells people how to order. */
  how_to_order: string;
  /** A question that starts replies. */
  question: string;
}

export interface ContentVersion {
  lang: VersionLanguage;
  /** short_post: the first line, built for Reels. */
  hook?: string;
  /** full_post: the title line. */
  headline?: string;
  body: string;
  cta: string;
  pinned: PinnedComment;
}

export interface ContentResult {
  versions: ContentVersion[];
}

export type SourceInput =
  | { type: "item"; itemId: string }
  | { type: "manual"; name: string; features: string; price: number | null; notes: string }
  | { type: "photo"; mime: string; base64: string; price: number | null; notes: string };

export interface GenerateInput {
  kind: ContentKind;
  language: ContentLanguage;
  source: SourceInput;
}

export interface CreditStatus {
  used: number;
  limit: number;
  left: number;
}

export type ReserveResult =
  | { ok: true; id: string; used: number; limit: number }
  | { ok: false; reason: "limit" | "no_shop"; used: number; limit: number };

export interface FinishData {
  /** The product name, shown in the history list. */
  title: string;
  result: ContentResult;
  model: string;
  inputTokens: number;
  outputTokens: number;
  seasonKeys: string[];
}

export interface ChipRow {
  category: string;
  day: string;
  chips: SampleChip[];
}

/** A sample product the owner can tap to fill in the form. */
export interface SampleChip {
  en: string;
  bn: string;
}

export interface ContentDb {
  getShopStyle(shopId: string): Promise<ShopStyle | null>;
  /** The item's public facts. null when it does not exist or belongs to another shop. */
  getItemFacts(shopId: string, itemId: string): Promise<ProductFacts | null>;
  getSeasons(): Promise<SeasonRow[]>;
  /** Takes one credit and opens a pending history row. */
  reserve(shopId: string, meta: { kind: ContentKind; language: ContentLanguage; source: ContentSourceType; title: string; itemId: string | null }): Promise<ReserveResult>;
  /** Saves the result on the pending row. */
  finish(id: string, data: FinishData): Promise<void>;
  /** Gives the credit back and removes the pending row. */
  release(id: string): Promise<void>;
  creditStatus(shopId: string): Promise<CreditStatus>;
  getChips(): Promise<ChipRow[]>;
  saveChips(row: ChipRow): Promise<void>;
}

export type { ActiveSeason, SeasonRow };
