// Reads the shop's item photos from the private item-images bucket (service role). Item photo paths
// are <shop_id>/<item_id>/<file>; a path that does not start with the shop's id is never opened, so a
// damaged row cannot lead to another shop's photos. Only the public columns of items are read.
import type { SupabaseLike } from "../ai/db.ts";

export const ITEM_IMAGE_BUCKET = "item-images";

export interface MediaDb {
  /** Photo paths (newest upload last, as saved) of the given items. Items of other shops are ignored. */
  getItemImagePaths(shopId: string, itemIds: string[]): Promise<Map<string, string[]>>;
  /**
   * One shop photo as bytes, made smaller when the storage plan can resize. Null when it cannot be
   * read or is larger than maxBytes.
   */
  downloadItemImage(shopId: string, path: string, options: { width: number; maxBytes: number }): Promise<Uint8Array | null>;
}

export function isShopPath(shopId: string, path: string): boolean {
  return path.startsWith(`${shopId}/`) && !path.includes("..") && path.length <= 400;
}

export function createSupabaseMediaDb(sb: SupabaseLike): MediaDb {
  return {
    async getItemImagePaths(shopId, itemIds) {
      const out = new Map<string, string[]>();
      if (itemIds.length === 0) return out;
      const { data, error } = await sb.from("items").select("id, images").eq("shop_id", shopId).in("id", itemIds);
      if (error) throw new Error(`Could not read item photos: ${error.message ?? "unknown error"}`);
      // deno-lint-ignore no-explicit-any
      for (const row of (data ?? []) as any[]) {
        const paths = Array.isArray(row.images) ? row.images.filter((p: unknown): p is string => typeof p === "string" && isShopPath(shopId, p)) : [];
        out.set(String(row.id), paths);
      }
      return out;
    },

    async downloadItemImage(shopId, path, { width, maxBytes }) {
      if (!isShopPath(shopId, path)) return null;
      try {
        const bucket = sb.storage.from(ITEM_IMAGE_BUCKET);
        // Resizing is a Supabase paid-plan feature. Without it the call fails and the original is used.
        let result = await bucket.download(path, { transform: { width, resize: "contain", quality: 70 } });
        if (result.error || !result.data) result = await bucket.download(path);
        if (result.error || !result.data) return null;
        const buffer: ArrayBuffer = await result.data.arrayBuffer();
        return buffer.byteLength > 0 && buffer.byteLength <= maxBytes ? new Uint8Array(buffer) : null;
      } catch {
        return null;
      }
    },
  };
}
