import assert from "node:assert/strict";
import { test } from "node:test";
import { CATEGORIES, CATEGORY_KEYS, chipsFor, chipsPrompt, DEFAULT_CHIPS, parseChips } from "./chips.ts";

test("there are nine categories, each with six or more built-in chips in both languages", () => {
  assert.equal(CATEGORIES.length, 9);
  assert.equal(new Set(CATEGORY_KEYS).size, 9);
  for (const category of CATEGORIES) {
    const chips = DEFAULT_CHIPS[category.key] ?? [];
    assert.ok(chips.length >= 6, `${category.key} has ${chips.length}`);
    for (const c of chips) {
      assert.ok(c.en.length > 0 && c.bn.length > 0);
      assert.match(c.bn, /[\u0980-\u09ff]/u, `${category.key}: ${c.bn} is not Bengali`);
      assert.equal(/\p{Extended_Pictographic}/u.test(c.en + c.bn), false);
    }
  }
});

test("the model's chips are read, cleaned and de-duplicated", () => {
  const text = 'Here you go: ```json {"chips": [{"en": " Cotton   panjabi ", "bn": "সুতির পাঞ্জাবি"}, {"en": "cotton panjabi", "bn": "পাঞ্জাবি"}, {"en": "Saree", "bn": "শাড়ি"}, {"en": "Leather bag", "bn": "চামড়ার ব্যাগ"}, {"en": "Sandals", "bn": "স্যান্ডেল"}, {"en": "Shawl", "bn": "শাল"}]} ```';
  const chips = parseChips(text);
  assert.deepEqual(chips?.map((c) => c.en), ["Cotton panjabi", "Saree", "Leather bag", "Sandals", "Shawl"]);
});

test("chips with digits, links, a missing language or a long name are dropped, and too few means none", () => {
  const bad = JSON.stringify({
    chips: [
      { en: "Phone 12", bn: "ফোন" },
      { en: "Shop at https://x.com", bn: "দোকান" },
      { en: "Only English", bn: "" },
      { en: "A".repeat(41), bn: "লম্বা" },
      { en: "Good one", bn: "ভালো" },
    ],
  });
  assert.equal(parseChips(bad), null);
  assert.equal(parseChips("not json"), null);
  assert.equal(parseChips('{"chips": "x"}'), null);
});

test("no more than eight chips are kept", () => {
  const many = JSON.stringify({ chips: Array.from({ length: 20 }, (_, i) => ({ en: `Item ${String.fromCharCode(97 + i)}`, bn: "পণ্য" })) });
  assert.equal(parseChips(many)?.length, 8);
});

test("today's chips are used when there are enough, otherwise the built-in list", () => {
  const cached = DEFAULT_CHIPS["food"]!.slice(0, 5).map((c) => ({ ...c }));
  assert.equal(chipsFor("food", cached).source, "daily");
  assert.equal(chipsFor("food", cached.slice(0, 2)).source, "default");
  assert.equal(chipsFor("food", null).source, "default");
  assert.deepEqual(chipsFor("unknown", null).chips, []);
});

test("the daily prompt names the occasion and asks for variety", () => {
  const text = chipsPrompt(CATEGORIES[0]!, [{ key: "eid_ul_adha", nameEn: "Eid-ul-Adha", nameBn: "ঈদুল আযহা", kind: "hijri", phase: "upcoming", daysUntil: 5, hintEn: "", hintBn: "" }], [{ en: "Polo", bn: "পোলো" }]);
  assert.match(text, /Eid-ul-Adha \(in 5 days\)/);
  assert.match(text, /vary them: Polo/);
  assert.match(chipsPrompt(CATEGORIES[0]!, [], []), /No special occasion/);
});
