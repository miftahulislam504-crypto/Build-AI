import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMessengerPayload } from "./webhook.ts";

const wrap = (messaging: unknown[], pageId = "P1") => ({ object: "page", entry: [{ id: pageId, time: 1, messaging }] });

test("a customer text message", () => {
  const r = parseMessengerPayload(
    wrap([{ sender: { id: "U1" }, recipient: { id: "P1" }, timestamp: 1000, message: { mid: "m1", text: "genji ache ki" } }]),
  );
  assert.equal(r.events.length, 1);
  assert.deepEqual(r.events[0], {
    pageId: "P1",
    direction: "customer",
    psid: "U1",
    externalId: "m1",
    kind: "text",
    text: "genji ache ki",
    attachmentTypes: [],
    attachments: [],
    appId: null,
    timestamp: 1000,
  });
});

test("an echo: the customer is the recipient, app id is kept", () => {
  const r = parseMessengerPayload(
    wrap([{ sender: { id: "P1" }, recipient: { id: "U1" }, timestamp: 5, message: { mid: "m2", text: "hello", is_echo: true, app_id: 263902037430900 } }]),
  );
  assert.equal(r.events[0].direction, "echo");
  assert.equal(r.events[0].psid, "U1");
  assert.equal(r.events[0].appId, "263902037430900");
});

test("a sender equal to the Page counts as an echo even without the flag", () => {
  const r = parseMessengerPayload(wrap([{ sender: { id: "P1" }, recipient: { id: "U1" }, message: { mid: "m3", text: "x" } }]));
  assert.equal(r.events[0].direction, "echo");
  assert.equal(r.events[0].psid, "U1");
});

test("attachments: image only, voice, likes and stickers", () => {
  const r = parseMessengerPayload(
    wrap([
      { sender: { id: "U1" }, recipient: { id: "P1" }, message: { mid: "a1", attachments: [{ type: "image", payload: { url: "https://x" } }] } },
      { sender: { id: "U1" }, recipient: { id: "P1" }, message: { mid: "a2", attachments: [{ type: "audio", payload: { url: "https://y" } }] } },
      { sender: { id: "U1" }, recipient: { id: "P1" }, message: { mid: "a3", attachments: [{ type: "image", payload: { sticker_id: 369239263222822 } }] } },
      { sender: { id: "U1" }, recipient: { id: "P1" }, message: { mid: "a4", attachments: [{ type: "image", payload: { sticker_id: 111 } }] } },
      { sender: { id: "U1" }, recipient: { id: "P1" }, message: { mid: "a5", text: "dekhen", attachments: [{ type: "image", payload: {} }] } },
    ]),
  );
  assert.deepEqual(r.events.map((e) => [e.kind, e.attachmentTypes]), [
    ["attachment", ["image"]],
    ["attachment", ["audio"]],
    ["attachment", ["like"]],
    ["attachment", ["sticker"]],
    ["text", ["image"]],
  ]);
});

test("attachments keep their download links; stickers and likes have none; a missing or oversized link is dropped", () => {
  const long = `https://scontent.xx.fbcdn.net/${"a".repeat(2100)}`;
  const r = parseMessengerPayload(
    wrap([
      {
        sender: { id: "U1" },
        recipient: { id: "P1" },
        message: {
          mid: "b1",
          text: "dekhen",
          attachments: [
            { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/v/a.jpg" } },
            { type: "audio", payload: { url: "https://cdn.fbsbx.com/v/clip.mp4" } },
            { type: "image", payload: { sticker_id: 369239263222822 } },
            { type: "image", payload: { sticker_id: 111, url: "https://scontent.xx.fbcdn.net/s.png" } },
            { type: "image", payload: {} },
            { type: "file", payload: { url: long } },
            { type: "location", payload: { coordinates: { lat: 1, long: 2 } } },
          ],
        },
      },
    ]),
  );
  assert.deepEqual(r.events[0].attachments, [
    { type: "image", url: "https://scontent.xx.fbcdn.net/v/a.jpg" },
    { type: "audio", url: "https://cdn.fbsbx.com/v/clip.mp4" },
    { type: "like", url: null },
    { type: "sticker", url: null },
    { type: "image", url: null },
    { type: "file", url: null },
    { type: "location", url: null },
  ]);
  assert.deepEqual(r.events[0].attachmentTypes, ["image", "audio", "like", "sticker", "image", "file", "location"]);
});

test("postbacks use the title, then the payload; a stable key is made when there is no mid", () => {
  const r = parseMessengerPayload(
    wrap([
      { sender: { id: "U1" }, recipient: { id: "P1" }, timestamp: 9, postback: { title: "Get Started", payload: "GS" } },
      { sender: { id: "U2" }, recipient: { id: "P1" }, timestamp: 9, postback: { payload: "ORDER_NOW", mid: "pm1" } },
    ]),
  );
  assert.equal(r.events[0].text, "Get Started");
  assert.equal(r.events[0].externalId, "pb:U1:9");
  assert.equal(r.events[1].text, "ORDER_NOW");
  assert.equal(r.events[1].externalId, "pm1");
});

test("reads, deliveries, empty text and malformed items are ignored, never thrown on", () => {
  const r = parseMessengerPayload(
    wrap([
      { sender: { id: "U1" }, recipient: { id: "P1" }, read: { watermark: 1 } },
      { sender: { id: "U1" }, recipient: { id: "P1" }, delivery: { mids: ["x"] } },
      { sender: { id: "U1" }, recipient: { id: "P1" }, message: { text: "no mid" } },
      { sender: { id: "U1" }, message: { mid: "x", text: "no recipient" } },
      "garbage",
      null,
    ]),
  );
  assert.equal(r.events.length, 0);
  assert.equal(r.ignored, 6);
  assert.equal(parseMessengerPayload(null).events.length, 0);
  assert.equal(parseMessengerPayload({ object: "instagram", entry: [] }).events.length, 0);
  assert.equal(parseMessengerPayload({ object: "page", entry: [{ id: "P1" }] }).events.length, 0);
  assert.equal(parseMessengerPayload("text").events.length, 0);
});

test("several entries and pages in one delivery", () => {
  const r = parseMessengerPayload({
    object: "page",
    entry: [
      { id: "P1", messaging: [{ sender: { id: "U1" }, recipient: { id: "P1" }, message: { mid: "a", text: "one" } }] },
      { id: "P2", messaging: [{ sender: { id: "U9" }, recipient: { id: "P2" }, message: { mid: "b", text: "two" } }] },
    ],
  });
  assert.deepEqual(r.events.map((e) => [e.pageId, e.text]), [["P1", "one"], ["P2", "two"]]);
});
