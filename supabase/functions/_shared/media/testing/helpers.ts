// Helpers for the media tests: tiny fake files, a fake download service, fake item photos and a
// ready-made set of dependencies with a scripted model.
import { DEFAULT_AI_CONFIG } from "../../ai/config.ts";
import { makeDb, TEST_SHOP } from "../../ai/testing/fixtures.ts";
import type { MemoryDb } from "../../ai/testing/memory_db.ts";
import { ScriptedLlm, type ScriptStep } from "../../ai/testing/scripted_llm.ts";
import type { ItemRecord } from "../../ai/types.ts";
import { DEFAULT_MEDIA_CONFIG, type MediaConfig } from "../config.ts";
import type { MediaDb } from "../db.ts";
import type { MediaFetch, MediaResponse } from "../fetch.ts";
import type { MediaDeps } from "../types.ts";

export const SHOP_ID = TEST_SHOP.id;

/** A link on a Meta download host. */
export const metaUrl = (name: string) => `https://scontent.xx.fbcdn.net/v/${name}`;

function pad(head: number[], total: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(total, head.length));
  bytes.set(head);
  return bytes;
}

// Small but well-formed files: the header says how big a picture is and how long a sound is, as in real files (S4).
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** A JPEG with a JFIF header and a baseline frame header of [side] x [side] pixels. */
export const jpegBytes = (total = 64, side = 200) =>
  pad(
    [
      0xff, 0xd8,
      0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
      0xff, 0xc0, 0, 0x11, 8, (side >> 8) & 0xff, side & 0xff, (side >> 8) & 0xff, side & 0xff,
      3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    ],
    total,
  );
/** A PNG with an IHDR of [side] x [side] pixels. */
export const pngBytes = (total = 64, side = 200) => pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...text("IHDR"), ...be32(side), ...be32(side), 8, 2, 0, 0, 0], total);
export const gifBytes = (total = 64) => pad([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0], total);
/** An Ogg Opus file: a header page and a last page that says the sound is [seconds] long. */
export const oggBytes = (total = 64, seconds = 5) => {
  const head = [...text("OpusHead"), 1, 1, ...le16(312), ...le32(48000), ...le16(0), 0];
  const page = (type: number, granule: number, payload: number[], seq: number) => [
    ...text("OggS"), 0, type, ...le32(granule % 2 ** 32), ...le32(Math.floor(granule / 2 ** 32)), ...le32(1), ...le32(seq), ...le32(0), 1, payload.length, ...payload,
  ];
  return pad([...page(2, 0, head, 0), ...page(4, Math.round(seconds * 48000) + 312, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 1)], total);
};
/** An MP4 container with the M4A brand and a movie header of [seconds]: what a Messenger voice clip looks like. */
export const m4aBytes = (total = 64, seconds = 5) => {
  const mvhd = [...be32(108), ...text("mvhd"), 0, 0, 0, 0, ...be32(0), ...be32(0), ...be32(1000), ...be32(Math.round(seconds * 1000)), ...new Array(80).fill(0)];
  const moov = [...be32(8 + mvhd.length), ...text("moov"), ...mvhd];
  return pad([0, 0, 0, 0x20, ...text("ftyp"), ...text("M4A "), 0, 0, 0, 0, ...text("M4A "), ...text("mp42"), ...text("isom"), 0, 0, 0, 0, ...moov], total);
};
export const textBytes = () => new TextEncoder().encode("this is not a media file at all");

export interface FakeFile {
  bytes: Uint8Array;
  status?: number;
  contentType?: string;
  /** Send no content-length header and no stream, so the size is only known after reading. */
  hideLength?: boolean;
}

/** A download service that serves prepared files and records every address it was asked for. */
export class FakeMediaFetch {
  files = new Map<string, FakeFile>();
  calls: string[] = [];
  fail = false;

  add(url: string, file: FakeFile | Uint8Array): this {
    this.files.set(url, file instanceof Uint8Array ? { bytes: file } : file);
    return this;
  }

