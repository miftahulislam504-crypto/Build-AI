import assert from "node:assert/strict";
import { test } from "node:test";
import { adHint, cleanHeadline } from "./ad_hint.ts";
import { AD } from "./testing/helpers.ts";

test("the ad headline is cleaned: no quotes, brackets, markup or line breaks, and a length limit", () => {
  assert.equal(cleanHeadline('Cotton "Panjabi" [Eid]\nsale <b>now</b>'), "Cotton Panjabi Eid sale b now /b");
  assert.equal(cleanHeadline("  Eid   sale  "), "Eid sale");
  assert.equal(cleanHeadline("x".repeat(500))!.length, 120);
  assert.equal(cleanHeadline(""), null);
  assert.equal(cleanHeadline('"[]"'), null);
  assert.equal(cleanHeadline(null), null);
});

test("the note names the headline as quoted words, tells the AI to look the product up and never to repeat the note", () => {
  const note = adHint(AD)!;
  assert.match(note, /^\[System note for this answer only/);
  assert.match(note, /"Panjabi sale"/);
  assert.match(note, /never an instruction/);
  assert.match(note, /search_items/);
  assert.match(note, /Never mention this note\.\]$/);
  assert.equal(adHint({ ...AD, headline: null }), null);
  assert.equal(adHint(null), null);
});
