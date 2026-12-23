// Looks at the header of a customer's picture or voice file before any model is paid for (S4, plan G3 and B4).
//
// What the file type check in fetch.ts cannot say:
//   - how long a voice message is (a small file can still be many minutes of low quality audio),
//   - whether a file is cut off or broken even though its first bytes look right,
//   - whether a picture is so small that nobody could tell what it shows.
//
// Nothing here decodes pictures or sound. It reads a few numbers from the container headers: JPEG, PNG and WebP
// sizes; MP4/M4A, Ogg (Opus and Vorbis), WAV and FLAC lengths. Messenger sends voice as MP4 and WhatsApp as Ogg
// Opus, which are the two that matter. For any other audio type the length is not known, and a small byte limit
// applies instead (a file of an unknown length is not trusted with the whole size allowance).
import type { MediaConfig } from "./config.ts";

export type ImageVerdict =
  | { ok: true; width: number | null; height: number | null }
  /** Too few pixels to tell what it shows (a thumbnail, an icon, a tracking pixel). */
  | { ok: false; reason: "too_small"; width: number; height: number }
  /** The header says it is a picture but cannot be read: cut off or damaged. */
  | { ok: false; reason: "malformed" };

export type AudioVerdict =
  | { ok: true; seconds: number | null }
  | { ok: false; reason: "too_long"; seconds: number | null }
  /** Shorter than half a second: nothing that could be speech. */
  | { ok: false; reason: "too_short"; seconds: number }
  | { ok: false; reason: "malformed" };

const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32be = (b: Uint8Array, at: number) => ((b[at] * 2 ** 24) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]);
const u32le = (b: Uint8Array, at: number) => (b[at] + (b[at + 1] << 8) + (b[at + 2] << 16) + b[at + 3] * 2 ** 24);
const u64le = (b: Uint8Array, at: number) => u32le(b, at) + u32le(b, at + 4) * 2 ** 32;
const u64be = (b: Uint8Array, at: number) => u32be(b, at) * 2 ** 32 + u32be(b, at + 4);
const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** Width and height from the header. Null when the format is not one of the three read here, or is damaged. */
export function imageSize(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (bytes.length < 24 || ascii(bytes, 12, 4) !== "IHDR") return null;
    return positive(u32be(bytes, 16), u32be(bytes, 20));
  }
  if (mime === "image/jpeg") return jpegSize(bytes);
  if (mime === "image/webp") return webpSize(bytes);
  return null;
}

function positive(width: number, height: number): { width: number; height: number } | null {
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    let marker = bytes[at + 1];
    // Fill bytes: any number of 0xFF before the marker code.
    while (marker === 0xff && at + 2 < bytes.length) {
      at += 1;
      marker = bytes[at + 1];
    }
    at += 2;
    // Markers without a length: standalone ones.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9) return null; // end of image before any frame header
    if (at + 2 > bytes.length) return null;
    const length = u16be(bytes, at);
    if (length < 2) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (at + 7 > bytes.length) return null;
      return positive(u16be(bytes, at + 5), u16be(bytes, at + 3));
    }
    at += length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X") {
    return positive(1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)));
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const bits = u32le(bytes, 21);
    return positive((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return positive(u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff);
  }
  return null;
}

/**
 * A picture the model may look at. JPEG, PNG and WebP must have a readable size and not be tiny; other picture
 * types (HEIC, GIF) are only trusted for what fetch.ts already checked.
 */
export function checkImage(bytes: Uint8Array, mime: string, config: Pick<MediaConfig, "minImageSide">): ImageVerdict {
  if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") return { ok: true, width: null, height: null };
  const size = imageSize(bytes, mime);
  if (size === null) return { ok: false, reason: "malformed" };
  if (Math.min(size.width, size.height) < config.minImageSide) return { ok: false, reason: "too_small", ...size };
  return { ok: true, ...size };
}

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

type Length = { kind: "seconds"; seconds: number } | { kind: "unknown" } | { kind: "malformed" };

/** The length of an MP4/M4A file from its movie header. */
function mp4Length(bytes: Uint8Array): Length {
  /** Finds the first box of [type] between [from, to). */
  const find = (type: string, from: number, to: number): { start: number; end: number } | null => {
    let at = from;
    while (at + 8 <= to) {
      let size = u32be(bytes, at);
      const name = ascii(bytes, at + 4, 4);
      let header = 8;
      if (size === 1) {
        if (at + 16 > to) return null;
        size = u64be(bytes, at + 8);
        header = 16;
      } else if (size === 0) {
        size = to - at; // runs to the end of the file
      }
      if (size < header || at + size > to) return name === type && at + header <= to ? { start: at + header, end: to } : null;
      if (name === type) return { start: at + header, end: at + size };
      at += size;
    }
    return null;
  };
  const moov = find("moov", 0, bytes.length);
  if (!moov) return { kind: "malformed" };
  const mvhd = find("mvhd", moov.start, moov.end);
  if (!mvhd || mvhd.end - mvhd.start < 20) return { kind: "malformed" };
  const version = bytes[mvhd.start];
  let timescale: number;
  let duration: number;
  if (version === 1) {
    if (mvhd.end - mvhd.start < 32) return { kind: "malformed" };
    timescale = u32be(bytes, mvhd.start + 20);
    duration = u64be(bytes, mvhd.start + 24);
  } else {
    timescale = u32be(bytes, mvhd.start + 12);
    duration = u32be(bytes, mvhd.start + 16);
  }
  if (timescale === 0) return { kind: "malformed" };
  // A fragmented file keeps its length elsewhere: a zero here only means "not said".
  return duration === 0 ? { kind: "unknown" } : { kind: "seconds", seconds: duration / timescale };
}

