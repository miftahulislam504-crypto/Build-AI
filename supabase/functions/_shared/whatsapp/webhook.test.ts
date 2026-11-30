import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWhatsAppPayload } from "./webhook.ts";
import { PHONE_ID, WABA_ID } from "./testing/helpers.ts";

function payload(field: string, value: Record<string, unknown>, wabaId = WABA_ID) {
  return { object: "whatsapp_business_account", entry: [{ id: wabaId, changes: [{ field, value }] }] };
}

const META = { display_phone_number: "8801700000000", phone_number_id: PHONE_ID };
const CONTACTS = [{ profile: { name: "Rahim" }, wa_id: "8801712345678" }];

test("a text message becomes one customer event with the profile name and the time in milliseconds", () => {
  const r = parseWhatsAppPayload(
    payload("messages", {
      metadata: META,
      contacts: CONTACTS,
      messages: [{ from: "8801712345678", id: "wamid.A", timestamp: "1763445600", type: "text", text: { body: "panjabi ache?" } }],
    }),
  );
  assert.equal(r.events.length, 1);
  assert.deepEqual(r.events[0], {
    kind: "customer",
    phoneNumberId: PHONE_ID,
    wabaId: WABA_ID,
    waId: "8801712345678",
    externalId: "wamid.A",
    text: "panjabi ache?",
    attachments: [],
    referral: null,
    timestamp: 1763445600000,
    profileName: "Rahim",
  });
});

test("an image keeps its media id and its caption becomes the text", () => {
  const r = parseWhatsAppPayload(
    payload("messages", {
      metadata: META,
      messages: [{ from: "8801712345678", id: "wamid.B", timestamp: "1", type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg", caption: "eta ache?" } }],
    }),
  );
  const e = r.events[0];
  assert.equal(e.kind, "customer");
  if (e.kind !== "customer") return;
  assert.equal(e.text, "eta ache?");
  assert.deepEqual(e.attachments, [{ type: "image", url: null, mediaId: "MEDIA1", mime: "image/jpeg" }]);
});

test("a voice note is an audio attachment with a media id", () => {
  const r = parseWhatsAppPayload(
    payload("messages", {
      metadata: META,
      messages: [{ from: "8801712345678", id: "wamid.C", timestamp: "1", type: "audio", audio: { id: "MEDIA2", mime_type: "audio/ogg; codecs=opus", voice: true } }],
    }),
  );
  const e = r.events[0];
  if (e.kind !== "customer") throw new Error("expected a customer event");
  assert.equal(e.text, null);
  assert.deepEqual(e.attachments, [{ type: "audio", url: null, mediaId: "MEDIA2", mime: "audio/ogg; codecs=opus" }]);
});

test("the ad a chat came from is read from the first message, without any customer content", () => {
  const r = parseWhatsAppPayload(
    payload("messages", {
      metadata: META,
      messages: [{
        from: "8801712345678",
        id: "wamid.D",
        timestamp: "1",
        type: "text",
        text: { body: "hi" },
        referral: { source_url: "https://fb.me/x", source_id: "1202", source_type: "ad", headline: "Eid sale", body: "long body", ctwa_clid: "AbC" },
      }],
    }),
  );
  const e = r.events[0];
  if (e.kind !== "customer") throw new Error("expected a customer event");
  assert.deepEqual(e.referral, { sourceType: "ad", sourceId: "1202", sourceUrl: "https://fb.me/x", headline: "Eid sale", clickId: "AbC" });
});

test("button replies become text; reactions, stickers, locations and unknown types become attachments", () => {
  const msg = (id: string, type: string, extra: Record<string, unknown>) => ({ from: "8801712345678", id, timestamp: "1", type, ...extra });
  const r = parseWhatsAppPayload(
    payload("messages", {
      metadata: META,
      messages: [
        msg("1", "interactive", { interactive: { type: "button_reply", button_reply: { id: "b1", title: "Order now" } } }),
        msg("2", "button", { button: { text: "Yes" } }),
        msg("3", "reaction", { reaction: { emoji: "x" } }),
        msg("4", "sticker", { sticker: { id: "s" } }),
        msg("5", "location", { location: { latitude: 1, longitude: 2 } }),
        msg("6", "contacts", { contacts: [] }),
      ],
    }),
  );
  const shapes = r.events.map((e) => (e.kind === "customer" ? [e.text, e.attachments.map((a) => a.type)] : null));
  assert.deepEqual(shapes, [
    ["Order now", []],
    ["Yes", []],
    [null, ["like"]],
    [null, ["sticker"]],
    [null, ["location"]],
    [null, ["contacts"]],
  ]);
});

test("delivery statuses carry the billing information and the first error code", () => {
  const r = parseWhatsAppPayload(
    payload("messages", {
      metadata: META,
      statuses: [
        { id: "wamid.S1", status: "sent", pricing: { billable: true, pricing_model: "PMP", category: "service" } },
        { id: "wamid.S2", status: "delivered", pricing: { billable: false, pricing_model: "PMP", category: "referral_conversion", type: "free_entry_point" } },
        { id: "wamid.S3", status: "failed", errors: [{ code: 131047, title: "Re-engagement message" }] },
      ],
    }),
  );
  assert.deepEqual(r.events, [
    { kind: "status", phoneNumberId: PHONE_ID, messageId: "wamid.S1", status: "sent", pricing: { billable: true, category: "service", type: null }, errorCode: null },
    { kind: "status", phoneNumberId: PHONE_ID, messageId: "wamid.S2", status: "delivered", pricing: { billable: false, category: "referral_conversion", type: "free_entry_point" }, errorCode: null },
    { kind: "status", phoneNumberId: PHONE_ID, messageId: "wamid.S3", status: "failed", pricing: null, errorCode: 131047 },
  ]);
});

test("a message the owner wrote in the WhatsApp Business app arrives as an echo", () => {
  const r = parseWhatsAppPayload(
    payload("smb_message_echoes", {
      metadata: META,
      message_echoes: [{ from: "8801700000000", to: "8801712345678", id: "wamid.E", timestamp: "1763445600", type: "text", text: { body: "ji bhai" } }],
    }),
  );
  assert.deepEqual(r.events, [{ kind: "echo", phoneNumberId: PHONE_ID, waId: "8801712345678", externalId: "wamid.E", text: "ji bhai", timestamp: 1763445600000 }]);
});

test("a display name update names the business account", () => {
  const r = parseWhatsAppPayload(payload("phone_number_name_update", { display_phone_number: "8801700000000", decision: "APPROVED" }));
  assert.deepEqual(r.events, [{ kind: "name_update", wabaId: WABA_ID, phoneNumberId: null }]);
});

test("other fields and strange payloads are ignored without failing", () => {
  assert.equal(parseWhatsAppPayload(payload("history", { metadata: META })).events.length, 0);
  assert.equal(parseWhatsAppPayload(payload("history", { metadata: META })).ignored, 1);
  for (const bad of [null, "text", 5, {}, { object: "page", entry: [] }, { object: "whatsapp_business_account" }]) {
    assert.equal(parseWhatsAppPayload(bad).events.length, 0);
  }
  const noId = parseWhatsAppPayload(payload("messages", { metadata: META, messages: [{ from: "1", type: "text", text: { body: "x" } }] }));
  assert.equal(noId.events.length, 0);
  assert.equal(noId.ignored, 1);
});
