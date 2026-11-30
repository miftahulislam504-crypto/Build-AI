// Downloading the files a customer sent. Only Meta's own download hosts are allowed, the size is
// capped while reading, and the file type is taken from the bytes (the content type header of a CDN
// is often "application/octet-stream"). Pure except for the injected fetch.

/** The part of a fetch response this code needs. The real Response fits; tests pass a fake. */
export interface MediaResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
  body?: {
    getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> };
  } | null;
}

export type MediaFetch = (
  url: string,
  init?: { method?: string; signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<MediaResponse>;

// Where Messenger and WhatsApp attachment links live. A link on any other host is never opened, so a
// forged webhook (or a strange payload) cannot make the server call an internal address. WhatsApp links
// need the access token as a header, and that header is only ever sent to these hosts.
const ALLOWED_HOST_SUFFIXES = ["fbcdn.net", "fbsbx.com", "facebook.com", "whatsapp.net"];

export function isMetaMediaUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.port !== "" && parsed.port !== "443") return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export type DownloadFailure = "bad_url" | "too_large" | "http_error" | "network" | "empty";

export type DownloadResult =
  | { ok: true; bytes: Uint8Array; mime: string | null }
  | { ok: false; reason: DownloadFailure };

function headerMime(response: MediaResponse): string | null {
  const raw = response.headers.get("content-type");
  if (!raw) return null;
  const value = raw.split(";")[0].trim().toLowerCase();
  return value === "" || value === "application/octet-stream" ? null : value;
}

async function readLimited(response: MediaResponse, maxBytes: number): Promise<Uint8Array | "too_large"> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return "too_large";

  const reader = response.body?.getReader();
  if (reader) {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return "too_large";
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  const buffer = await response.arrayBuffer();
  return buffer.byteLength > maxBytes ? "too_large" : new Uint8Array(buffer);
}

export async function downloadMedia(
  fetchFn: MediaFetch,
  url: string,
  maxBytes: number,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<DownloadResult> {
  if (!isMetaMediaUrl(url)) return { ok: false, reason: "bad_url" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, { method: "GET", signal: controller.signal, ...(headers ? { headers } : {}) });
    if (!response.ok) return { ok: false, reason: "http_error" };
    const bytes = await readLimited(response, maxBytes);
    if (bytes === "too_large") return { ok: false, reason: "too_large" };
    if (bytes.byteLength === 0) return { ok: false, reason: "empty" };
    return { ok: true, bytes, mime: sniffMime(bytes) ?? headerMime(response) };
  } catch {
    return { ok: false, reason: "network" };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// File type from the first bytes
// ---------------------------------------------------------------------------

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/** The content type of a file, judged from its first bytes. Null when it is not recognised. */
export function sniffMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === "PNG") return "image/png";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF") {
    const kind = ascii(bytes, 8, 4);
    if (kind === "WEBP") return "image/webp";
    if (kind === "WAVE") return "audio/wav";
    return null;
  }
  if (ascii(bytes, 0, 4) === "OggS") return "audio/ogg";
  if (ascii(bytes, 0, 4) === "fLaC") return "audio/flac";
  if (ascii(bytes, 0, 4) === "FORM" && ascii(bytes, 8, 4) === "AIFF") return "audio/aiff";
  if (ascii(bytes, 0, 5) === "#!AMR") return "audio/amr";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "audio/webm";
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return brand === "mif1" || brand === "msf1" ? "image/heif" : "image/heic";
    if (brand === "M4A " || brand === "M4B ") return "audio/mp4";
    if (brand === "qt  ") return "video/quicktime";
    return "video/mp4";
  }
  if (ascii(bytes, 0, 3) === "ID3") return "audio/mp3";
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    // ADTS (AAC) has layer bits 00; MP3 frames have layer 1, 2 or 3.
    return (bytes[1] & 0x06) === 0 ? "audio/aac" : "audio/mp3";
  }
  return null;
}

/** Picture types Gemini accepts. */
export const SUPPORTED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/** Audio types Gemini accepts, plus the MP4 family that Messenger voice clips use. */
export const SUPPORTED_AUDIO_MIMES = new Set([
  "audio/wav",
  "audio/mp3",
  "audio/aac",
  "audio/ogg",
  "audio/flac",
  "audio/aiff",
  "audio/mp4",
  "video/mp4",
]);

/** MP4-family content types: which one Gemini gets is a setting (see MediaConfig.mp4AudioMime). */
export function isMp4Family(mime: string): boolean {
  return mime === "audio/mp4" || mime === "video/mp4";
}

/** base64 for Gemini's inline data. Done in slices so a large file cannot overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const slice = 0x8000;
  for (let i = 0; i < bytes.length; i += slice) {
    binary += String.fromCharCode(...bytes.subarray(i, i + slice));
  }
  return btoa(binary);
}

/** A Gemini content part holding a file. */
export function inlinePart(mime: string, bytes: Uint8Array): { inlineData: { mimeType: string; data: string } } {
  return { inlineData: { mimeType: mime, data: toBase64(bytes) } };
}
