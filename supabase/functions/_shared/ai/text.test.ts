import test from "node:test";
import assert from "node:assert/strict";
import {
  bengaliShare,
  collectNumbers,
  collectNumbersFromJson,
  extractNumberClaims,
  hasEmoji,
  normalizeBdPhone,
  stripEmoji,
  toAsciiDigits,
} from "./text.ts";

test("toAsciiDigits converts Bengali digits", () => {
  assert.equal(toAsciiDigits("৳১,২৫০ টাকা 7"), "৳1,250 টাকা 7");
});

test("normalizeBdPhone accepts the usual styles", () => {
  assert.deepEqual(normalizeBdPhone("01712345678"), { ok: true, normalized: "+8801712345678" });
  assert.deepEqual(normalizeBdPhone("+8801712345678"), { ok: true, normalized: "+8801712345678" });
  assert.deepEqual(normalizeBdPhone("8801712345678"), { ok: true, normalized: "+8801712345678" });
  assert.deepEqual(normalizeBdPhone("০১৭১২-৩৪৫ ৬৭৮"), { ok: true, normalized: "+8801712345678" });
  assert.deepEqual(normalizeBdPhone("+880 1712 345678"), { ok: true, normalized: "+8801712345678" });
});

test("normalizeBdPhone rejects bad numbers", () => {
  assert.deepEqual(normalizeBdPhone(""), { ok: false, reason: "empty" });
  assert.deepEqual(normalizeBdPhone(null), { ok: false, reason: "empty" });
  assert.deepEqual(normalizeBdPhone("0171234567"), { ok: false, reason: "format" });
  assert.deepEqual(normalizeBdPhone("01212345678"), { ok: false, reason: "format" });
  assert.deepEqual(normalizeBdPhone("017123456789"), { ok: false, reason: "format" });
  assert.deepEqual(normalizeBdPhone("abc"), { ok: false, reason: "format" });
});

test("stripEmoji removes emoji and keeps Bengali, taka sign and conjuncts", () => {
  const smile = String.fromCodePoint(0x1f600);
  const heart = String.fromCodePoint(0x2764, 0xfe0f);
  assert.equal(hasEmoji(`ঠিক আছে ${smile}`), true);
  assert.equal(stripEmoji(`ধন্যবাদ ${smile}${heart}`), "ধন্যবাদ");
  const conjunct = "র\u200D্য"; // contains a zero width joiner used in Bengali
  assert.equal(stripEmoji(`${conjunct} ৳৫০০`), `${conjunct} ৳৫০০`);
  assert.equal(hasEmoji("৳500 টাকা"), false);
});

test("bengaliShare separates scripts", () => {
  assert.ok(bengaliShare("জি, এটা আছে").share > 0.9);
  assert.equal(bengaliShare("Yes, it is available").share, 0);
  assert.equal(bengaliShare("১২৩ 456").letters, 0);
});

test("extractNumberClaims finds prices and ignores phones, times and dates", () => {
  const claims = extractNumberClaims("দাম ৳১,২৫০ টাকা। ফোন 01712345678। সকাল 10:30 থেকে, 12/05 তারিখে।");
  assert.deepEqual(claims.large, [1250]);
  assert.deepEqual(claims.phones, ["1712345678"]);
  assert.deepEqual(claims.counts, []);
  assert.deepEqual(claims.ambiguous, []);
});

test("extractNumberClaims reads item counts but not days or clock hours", () => {
  assert.deepEqual(extractNumberClaims("মাত্র ৩টি আছে").counts, [3]);
  assert.deepEqual(extractNumberClaims("only 2 pieces left").counts, [2]);
  assert.deepEqual(extractNumberClaims("৩-৫ দিনের মধ্যে পৌঁছাবে").counts, []);
  assert.deepEqual(extractNumberClaims("রাত ১০টা পর্যন্ত খোলা").counts, []);
  assert.deepEqual(extractNumberClaims("রাত ১০টা পর্যন্ত খোলা").ambiguous, []);
  assert.deepEqual(extractNumberClaims("আমরা ১০টা থেকে খোলা").ambiguous, [10]);
  assert.deepEqual(extractNumberClaims("মাত্র ৯টা আছে").counts, [9]);
});

test("extractNumberClaims treats comma lists as separate numbers", () => {
  assert.deepEqual(extractNumberClaims("সাইজ 38,40,42").large, [38, 40, 42]);
  assert.deepEqual(extractNumberClaims("Price 12,500").large, [12500]);
});

test("collectNumbers reads digits, Bengali digits, phones and counting words", () => {
  const { numbers, phones } = collectNumbers("আমার দুইটা লাগবে, 2 ta, ৫০০ টাকার মধ্যে, 01812345678");
  assert.ok(numbers.has(2));
  assert.ok(numbers.has(500));
  assert.ok(phones.has("1812345678"));
  assert.ok(!numbers.has(1812345678));
});

test("collectNumbersFromJson walks nested values", () => {
  const { numbers, phones } = collectNumbersFromJson({ a: [{ price: 1200, stock: 4 }], b: "Call 01712345678 or 7 days" });
  assert.ok(numbers.has(1200) && numbers.has(4) && numbers.has(7));
  assert.ok(phones.has("1712345678"));
});