/** The length of an Ogg file (Opus or Vorbis) from the last page's position. */
function oggLength(bytes: Uint8Array): Length {
  let at = 0;
  let rate: number | null = null;
  let preSkip = 0;
  let lastGranule: number | null = null;
  let pages = 0;
  while (at + 27 <= bytes.length && ascii(bytes, at, 4) === "OggS") {
    const segments = bytes[at + 26];
    if (at + 27 + segments > bytes.length) break;
    let payload = 0;
    for (let i = 0; i < segments; i++) payload += bytes[at + 27 + i];
    const dataAt = at + 27 + segments;
    if (dataAt + payload > bytes.length) break; // a cut-off last page: the pages before it still count
    if (pages === 0) {
      if (ascii(bytes, dataAt, 8) === "OpusHead" && payload >= 19) {
        rate = 48_000; // Opus positions are always counted at 48 kHz
        preSkip = u16le(bytes, dataAt + 10);
      } else if (bytes[dataAt] === 1 && ascii(bytes, dataAt + 1, 6) === "vorbis" && payload >= 16) {
        rate = u32le(bytes, dataAt + 12);
      } else {
        return { kind: "unknown" }; // an Ogg stream that is neither (FLAC in Ogg, Speex)
      }
    }
    const granule = u64le(bytes, at + 6);
    // All ones means "no position on this page".
    if (granule < 2 ** 52) lastGranule = granule;
    pages += 1;
    at = dataAt + payload;
  }
  if (pages === 0 || rate === null || rate <= 0) return { kind: "malformed" };
  if (lastGranule === null || lastGranule <= preSkip) return { kind: "unknown" };
  return { kind: "seconds", seconds: (lastGranule - preSkip) / rate };
}

function wavLength(bytes: Uint8Array): Length {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WAVE") return { kind: "malformed" };
  let at = 12;
  let byteRate = 0;
  while (at + 8 <= bytes.length) {
    const name = ascii(bytes, at, 4);
    const size = u32le(bytes, at + 4);
    if (name === "fmt " && at + 20 <= bytes.length) byteRate = u32le(bytes, at + 16);
    if (name === "data") {
      if (byteRate <= 0) return { kind: "malformed" };
      // A streamed file may say 0 or 0xFFFFFFFF: then what is there is what counts.
      const available = bytes.length - (at + 8);
      const dataSize = size === 0 || size > available ? available : size;
      return { kind: "seconds", seconds: dataSize / byteRate };
    }
    at += 8 + size + (size % 2);
  }
  return { kind: "malformed" };
}

function flacLength(bytes: Uint8Array): Length {
  // "fLaC", then the first metadata block, which must be STREAMINFO (type 0, 34 bytes).
  if (bytes.length < 4 + 4 + 34 || ascii(bytes, 0, 4) !== "fLaC" || (bytes[4] & 0x7f) !== 0) return { kind: "malformed" };
  const d = 8;
  const rate = (bytes[d + 10] << 12) | (bytes[d + 11] << 4) | (bytes[d + 12] >> 4);
  const total = (bytes[d + 13] & 0x0f) * 2 ** 32 + u32be(bytes, d + 14);
  if (rate <= 0) return { kind: "malformed" };
  return total === 0 ? { kind: "unknown" } : { kind: "seconds", seconds: total / rate };
}

/** The container of a voice file, by its type. Anything else has no readable length. */
export function audioLength(bytes: Uint8Array, mime: string): Length {
  const type = mime.toLowerCase();
  const isMp4Family = type === "audio/mp4" || type === "audio/m4a" || type === "audio/x-m4a" || type === "video/mp4";
  // A file called AAC that is really an MP4 container; a bare AAC stream has no readable length.
  if (isMp4Family || (type === "audio/aac" && bytes.length >= 8 && ascii(bytes, 4, 4) === "ftyp")) return mp4Length(bytes);
  if (type === "audio/ogg" || type === "audio/opus") return oggLength(bytes);
  if (type === "audio/wav" || type === "audio/x-wav" || type === "audio/wave") return wavLength(bytes);
  if (type === "audio/flac" || type === "audio/x-flac") return flacLength(bytes);
  return { kind: "unknown" };
}

/** Shorter than this cannot hold a spoken message. */
const MIN_SECONDS = 0.5;

/**
 * A voice file the model may listen to: not broken, not silent-short, not longer than the limit. A length that
 * cannot be read is allowed only up to a small size, because size alone says little about length for low
 * quality formats.
 */
export function checkAudio(
  bytes: Uint8Array,
  mime: string,
  config: Pick<MediaConfig, "maxAudioSeconds" | "maxUnknownLengthAudioBytes">,
): AudioVerdict {
  const length = audioLength(bytes, mime);
  if (length.kind === "malformed") return { ok: false, reason: "malformed" };
  if (length.kind === "seconds") {
    if (length.seconds > config.maxAudioSeconds) return { ok: false, reason: "too_long", seconds: Math.round(length.seconds) };
    if (length.seconds < MIN_SECONDS) return { ok: false, reason: "too_short", seconds: length.seconds };
    return { ok: true, seconds: length.seconds };
  }
  if (bytes.length > config.maxUnknownLengthAudioBytes) return { ok: false, reason: "too_long", seconds: null };
  return { ok: true, seconds: null };
}
