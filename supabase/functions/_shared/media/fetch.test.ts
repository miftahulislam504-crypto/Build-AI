import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_MEDIA_CONFIG, loadMediaConfig } from "./config.ts";
import { downloadMedia, inlinePart, isMetaMediaUrl, sniffMime, toBase64 } from "./fetch.ts";
import { parseModelJson } from "./json.ts";
import { FakeMediaFetch, gifBytes, jpegBytes, m4aBytes, metaUrl, oggBytes, pngBytes, textBytes } from "./testing/helpers.ts";

test("only Meta download hosts over https are allowed", () => {
  assert.equal(isMetaMediaUrl("https://scontent.xx.fbcdn.net/v/t1/a.jpg"), true);
  assert.equal(isMetaMediaUrl("https://cdn.fbsbx.com/v/audioclip.mp4"), true);
  assert.equal(isMetaMediaUrl("https://lookaside.facebook.com/x"), true);
  assert.equal(isMetaMediaUrl("https://fbcdn.net/x"), true);

  assert.equal(isMetaMediaUrl("http://scontent.xx.fbcdn.net/a.jpg"), false);
  assert.equal(isMetaMediaUrl("https://evil.example.com/a.jpg"), false);
  assert.equal(isMetaMediaUrl("https://fbcdn.net.evil.com/a.jpg"), false);
  assert.equal(isMetaMediaUrl("https://evilfbcdn.net/a.jpg"), false);
  assert.equal(isMetaMediaUrl("https://user:pw@scontent.xx.fbcdn.net/a.jpg"), false);
  assert.equal(isMetaMediaUrl("https://scontent.xx.fbcdn.net:8443/a.jpg"), false);
  assert.equal(isMetaMediaUrl("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(isMetaMediaUrl("https://localhost/a"), false);
  assert.equal(isMetaMediaUrl("not a url"), false);
  assert.equal(isMetaMediaUrl(""), false);
});

test("file type comes from the bytes, not from the header", () => {
  assert.equal(sniffMime(jpegBytes()), "image/jpeg");
  assert.equal(sniffMime(pngBytes()), "image/png");
  assert.equal(sniffMime(gifBytes()), "image/gif");
  assert.equal(sniffMime(oggBytes()), "audio/ogg");
  assert.equal(sniffMime(m4aBytes()), "audio/mp4");
  assert.equal(sniffMime(textBytes()), null);
  assert.equal(sniffMime(new Uint8Array(3)), null);

  const webp = new Uint8Array(16);
  webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(sniffMime(webp), "image/webp");
  const wav = new Uint8Array(16);
  wav.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
  assert.equal(sniffMime(wav), "audio/wav");
  const mp3 = new Uint8Array(16);
  mp3.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(sniffMime(mp3), "audio/mp3");
  const aac = new Uint8Array(16);
  aac.set([0xff, 0xf1, 0x50, 0x80]);
  assert.equal(sniffMime(aac), "audio/aac");
  const mp3Frame = new Uint8Array(16);
  mp3Frame.set([0xff, 0xfb, 0x90, 0x00]);
  assert.equal(sniffMime(mp3Frame), "audio/mp3");
  const heic = new Uint8Array(16);
  heic.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  assert.equal(sniffMime(heic), "image/heic");
});

test("download: a good file comes back with its detected type", async () => {
  const files = new FakeMediaFetch().add(metaUrl("a"), { bytes: jpegBytes(500), contentType: "application/octet-stream" });
  const r = await downloadMedia(files.fetch, metaUrl("a"), 1000, 1000);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.bytes.byteLength, 500);
    assert.equal(r.mime, "image/jpeg");
  }
});

test("download: the header type is used when the bytes are not recognised", async () => {
  const files = new FakeMediaFetch().add(metaUrl("a"), { bytes: textBytes(), contentType: "text/plain; charset=utf-8" });
  const r = await downloadMedia(files.fetch, metaUrl("a"), 1000, 1000);
  assert.equal(r.ok && r.mime, "text/plain");
});

test("download: a bad address is refused without any request", async () => {
  const files = new FakeMediaFetch();
  const r = await downloadMedia(files.fetch, "https://evil.example.com/a.jpg", 1000, 1000);
  assert.deepEqual(r, { ok: false, reason: "bad_url" });
  assert.equal(files.calls.length, 0);
});

