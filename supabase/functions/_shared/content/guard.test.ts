import assert from "node:assert/strict";
import { test } from "node:test";
import { checkContent, type GuardInput } from "./guard.ts";
import { FACTS, shortJson } from "./testing/fixtures.ts";

function input(versions: unknown[], over: Partial<GuardInput> = {}): GuardInput {
  return {
    text: JSON.stringify({ versions }),
    kind: "short_post",
    language: "bn",
    facts: FACTS,
    notes: "",
    useEmoji: false,
    allowedDays: [],
    allowedYears: [2026, 2027],
    ...over,
  };
}

test("a good Bengali short post passes and comes back in a clean shape", () => {
  const out = checkContent(input([shortJson()]));
  assert.deepEqual(out.problems, []);
  const v = out.result?.versions[0];
  assert.equal(v?.lang, "bn");
  assert.equal(v?.hook, "ঈদে নতুন পাঞ্জাবি খুঁজছেন?");
  assert.equal(v?.pinned.opener, "দাম ১৪৫০ টাকা, সাইজ M, L ও XL।");
  assert.match(v?.body ?? "", /\n\n/);
});

test("language both needs a Bengali and an English version, in that order", () => {
  const ok = checkContent(input([shortJson(), shortJson({}, "en")], { language: "both" }));
  assert.deepEqual(ok.result?.versions.map((v) => v.lang), ["bn", "en"]);
  const missing = checkContent(input([shortJson()], { language: "both" }));
  assert.equal(missing.result, null);
  assert.match(missing.problems.join(" "), /"en" version is missing/);
});

test("an extra language the owner did not ask for is dropped", () => {
  const out = checkContent(input([shortJson({}, "en"), shortJson()]));
  assert.deepEqual(out.result?.versions.map((v) => v.lang), ["bn"]);
});

test("a full post needs a headline instead of a hook", () => {
  const full = { ...shortJson(), hook: undefined, headline: "ঈদের পাঞ্জাবি" };
  const ok = checkContent(input([full], { kind: "full_post" }));
  assert.equal(ok.result?.versions[0]?.headline, "ঈদের পাঞ্জাবি");
  assert.equal(ok.result?.versions[0]?.hook, undefined);
  const bad = checkContent(input([shortJson()], { kind: "full_post" }));
  assert.match(bad.problems.join(" "), /missing: headline/);
});

test("a missing field is named", () => {
  const out = checkContent(input([shortJson({ cta: "", pinned_comment: { opener: "x", how_to_order: "", question: "y" } })]));
  assert.equal(out.result, null);
  assert.match(out.problems.join(" "), /cta, pinned_comment\.how_to_order/);
});

test("text that is not the JSON asked for is refused, but a code fence or a sentence around it is fine", () => {
  assert.equal(checkContent({ ...input([]), text: "Sure! Here is a post." }).result, null);
  const wrapped = "Here you go:\n```json\n" + JSON.stringify({ versions: [shortJson()] }) + "\n```";
  assert.ok(checkContent({ ...input([]), text: wrapped }).result);
});

test("a hook over 125 characters is allowed; one far too long is not", () => {
  const long = "ঈদে নতুন পাঞ্জাবি খুঁজছেন? ".repeat(8).trim();
  assert.ok(Array.from(long).length > 125 && Array.from(long).length < 300);
  assert.ok(checkContent(input([shortJson({ hook: long })])).result);
  const huge = "ঈদে ".repeat(120);
  assert.match(checkContent(input([shortJson({ hook: huge })])).problems.join(" "), /far too long/);
});

test("emoji are removed quietly when the shop does not use them, and kept when it does", () => {
  const raw = shortJson({ hook: "ঈদে নতুন পাঞ্জাবি \u{1F389}" });
  assert.equal(checkContent(input([raw])).result?.versions[0]?.hook, "ঈদে নতুন পাঞ্জাবি");
  assert.match(checkContent(input([raw], { useEmoji: true })).result?.versions[0]?.hook ?? "", /\u{1F389}/u);
});

test("the wrong script is a problem: English in the Bengali version and Bengali in the English one", () => {
  const english = shortJson({ hook: "Looking for a new panjabi this Eid?", body: "Made of soft cotton, this panjabi keeps you comfortable all day long.", cta: "Message our page to order now.", pinned_comment: { opener: "Price is 1450 taka.", how_to_order: "Send us a message.", question: "Which colour?" } });
  assert.match(checkContent(input([english])).problems.join(" "), /must be written in Bengali script/);
  const bengaliEn = shortJson({ lang: "en" });
  assert.match(checkContent(input([bengaliEn], { language: "en" })).problems.join(" "), /must be in English/);
});