  readonly fetch: MediaFetch = async (url): Promise<MediaResponse> => {
    this.calls.push(url);
    if (this.fail) throw new Error("network down");
    const file = this.files.get(url);
    if (!file) return this.response(404, new Uint8Array(0), {});
    const headers: Record<string, string> = {};
    if (file.contentType) headers["content-type"] = file.contentType;
    if (!file.hideLength) headers["content-length"] = String(file.bytes.byteLength);
    return this.response(file.status ?? 200, file.bytes, headers);
  };

  private response(status: number, bytes: Uint8Array, headers: Record<string, string>): MediaResponse {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
  }
}

/** Item photos in memory. A path maps to bytes, an item to its paths. */
export class MemoryMediaDb implements MediaDb {
  paths = new Map<string, string[]>();
  photos = new Map<string, Uint8Array>();
  downloads: string[] = [];

  addPhoto(itemId: string, path: string, bytes: Uint8Array): this {
    this.paths.set(itemId, [...(this.paths.get(itemId) ?? []), path]);
    this.photos.set(path, bytes);
    return this;
  }

  async getItemImagePaths(_shopId: string, itemIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const id of itemIds) if (this.paths.has(id)) out.set(id, this.paths.get(id)!);
    return out;
  }

  async downloadItemImage(_shopId: string, path: string, options: { width: number; maxBytes: number }): Promise<Uint8Array | null> {
    this.downloads.push(path);
    const bytes = this.photos.get(path);
    return bytes && bytes.byteLength <= options.maxBytes ? bytes : null;
  }
}

export const RED_PANJABI_ID = "20000000-0000-4000-8000-000000000001";
export const BLUE_PANJABI_ID = "20000000-0000-4000-8000-000000000002";
export const WATCH_ID = "20000000-0000-4000-8000-000000000003";

function item(id: string, name: string, price: number, stock: number | null): ItemRecord {
  return { id, name, type: "product", category: "Fashion", description: null, price, stock, variants: [], attributes: {}, hasImages: true };
}

export const MEDIA_ITEMS: ItemRecord[] = [
  item(RED_PANJABI_ID, "Red Panjabi", 1450, 5),
  item(BLUE_PANJABI_ID, "Blue Panjabi", 1450, 3),
  item(WATCH_ID, "Wrist Watch", 2200, 7),
];

export interface MediaHarnessOptions {
  steps?: ScriptStep[];
  config?: Partial<MediaConfig>;
  /** Item photos to register: item id to bytes (one photo each). */
  photos?: Record<string, Uint8Array>;
  items?: ItemRecord[];
}

/** Dependencies for the picture and voice code with a scripted model and fake services. */
export function makeMediaHarness(options: MediaHarnessOptions = {}) {
  const db: MemoryDb = makeDb();
  db.items = (options.items ?? MEDIA_ITEMS).map((i) => ({ ...i }));
  const llm = new ScriptedLlm(options.steps ?? []);
  const files = new FakeMediaFetch();
  const mediaDb = new MemoryMediaDb();
  for (const [id, bytes] of Object.entries(options.photos ?? {})) mediaDb.addPhoto(id, `${SHOP_ID}/${id}/photo.jpg`, bytes);
  const logs: string[] = [];
  const deps: MediaDeps = {
    llm,
    ai: db,
    mediaDb,
    embed: async () => null,
    fetchFn: files.fetch,
    config: { ...DEFAULT_MEDIA_CONFIG, ...(options.config ?? {}) },
    searchMinScore: DEFAULT_AI_CONFIG.searchMinScore,
    log: (line) => logs.push(line),
  };
  return { db, llm, files, mediaDb, deps, logs };
}

/** What a model says in the picture steps, as a ready answer. */
export const describeJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ kind: "product", summary: "A red panjabi", search_queries: ["panjabi", "পাঞ্জাবি"], visible_text: "", ...over });
export const compareJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ best: 1, confidence: "high", others: [], reason: "Same design and colour", ...over });
export const transcribeJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ transcript: "ei panjabi ta ache?", language: "mixed", confidence: "high", contains_numbers: false, ...over });
