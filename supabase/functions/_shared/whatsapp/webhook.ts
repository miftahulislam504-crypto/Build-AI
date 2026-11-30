// Turns the JSON Meta posts to the WhatsApp webhook into simple events. Nothing here touches the database.
// Fields handled: messages (customer messages and delivery statuses), smb_message_echoes (the owner
// writing in the WhatsApp Business app) and phone_number_name_update (display name review).
import type { ChannelAttachment } from "../channels/types.ts";
import type { AdRef, WaEvent } from "./types.ts";

export interface WaParseResult {
  events: WaEvent[];
  /** Entries or fields that were not understood (for logs). */
  ignored: number;
}

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function asString(value: unknown, max = 500): string | null {
  if (typeof value === "string" && value !== "") return value.slice(0, max);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/** WhatsApp timestamps are seconds since epoch, as text or number. */
function toMillis(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
}

function readReferral(message: Json): AdRef | null {
  const r = asObject(message.referral);
  if (!r) return null;
  return {
    sourceType: asString(r.source_type, 40),
    sourceId: asString(r.source_id, 80),
    sourceUrl: asString(r.source_url, 500),
    headline: asString(r.headline, 200),
    clickId: asString(r.ctwa_clid, 300),
  };
}

const MEDIA_TYPES: Record<string, string> = { image: "image", audio: "audio", video: "video", document: "file" };

/** Reads the text and the files of one customer message. Likes (reactions) and stickers carry no request. */
function readContent(message: Json): { text: string | null; attachments: ChannelAttachment[] } {
  const type = asString(message.type, 30) ?? "unknown";
  const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);

  if (type === "text") return { text: text(asObject(message.text)?.body), attachments: [] };

  if (MEDIA_TYPES[type]) {
    const media = asObject(message[type]);
    const mediaId = asString(media?.id, 200);
    return {
      text: text(media?.caption),
      attachments: [{ type: MEDIA_TYPES[type], url: null, mediaId, mime: asString(media?.mime_type, 100) }],
    };
  }

  if (type === "interactive") {
    const i = asObject(message.interactive);
    const reply = asObject(i?.button_reply) ?? asObject(i?.list_reply);
    return { text: text(reply?.title), attachments: [] };
  }
  if (type === "button") return { text: text(asObject(message.button)?.text), attachments: [] };
  if (type === "reaction") return { text: null, attachments: [{ type: "like", url: null }] };
  if (type === "sticker") return { text: null, attachments: [{ type: "sticker", url: null }] };
  if (type === "location") return { text: null, attachments: [{ type: "location", url: null }] };
  // contacts, orders, unsupported types: the AI asks the customer to write instead.
  return { text: null, attachments: [{ type, url: null }] };
}

export function parseWhatsAppPayload(body: unknown): WaParseResult {
  const result: WaParseResult = { events: [], ignored: 0 };
  const root = asObject(body);
  if (!root || root.object !== "whatsapp_business_account" || !Array.isArray(root.entry)) {
    result.ignored++;
    return result;
  }

  for (const rawEntry of root.entry) {
    const entry = asObject(rawEntry);
    const wabaId = asString(entry?.id, 64);
    if (!entry || !Array.isArray(entry.changes)) {
      result.ignored++;
      continue;
    }
    for (const rawChange of entry.changes) {
      const change = asObject(rawChange);
      const field = asString(change?.field, 60);
      const value = asObject(change?.value);
      if (!change || !field || !value) {
        result.ignored++;
        continue;
      }
      const phoneNumberId = asString(asObject(value.metadata)?.phone_number_id, 64);

      if (field === "messages") {
        if (!phoneNumberId) {
          result.ignored++;
          continue;
        }
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const names = new Map<string, string>();
        for (const c of contacts) {
          const o = asObject(c);
          const id = asString(o?.wa_id, 40);
          const name = asString(asObject(o?.profile)?.name, 120);
          if (id && name) names.set(id, name);
        }
        for (const raw of Array.isArray(value.messages) ? value.messages : []) {
          const message = asObject(raw);
          const id = asString(message?.id, 300);
          const from = asString(message?.from, 40);
          if (!message || !id || !from) {
            result.ignored++;
            continue;
          }
          const content = readContent(message);
          result.events.push({
            kind: "customer",
            phoneNumberId,
            wabaId,
            waId: from,
            externalId: id,
            text: content.text === null ? null : content.text.slice(0, 4000),
            attachments: content.attachments,
            referral: readReferral(message),
            timestamp: toMillis(message.timestamp),
            profileName: names.get(from) ?? null,
          });
        }
        for (const raw of Array.isArray(value.statuses) ? value.statuses : []) {
          const s = asObject(raw);
          const messageId = asString(s?.id, 300);
          const status = asString(s?.status, 20);
          if (!s || !messageId || !status) {
            result.ignored++;
            continue;
          }
          const p = asObject(s.pricing);
          const errors = Array.isArray(s.errors) ? s.errors : [];
          const code = asObject(errors[0])?.code;
          result.events.push({
            kind: "status",
            phoneNumberId,
            messageId,
            status,
            pricing: p
              ? { billable: typeof p.billable === "boolean" ? p.billable : null, category: asString(p.category, 40), type: asString(p.type, 40) }
              : null,
            errorCode: typeof code === "number" ? code : null,
          });
        }
        continue;
      }

      if (field === "smb_message_echoes") {
        if (!phoneNumberId) {
          result.ignored++;
          continue;
        }
        for (const raw of Array.isArray(value.message_echoes) ? value.message_echoes : []) {
          const echo = asObject(raw);
          const id = asString(echo?.id, 300);
          const to = asString(echo?.to, 40);
          if (!echo || !id || !to) {
            result.ignored++;
            continue;
          }
          const body = asObject(echo.text)?.body;
          result.events.push({
            kind: "echo",
            phoneNumberId,
            waId: to,
            externalId: id,
            text: typeof body === "string" && body.trim() !== "" ? body.slice(0, 4000) : null,
            timestamp: toMillis(echo.timestamp),
          });
        }
        continue;
      }

      if (field === "phone_number_name_update" && wabaId) {
        result.events.push({ kind: "name_update", wabaId, phoneNumberId });
        continue;
      }

      // history, smb_app_state_sync, account_update, quality updates and others are not used in this phase.
      result.ignored++;
    }
  }
  return result;
}
