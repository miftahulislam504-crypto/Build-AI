import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPlan, type GuardInput } from "./guard.ts";
import { BENCHMARKS, BUDGET, FACTS, PACK, planJson, planJsonBn } from "./testing/fixtures.ts";

function base(over: Partial<GuardInput> = {}): Omit<GuardInput, "text"> {
  return {
    language: "en",
    facts: FACTS,
    notes: "",
    useEmoji: false,
    budget: BUDGET,
    benchmarks: BENCHMARKS,
    pack: PACK,
    agentNotes: [],
    allowedDays: [],
    allowedYears: [2026, 2027],
    ...over,
  };
}
const run = (plan: unknown, over: Partial<GuardInput> = {}) => checkPlan({ ...base(over), text: typeof plan === "string" ? plan : JSON.stringify(plan) });
const problemsOf = (plan: unknown, over: Partial<GuardInput> = {}) => {
  const r = run(plan, over);
  assert.equal(r.plan, null, "expected the plan to be refused");
  return r.problems.join(" | ");
};

test("a good English plan passes", () => {
  const r = run(planJson());
  assert.deepEqual(r.problems, []);
  assert.ok(r.plan);
  assert.equal(r.plan.ad_copies.length, 2);
  assert.equal(r.plan.budget_split.reduce((a, b) => a + b.percent, 0), 100);
});

test("a good Bengali plan passes", () => {
  const r = run(planJsonBn(), { language: "bn" });
  assert.deepEqual(r.problems, []);
});

test("the Bengali plan fails when English is asked for, and the English plan fails when Bengali is asked for", () => {
  assert.match(problemsOf(planJsonBn(), { language: "en" }), /must be in English/);
  assert.match(problemsOf(planJson(), { language: "bn" }), /must be written in Bengali/);
});

test("the answer must be JSON; fenced JSON is accepted", () => {
  assert.match(problemsOf("here is your plan"), /JSON/);
  assert.ok(run("```json\n" + JSON.stringify(planJson()) + "\n```").plan);
});

test("every part is required", () => {
  assert.match(problemsOf(planJson({ summary: "" })), /summary is missing/);
  assert.match(problemsOf(planJson({ guidance: { advantage_plus: "x", pixel: "", reels: "" } })), /guidance is missing: pixel, reels/);
  assert.match(problemsOf(planJson({ targeting: { location: "", audience: "", interests: [], notes: "" } })), /targeting needs/);
});

test("the checklist needs at least three complete steps in each part", () => {
  const plan = planJson() as { checklist: Record<string, unknown[]> };
  const short = { ...plan, checklist: { ...plan.checklist, day1: plan.checklist["day1"]?.slice(0, 2) } };
  assert.match(problemsOf(short), /checklist\.day1 needs at least three/);
  const many = { ...plan, checklist: { ...plan.checklist, days2_7: Array.from({ length: 9 }, (_, i) => ({ title: `Step ${i}`, detail: "Do this." })) } };
  assert.match(problemsOf(many), /checklist\.days2_7 has too many/);
});

test("exactly two ad copies", () => {
  const plan = planJson() as { ad_copies: unknown[] };
  assert.match(problemsOf({ ...plan, ad_copies: plan.ad_copies.slice(0, 1) }), /exactly two/);
  assert.match(problemsOf({ ...plan, ad_copies: [...plan.ad_copies, plan.ad_copies[0]] }), /exactly two/);
});

test("the budget split must add up to exactly 100 and use whole percents", () => {
  assert.match(problemsOf(planJson({ budget_split: [{ label: "A", percent: 50, note: "" }, { label: "B", percent: 40, note: "" }] })), /add up to 90/);
  assert.match(problemsOf(planJson({ budget_split: [{ label: "A", percent: 50.5, note: "" }, { label: "B", percent: 49.5, note: "" }] })), /whole-number percent/);
  assert.match(problemsOf(planJson({ budget_split: [{ label: "A", percent: 100, note: "" }] })), /three to five parts/);
});

test("an amount of taka that is not the budget or the price is refused; the budget and the price are fine", () => {
  const plan = planJson({ summary: "Spend \u09F3350 on the first test and keep the rest." });
  assert.match(problemsOf(plan), /amounts of taka/);
  assert.ok(run(planJson({ summary: "You will spend 500 taka a day, 7000 taka in total, for a product that costs \u09F31450." })).plan);
});

test("benchmark numbers must not be written in the text", () => {
  assert.match(problemsOf(planJson({ summary: "A good cost per message is under 40 taka for this shop." })), /benchmark numbers/);
  assert.match(problemsOf(planJson({ summary: "Aim for a CTR of 2%." })), /benchmark numbers|percent/);
  // Words about the metrics without numbers are fine
  assert.ok(run(planJson({ summary: "Compare your cost per message with the benchmark table." })).plan);
});

