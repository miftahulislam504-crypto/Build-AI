import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHook, HOOK_LIMIT, hookLength, shortenHook } from "./hook.ts";

// The same examples are in test/hook_validator_test.dart (the app's copy of this code).

test("the limit is 125 characters and a hook at the limit is fine", () => {
  assert.equal(HOOK_LIMIT, 125);
  const exactly = "a".repeat(125);
  const check = checkHook(exactly);
  assert.deepEqual({ length: check.length, over: check.over, remaining: check.remaining, suggestion: check.suggestion }, { length: 125, over: false, remaining: 0, suggestion: null });
  assert.equal(checkHook("a".repeat(126)).over, true);
});

test("Bengali is counted by code points, not by bytes", () => {
  assert.equal(hookLength("ঈদে নতুন পাঞ্জাবি"), Array.from("ঈদে নতুন পাঞ্জাবি").length);
  assert.equal(hookLength("abc"), 3);
  // A code point outside the basic plane is one character.
  assert.equal(hookLength("a\u{1F600}b"), 3);
});

test("surrounding spaces are not counted", () => {
  assert.equal(checkHook("   hello   ").length, 5);
});

test("an over-long hook gets a shorter suggestion that ends on a whole sentence", () => {
  const hook = "ঈদের আগে নতুন পাঞ্জাবি খুঁজছেন? আমাদের সুতির পাঞ্জাবি পরলে সারাদিন আরাম, আর দেখতেও রাজকীয়। আজই অর্ডার করুন আর ঈদের দিন সবার নজর কাড়ুন।";
  const check = checkHook(hook);
  assert.equal(check.over, true);
  assert.ok(check.remaining < 0);
  assert.ok(check.suggestion);
  assert.ok(hookLength(check.suggestion ?? "") <= HOOK_LIMIT);
  assert.ok(hook.startsWith(check.suggestion ?? "x"));
  assert.match(check.suggestion ?? "", /[?\u0964]$/u);
});

test("with no sentence end it cuts at a clause, then at a word, never in the middle of a word", () => {
  const clause = "This soft cotton panjabi keeps you cool all day long, and it looks great at every family gathering, wedding or Eid prayer you go to this season";
  const byClause = shortenHook(clause);
  assert.ok(hookLength(byClause) <= HOOK_LIMIT);
  // The longest run of whole clauses that fits.
  assert.equal(byClause, "This soft cotton panjabi keeps you cool all day long, and it looks great at every family gathering");

  const words = "word ".repeat(40).trim();
  const byWord = shortenHook(words);
  assert.ok(hookLength(byWord) <= HOOK_LIMIT);
  assert.match(byWord, /word$/);

  const oneWord = "x".repeat(300);
  assert.equal(hookLength(shortenHook(oneWord)), HOOK_LIMIT);
});

test("a short hook is returned as written, with spaces tidied", () => {
  assert.equal(shortenHook("  Eid   is here  "), "Eid is here");
});

test("a suggestion never ends with a dangling comma or a joining word", () => {
  const text = "Planning a family trip this winter and looking for warm jackets that are light, soft and stylish and also easy to wash at home with and";
  const suggestion = shortenHook(text, 60);
  assert.ok(hookLength(suggestion) <= 60);
  assert.equal(/[,;:\u2014\u2013-]$/.test(suggestion), false);
  assert.equal(/\s(?:and|or|but|the|a|an|of|to|for|with)$/i.test(suggestion), false);
});
