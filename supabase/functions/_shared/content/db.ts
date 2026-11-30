// The ContentDb on Supabase. Uses the service role. The item query names its columns (name, category,
// description, price, variants, attributes), so nothing else about an item can come through it.
import type { SeasonRow } from "./seasons.ts";
import type { ChipRow, ContentDb, CreditStatus, FinishData, ProductFacts, ReserveResult, SampleChip, ShopStyle } from "./types.ts";

// deno-lint-ignore no-explicit-any
type Client = any;

function fail(what: string, error: { message?: string } | null): never {
  // The message names a database function at most; it never holds a phone number or a token.
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`.slice(0, 200));
}

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Variant names only (the stock and anything else in a variant stay behind). */
function variantNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    const name = v && typeof v === "object" ? (v as Record<string, unknown>)["name"] : null;
    if (typeof name === "string" && name.trim() !== "") out.push(name.trim().slice(0, 60));
    if (out.length >= 12) break;
  }
  return out;
}

/** Short text attributes (material, fabric, colour) as "key: value" lines for the writer. */
function attributeLines(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const out: string[] = [];
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if ((typeof v === "string" || typeof v === "number") && String(v).trim() !== "") out.push(`${key.slice(0, 40)}: ${String(v).trim().slice(0, 80)}`);
    if (out.length >= 8) break;
  }
  return out;
}

export function createSupabaseContentDb(sb: Client): ContentDb {
  return {
    async getShopStyle(shopId: string): Promise<ShopStyle | null> {
      const { data, error } = await sb.from("shops").select("name, business_type, ai_use_emoji, plan_id").eq("id", shopId).maybeSingle();
      if (error) fail("Could not read the shop", error);
      if (!data) return null;
      return { name: String(data.name ?? ""), businessType: String(data.business_type ?? "general"), useEmoji: data.ai_use_emoji === true, planId: String(data.plan_id ?? "") };
    },

    async getItemFacts(shopId: string, itemId: string): Promise<ProductFacts | null> {
      const { data, error } = await sb
        .from("items")
        .select("name, category, description, price, variants, attributes")
        .eq("id", itemId)
        .eq("shop_id", shopId)
        .maybeSingle();
      if (error) fail("Could not read the product", error);
      if (!data) return null;
      const price = num(data.price);
      return {
        name: String(data.name ?? "").slice(0, 200),
        category: typeof data.category === "string" && data.category.trim() !== "" ? data.category.trim() : null,
        description: typeof data.description === "string" && data.description.trim() !== "" ? data.description.trim().slice(0, 1500) : null,
        features: attributeLines(data.attributes),
        price: price !== null && price > 0 ? price : null,
        variants: variantNames(data.variants),
      };
    },

    async getSeasons(): Promise<SeasonRow[]> {
      const { data, error } = await sb.from("content_seasons").select("*").order("sort_order");
      if (error) fail("Could not read the season calendar", error);
      return (data ?? []).map((r: Record<string, unknown>): SeasonRow => ({
        key: String(r["key"]),
        nameEn: String(r["name_en"]),
        nameBn: String(r["name_bn"]),
        kind: r["kind"] as SeasonRow["kind"],
        month: Number(r["month"]),
        day: Number(r["day"]),
        endMonth: r["end_month"] === null ? null : Number(r["end_month"]),
        endDay: r["end_day"] === null ? null : Number(r["end_day"]),
        durationDays: Number(r["duration_days"]),
        leadDays: Number(r["lead_days"]),
        dateAdjustDays: Number(r["date_adjust_days"]),
        hintEn: String(r["hint_en"] ?? ""),
        hintBn: String(r["hint_bn"] ?? ""),
        active: r["active"] === true,
      }));
    },

    async reserve(shopId, meta): Promise<ReserveResult> {
      const { data, error } = await sb.rpc("content_reserve", {
        p_shop_id: shopId,
        p_kind: meta.kind,
        p_language: meta.language,
        p_source: meta.source,
        p_title: meta.title,
        p_item_id: meta.itemId,
      });
      if (error) fail("Could not take a content credit", error);
      if (data?.ok === true) return { ok: true, id: String(data.id), used: Number(data.used), limit: Number(data.limit) };
      return { ok: false, reason: data?.reason === "no_shop" ? "no_shop" : "limit", used: Number(data?.used ?? 0), limit: Number(data?.limit ?? 0) };
    },

    async finish(id: string, data: FinishData): Promise<void> {
      const { error } = await sb.rpc("content_finish", {
        p_id: id,
        p_title: data.title,
        p_result: data.result,
        p_model: data.model,
        p_input_tokens: data.inputTokens,
        p_output_tokens: data.outputTokens,
        p_season_keys: data.seasonKeys,
      });
      if (error) fail("Could not save the draft", error);
    },

    async release(id: string): Promise<void> {
      const { error } = await sb.rpc("content_release", { p_id: id });
      if (error) fail("Could not give the credit back", error);
    },

    async creditStatus(shopId: string): Promise<CreditStatus> {
      const { data, error } = await sb.rpc("content_credit_status", { p_shop_id: shopId });
      if (error) fail("Could not read the content credits", error);
      const used = Number(data?.used ?? 0);
      const limit = Number(data?.limit ?? 0);
      return { used, limit, left: Math.max(limit - used, 0) };
    },

    async getChips(): Promise<ChipRow[]> {
      // The last week is enough: the app shows the newest row of each category.
      const since = new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10);
      const { data, error } = await sb.from("content_chips").select("category, day, chips").gte("day", since);
      if (error) fail("Could not read the chips", error);
      return (data ?? []).map((r: Record<string, unknown>): ChipRow => ({
        category: String(r["category"]),
        day: String(r["day"]),
        chips: Array.isArray(r["chips"]) ? (r["chips"] as SampleChip[]) : [],
      }));
    },

    async saveChips(row: ChipRow): Promise<void> {
      const { error } = await sb.from("content_chips").upsert({ category: row.category, day: row.day, chips: row.chips }, { onConflict: "category,day" });
      if (error) fail("Could not save the chips", error);
    },
  };
}
