// An in-memory ContentDb that behaves like the SQL functions in 20261126000000_content.sql. Used by the tests.
import type { SeasonRow } from "../seasons.ts";
import type { ChipRow, ContentDb, CreditStatus, FinishData, ProductFacts, ReserveResult, ShopStyle } from "../types.ts";

export interface HistoryRow {
  id: string;
  shopId: string;
  kind: string;
  language: string;
  source: string;
  itemId: string | null;
  title: string;
  status: "pending" | "done";
  data: FinishData | null;
}

export class MemoryContentDb implements ContentDb {
  shops = new Map<string, ShopStyle>();
  items = new Map<string, { shopId: string; facts: ProductFacts }>();
  seasons: SeasonRow[] = [];
  /** plan id -> credits per month */
  plans: Record<string, number> = { starter: 20, growth: 60, pro: 150, scale: 400 };
  usage = new Map<string, number>();
  history: HistoryRow[] = [];
  chipRows: ChipRow[] = [];
  /** 25 Nov 2026, 12:00 in Dhaka */
  clock = Date.UTC(2026, 10, 25, 6, 0, 0);
  failFinish = false;
  failSeasons = false;
  private next = 0;

  private month(): string {
    const local = new Date(this.clock + 6 * 3_600_000);
    return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  private limit(shopId: string): number | null {
    const shop = this.shops.get(shopId);
    if (!shop) return null;
    return this.plans[shop.planId] ?? 0;
  }

  async getShopStyle(shopId: string): Promise<ShopStyle | null> {
    return this.shops.get(shopId) ?? null;
  }

  async getItemFacts(shopId: string, itemId: string): Promise<ProductFacts | null> {
    const item = this.items.get(itemId);
    return item && item.shopId === shopId ? item.facts : null;
  }

  async getSeasons(): Promise<SeasonRow[]> {
    if (this.failSeasons) throw new Error("seasons down");
    return this.seasons;
  }

  async reserve(shopId: string, meta: { kind: string; language: string; source: string; title: string; itemId: string | null }): Promise<ReserveResult> {
    const limit = this.limit(shopId);
    if (limit === null) return { ok: false, reason: "no_shop", used: 0, limit: 0 };
    const key = `${shopId}|${this.month()}`;
    const used = this.usage.get(key) ?? 0;
    if (used >= limit) return { ok: false, reason: "limit", used, limit };
    this.usage.set(key, used + 1);
    this.next += 1;
    const id = `00000000-0000-4000-8000-${String(this.next).padStart(12, "0")}`;
    this.history.push({ id, shopId, kind: meta.kind, language: meta.language, source: meta.source, itemId: meta.itemId, title: meta.title, status: "pending", data: null });
    return { ok: true, id, used: used + 1, limit };
  }

  async finish(id: string, data: FinishData): Promise<void> {
    if (this.failFinish) throw new Error("db down");
    const row = this.history.find((h) => h.id === id && h.status === "pending");
    if (row) {
      row.status = "done";
      row.title = data.title;
      row.data = data;
    }
  }

  async release(id: string): Promise<void> {
    const at = this.history.findIndex((h) => h.id === id && h.status === "pending");
    if (at < 0) return;
    const [row] = this.history.splice(at, 1);
    if (!row) return;
    const key = `${row.shopId}|${this.month()}`;
    this.usage.set(key, Math.max((this.usage.get(key) ?? 0) - 1, 0));
  }

  async creditStatus(shopId: string): Promise<CreditStatus> {
    const limit = this.limit(shopId) ?? 0;
    const used = this.usage.get(`${shopId}|${this.month()}`) ?? 0;
    return { used, limit, left: Math.max(limit - used, 0) };
  }

  async getChips(): Promise<ChipRow[]> {
    return this.chipRows;
  }

  async saveChips(row: ChipRow): Promise<void> {
    const at = this.chipRows.findIndex((r) => r.category === row.category && r.day === row.day);
    if (at >= 0) this.chipRows[at] = row;
    else this.chipRows.push(row);
  }

  /** A history row the owner deletes: the credit is NOT given back. */
  deleteHistory(id: string): void {
    this.history = this.history.filter((h) => h.id !== id);
  }
}
