// Turns the JSON Meta posts to the webhook into simple events. Nothing here touches the database.
import type { ChannelAttachment } from "./types.ts";

export interface MessengerEvent {
  /** The Facebook Page the event belongs to. */
  pageId: string;
  /** "customer": a person wrote to the Page. "echo": the Page (owner or another app) wrote to a person. */
  direction: "customer" | "echo";
  /** The customer's Page-scoped id. */
  psid: string;
  /** Message id. Postbacks without one get a made-up stable key. */
  externalId: string;
  kind: "text" | "attachment" | "postback";
  text: string | null;
  /** image, audio, video, file, location, fallback, sticker ... */
  attachmentTypes: string[];
  /** The same attachments with their download links (same order as attachmentTypes). */
  attachments?: ChannelAttachment[];
  /** For echoes: the app that sent the message. */
  appId: string | null;
  /** Milliseconds since epoch, from Meta. */
  timestamp: number | null;
}

export interface ParseResult {
  events: MessengerEvent[];
  /** Entries that were not understood (for logs). */
  ignored: number;
}

// Facebook's "like" thumb is sent as a sticker. These ids are the three sizes.
const LIKE_STICKER_IDS = new Set(["369239263222822", "369239383222810", "369239343222814"]);

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

// Download links are short; anything longer is not a Meta CDN link and is dropped.
const MAX_URL_CHARS = 2000;

function readAttachments(message: Json): ChannelAttachment[] {
  const list = Array.isArray(message.attachments) ? message.attachments : [];
  const out: ChannelAttachment[] = [];
  for (const raw of list) {
    const a = asObject(raw);
    if (!a) continue;
    const payload = asObject(a.payload);
    if (payload && asString(payload.sticker_id)) {
      out.push({ type: LIKE_STICKER_IDS.has(String(payload.sticker_id)) ? "like" : "sticker", url: null });
    } else {
      const url = payload ? asString(payload.url) : null;
      out.push({ type: asString(a.type) ?? "unknown", url: url !== null && url.length <= MAX_URL_CHARS ? url : null });
    }
  }
  return out;
}

export function parseMessengerPayload(body: unknown): ParseResult {
  const result: ParseResult = { events: [], ignored: 0 };
  const root = asObject(body);
  if (!root || root.object !== "page" || !Array.isArray(root.entry)) {
    result.ignored++;
    return result;
  }

  for (const rawEntry of root.entry) {
    const entry = asObject(rawEntry);
    const pageId = asString(entry?.id);
    if (!entry || !pageId || !Array.isArray(entry.messaging)) {
      result.ignored++;
      continue;
    }
    for (const rawItem of entry.messaging) {
      const item = asObject(rawItem);
      const sender = asString(asObject(item?.sender)?.id);
      const recipient = asString(asObject(item?.recipient)?.id);
      if (!item || !sender || !recipient) {
        result.ignored++;
        continue;
      }
      const timestamp = typeof item.timestamp === "number" ? item.timestamp : null;

      const message = asObject(item.message);
      if (message) {
        const mid = asString(message.mid);
        if (!mid) {
          result.ignored++;
          continue;
        }
        const echo = message.is_echo === true || sender === pageId;
        const text = typeof message.text === "string" && message.text.trim() !== "" ? message.text : null;
        const attachments = readAttachments(message);
        result.events.push({
          pageId,
          direction: echo ? "echo" : "customer",
          psid: echo ? recipient : sender,
          externalId: mid,
          kind: text !== null ? "text" : "attachment",
          text,
          attachmentTypes: attachments.map((a) => a.type),
          attachments,
          appId: asString(message.app_id),
          timestamp,
        });
        continue;
      }

      const postback = asObject(item.postback);
      if (postback && sender !== pageId) {
        const label = asString(postback.title) ?? asString(postback.payload);
        if (!label) {
          result.ignored++;
          continue;
        }
        result.events.push({
          pageId,
          direction: "customer",
          psid: sender,
          externalId: asString(postback.mid) ?? `pb:${sender}:${timestamp ?? label}`,
          kind: "postback",
          text: label.slice(0, 500),
          attachmentTypes: [],
          appId: null,
          timestamp,
        });
        continue;
      }

      // reads, deliveries, referrals and other events are not used in this phase
      result.ignored++;
    }
  }
  return result;
}