test("a number that is not in the facts is refused; days of the plan, the split's percents and the pack's numbers are fine", () => {
  assert.match(problemsOf(planJson({ summary: "Run the ads for 48 hours and then check." })), /not in the facts: 48/);
  assert.ok(run(planJson({ summary: "On Day 14 compare both copies. Put 40 percent into each test." })).plan);
  assert.ok(run(planJson({ summary: "Raise the budget in steps of about 20 percent." })).plan);
});

test("a percentage that is not allowed is refused", () => {
  assert.match(problemsOf(planJson({ summary: "Raise the budget by 35% every day." })), /35 percent/);
});

test("age ranges are allowed", () => {
  assert.ok(run(planJson({ targeting: { location: "Dhaka", audience: "People aged 25-40 who like fashion", interests: [], notes: "" } })).plan);
  assert.ok(run(planJson({ targeting: { location: "Dhaka", audience: "Women 18+ who buy online", interests: [], notes: "" } })).plan);
  assert.match(problemsOf(planJson({ targeting: { location: "Dhaka", audience: "Women who buy online, about 73 in every hundred", interests: [], notes: "" } })), /not in the facts: 73/);
});

test("no promise of results", () => {
  assert.match(problemsOf(planJson({ summary: "This plan gives guaranteed sales." })), /promises a result/);
  assert.match(problemsOf(planJson({ watch_out: ["You will see a ROAS you can count on."] })), /promises a result/);
});

test("no phone numbers, links or hashtags in the plan", () => {
  assert.match(problemsOf(planJson({ summary: "Send people to www.example.com to buy." })), /link/);
  assert.match(problemsOf(planJson({ summary: "Use #eid in the post." })), /hashtag/);
  assert.match(problemsOf(planJson({ summary: "Ask people to call 01712345678." })), /phone/);
});

test("emoji are removed when the shop does not use them, kept when it does", () => {
  const plan = planJson({ summary: "A plan for two weeks \u{1F680} that tests two copies and then scales the better one." });
  assert.ok(!run(plan).plan?.summary.includes("\u{1F680}"));
  assert.ok(run(plan, { useEmoji: true }).plan?.summary.includes("\u{1F680}"));
});

test("an ad copy must be Bengali, with no stray numbers, prices, links, promises or percentages", () => {
  const copy = (over: Record<string, string>) => ({ angle: "Benefit", headline: "ঈদের জন্য নরম সুতির পাঞ্জাবি", primary_text: "সুতির নরম কাপড়ে তৈরি এই পাঞ্জাবি সারাদিন আরাম দেয়।", cta: "মেসেজ করুন।", ...over });
  const second = (planJson() as { ad_copies: unknown[] }).ad_copies[1];
  const withCopy = (c: unknown) => planJson({ ad_copies: [c, second] });
  assert.match(problemsOf(withCopy(copy({ primary_text: "This soft cotton panjabi keeps you comfortable all day long, order now." }))), /Ad copy 1 must be written in Bengali/);
  assert.match(problemsOf(withCopy(copy({ primary_text: "মাত্র ৯৯৯ টাকায় এই পাঞ্জাবি পাবেন।" }))), /Ad copy 1 names a price/);
  assert.match(problemsOf(withCopy(copy({ primary_text: "দেখুন www.shop.com এ।" }))), /Ad copy 1 contains a link/);
  assert.match(problemsOf(withCopy(copy({ primary_text: "সারা বাংলাদেশে ফ্রি ডেলিভারি।" }))), /Ad copy 1 promises/);
  assert.match(problemsOf(withCopy(copy({ primary_text: "এখন ৩০% ছাড়ে পাঞ্জাবি।" }))), /Ad copy 1 mentions a percentage|Ad copy 1 promises/);
  assert.match(problemsOf(withCopy(copy({ primary_text: "যোগাযোগ করুন 01712345678 নম্বরে।" }))), /Ad copy 1 contains a phone/);
});

test("a promise the owner made in the notes may appear in a copy", () => {
  const second = (planJson() as { ad_copies: unknown[] }).ad_copies[1];
  const free = { angle: "Delivery", headline: "ঈদের পাঞ্জাবি", primary_text: "ঢাকায় ফ্রি ডেলিভারি পাবেন।", cta: "মেসেজ করুন।" };
  assert.match(problemsOf(planJson({ ad_copies: [free, second] })), /promises/);
  assert.ok(run(planJson({ ad_copies: [free, second] }), { notes: "We really do offer ফ্রি ডেলিভারি in Dhaka this month." }).plan);
});