test("a price or count that is not in the facts is refused; the real price and variants pass", () => {
  const wrong = shortJson({ pinned_comment: { opener: "দাম মাত্র ১২৯৯ টাকা।", how_to_order: "ইনবক্সে মেসেজ দিন।", question: "কোন সাইজ লাগবে?" } });
  assert.match(checkContent(input([wrong])).problems.join(" "), /1299/);
  const stock = shortJson({ cta: "মাত্র ৩টি আছে, আজই অর্ডার করুন।" });
  assert.match(checkContent(input([stock])).problems.join(" "), /not in the facts: 3/);
  assert.ok(checkContent(input([shortJson()])).result);
});

test("numbers from the owner's notes count as facts", () => {
  const post = shortJson({ cta: "২৫০০ টাকার উপরে অর্ডারে ডেলিভারি ফ্রি।" });
  assert.equal(checkContent(input([post])).result, null);
  const withNotes = checkContent(input([post], { notes: "২৫০০ টাকার উপরে অর্ডারে ডেলিভারি ফ্রি" }));
  assert.deepEqual(withNotes.problems, []);
});

test("days to an occasion and the year may be written", () => {
  const post = shortJson({ cta: "ঈদের আর ১২ দিন বাকি, ২০২৬ সালের সেরা কালেকশন।" });
  assert.equal(checkContent(input([post])).result, null);
  assert.deepEqual(checkContent(input([post], { allowedDays: [12] })).problems, []);
});

test("phone numbers, links and hashtags are removed from the draft by sending it back", () => {
  const phone = shortJson({ cta: "অর্ডার করুন 01712345678 নম্বরে।" });
  assert.match(checkContent(input([phone])).problems.join(" "), /phone number/);
  const link = shortJson({ cta: "দেখুন www.myshop.com এ।" });
  assert.match(checkContent(input([link])).problems.join(" "), /link/);
  const tag = shortJson({ cta: "অর্ডার করুন #ঈদ২০২৬" });
  assert.match(checkContent(input([tag])).problems.join(" "), /hashtag/);
  // A number the owner gave in the notes is fine to repeat.
  assert.deepEqual(checkContent(input([phone], { notes: "Call 01712345678" })).problems, []);
});

test("promises and percentages the facts do not make are refused", () => {
  const free = shortJson({ cta: "ফ্রি ডেলিভারি পাচ্ছেন, অর্ডার করুন।" });
  assert.match(checkContent(input([free])).problems.join(" "), /free delivery/);
  const offer = shortJson({ body: "এখন বিশেষ অফার চলছে।" });
  assert.match(checkContent(input([offer])).problems.join(" "), /discount or offer/);
  const percent = shortJson({ body: "৩০% ছাড় পাচ্ছেন।" });
  assert.match(checkContent(input([percent])).problems.join(" "), /percentage/);
  const guarantee = shortJson({ body: "১০০ ভাগ গ্যারান্টি সহ।" });
  assert.match(checkContent(input([guarantee])).problems.join(" "), /guarantee/);
  // Said in the owner's own words, they are facts.
  assert.deepEqual(checkContent(input([free], { notes: "ফ্রি ডেলিভারি আছে" })).problems, []);
});

test("every problem is listed at once so one retry can fix them all", () => {
  const messy = shortJson({ cta: "01712345678 এ ফোন করুন, ফ্রি ডেলিভারি!", body: "মাত্র ২টি আছে।" });
  const out = checkContent(input([messy]));
  assert.ok(out.problems.length >= 3, out.problems.join(" | "));
});

test("a small amount in taka is still a price: only the shop's price may be named", () => {
  const cheap = shortJson({ pinned_comment: { opener: "দাম মাত্র ১ টাকা।", how_to_order: "ইনবক্সে মেসেজ দিন।", question: "কোন সাইজ?" } });
  assert.match(checkContent(input([cheap])).problems.join(" "), /names a price that is not the shop's price: 1 taka/);
  const sign = shortJson({ cta: "৳ ৯৯ এ পেয়ে যান।" });
  assert.match(checkContent(input([sign])).problems.join(" "), /99 taka/);
  const grouped = shortJson({ cta: "মাত্র 1,450 Tk, মেসেজ করুন।" });
  assert.deepEqual(checkContent(input([grouped])).problems, []);
  const withNotes = shortJson({ cta: "৫ টাকা ছাড়ের কুপন নিন।" });
  assert.equal(checkContent(input([withNotes])).result, null);
});