test("download: too large by header, too large after reading, empty, error status, network failure", async () => {
  const files = new FakeMediaFetch()
    .add(metaUrl("big"), jpegBytes(5000))
    .add(metaUrl("hidden"), { bytes: jpegBytes(5000), hideLength: true })
    .add(metaUrl("empty"), new Uint8Array(0))
    .add(metaUrl("denied"), { bytes: jpegBytes(), status: 403 });
  assert.deepEqual(await downloadMedia(files.fetch, metaUrl("big"), 1000, 1000), { ok: false, reason: "too_large" });
  assert.deepEqual(await downloadMedia(files.fetch, metaUrl("hidden"), 1000, 1000), { ok: false, reason: "too_large" });
  assert.deepEqual(await downloadMedia(files.fetch, metaUrl("empty"), 1000, 1000), { ok: false, reason: "empty" });
  assert.deepEqual(await downloadMedia(files.fetch, metaUrl("denied"), 1000, 1000), { ok: false, reason: "http_error" });
  assert.deepEqual(await downloadMedia(files.fetch, metaUrl("missing"), 1000, 1000), { ok: false, reason: "http_error" });
  files.fail = true;
  assert.deepEqual(await downloadMedia(files.fetch, metaUrl("big"), 10_000, 1000), { ok: false, reason: "network" });
});

test("download: a streamed body is cut off as soon as it passes the limit", async () => {
  let cancelled = false;
  let read = 0;
  const fetchFn = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    arrayBuffer: async () => new ArrayBuffer(0),
    body: {
      getReader: () => ({
        read: async () => {
          read++;
          return { done: false, value: new Uint8Array(400) };
        },
        cancel: async () => {
          cancelled = true;
        },
      }),
    },
  });
  const r = await downloadMedia(fetchFn, metaUrl("stream"), 1000, 1000);
  assert.deepEqual(r, { ok: false, reason: "too_large" });
  assert.equal(cancelled, true);
  assert.equal(read, 3);
});

test("base64 handles files larger than one slice", () => {
  const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
  const decoded = Uint8Array.from(atob(toBase64(bytes)), (c) => c.charCodeAt(0));
  assert.equal(decoded.byteLength, bytes.byteLength);
  assert.equal(decoded[99_999], bytes[99_999]);
  assert.deepEqual(inlinePart("image/png", new Uint8Array([1, 2, 3])), { inlineData: { mimeType: "image/png", data: "AQID" } });
});

test("model JSON: plain, fenced, with talk around it, with braces in strings, and broken", () => {
  assert.deepEqual(parseModelJson('{"a": 1}'), { a: 1 });
  assert.deepEqual(parseModelJson('```json\n{"a": "x"}\n```'), { a: "x" });
  assert.deepEqual(parseModelJson('Sure! {"a": "has } brace", "b": [1]} Hope that helps'), { a: "has } brace", b: [1] });
  assert.equal(parseModelJson("no json here"), null);
  assert.equal(parseModelJson('{"a": '), null);
  assert.equal(parseModelJson("[1, 2]"), null);
  assert.equal(parseModelJson(""), null);
});

test("media settings: defaults, overrides, bad values and the switch", () => {
  assert.deepEqual(loadMediaConfig(() => undefined), DEFAULT_MEDIA_CONFIG);
  const env: Record<string, string> = {
    MEDIA_MAX_IMAGE_BYTES: "123456",
    MEDIA_MAX_AUDIO_BYTES: "abc",
    MEDIA_MAX_IMAGES_PER_BATCH: "99",
    MEDIA_MP4_AUDIO_MIME: "audio/aac",
    MEDIA_ENABLED: "off",
  };
  const config = loadMediaConfig((name) => env[name]);
  assert.equal(config.maxImageBytes, 123456);
  assert.equal(config.maxAudioBytes, DEFAULT_MEDIA_CONFIG.maxAudioBytes);
  assert.equal(config.maxImagesPerBatch, 5);
  assert.equal(config.mp4AudioMime, "audio/aac");
  assert.equal(config.enabled, false);
  assert.equal(loadMediaConfig((n) => (n === "MEDIA_MP4_AUDIO_MIME" ? "not a mime" : undefined)).mp4AudioMime, "audio/m4a");
});
