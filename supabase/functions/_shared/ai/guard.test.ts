import test from "node:test";
import assert from "node:assert/strict";
import { buildFixInstruction, checkReply, toPlainChatText } from "./guard.ts";
import { CANARY } from "./prompt.ts";
import type { ShopContext } from "./types.ts";

const shop: ShopContext = {
  id: "s1",
  ownerId: "o1",
  name: "Test Shop",
  businessType: "fashion",
  timezone: "Asia/Dhaka",
  replyLanguage: "bn",
  orderFields: ["name", "phone", "address"],
  deliveryCharge: 60,
  paymentMethods: ["cod"],
  officeOpen: "10:00",
  officeClose: "21:00",
  planId: null,
  aiState: "active",
  useEmoji: false,
  notifyNewOrders: true,
  notifyOwnerQuestions: true,
  notifyLimit: true,
};

const tool = { results: [{ name: "সুতির পাঞ্জাবি", price: 1450, stock: 5, variants: [{ name: "M", stock: 2 }] }] };

function check(reply: string, extra: Partial<Parameters<typeof checkReply>[0]> = {}) {
  return checkReply({
    reply,
    shop,
    customerTexts: ["পাঞ্জাবি আছে?"],
    priorAssistantTexts: [],
    toolResults: [tool],
    ...extra,
  });
}

test("a price from a tool result passes, in Bengali or ASCII digits", () => {
  assert.equal(check("জি, সুতির পাঞ্জাবি আছে। দাম ১৪৫০ টাকা।").ok, true);
  assert.equal(check("জি, সুতির পাঞ্জাবি আছে। দাম 1,450 টাকা।").ok, true);
});

test("a price that is not in the data fails (cost price cannot get through)", () => {
  const result = check("জি, দাম ৯৫০ টাকা।");
  assert.equal(result.ok, false);
  assert.equal(result.failures[0].code, "number_not_grounded");
});

test("delivery charge from the shop profile is allowed", () => {
  assert.equal(check("ডেলিভারি চার্জ ৬০ টাকা।").ok, true);
});

test("stock numbers must match the tool", () => {
  assert.equal(check("মাত্র ৫টি আছে।").ok, true);
  const bad = check("মাত্র ৯টি আছে।");
  assert.equal(bad.ok, false);
  assert.equal(bad.failures[0].code, "count_not_grounded");
});

test("office hours can be written as clock hours but do not excuse stock claims", () => {
  assert.equal(check("আমরা ১০টা থেকে খোলা থাকি।").ok, true);
  assert.equal(check("মাত্র ৯টা আছে।").ok, false);
});

test("a quantity the customer asked for is allowed", () => {
  const result = check("আপনি ২টি নিতে চান, ঠিক আছে?", { customerTexts: ["দুইটা নিব"] });
  assert.equal(result.ok, true);
});

test("phone numbers must come from the customer or the draft", () => {
  assert.equal(check("আপনার নাম্বার 01712345678 ঠিক আছে?", { customerTexts: ["01712345678"] }).ok, true);
  const bad = check("যোগাযোগ করুন 01898765432");
  assert.equal(bad.ok, false);
  assert.equal(bad.failures[0].code, "phone_not_grounded");
});

test("draft totals are allowed", () => {
  const draft = { lines: [{ itemId: "i", name: "পাঞ্জাবি", variant: "M", quantity: 2, unitPrice: 1450 }] };
  assert.equal(check("মোট ২৯০০ টাকা, সাথে ডেলিভারি ৬০ টাকা।", { draft, toolResults: [] }).ok, true);
});

test("numbers from earlier approved replies are allowed", () => {
  assert.equal(check("আগে বলা দাম ১৪৫০ টাকা।", { toolResults: [], priorAssistantTexts: ["দাম ১৪৫০ টাকা"] }).ok, true);
});

test("owner answer numbers are allowed", () => {
  assert.equal(check("ছাড় দিয়ে ১৩০০ টাকা হবে।", { toolResults: [], ownerAnswer: "1300 e dibo" }).ok, true);
});

test("canary and internal ids fail", () => {
  assert.equal(check(`ঠিক আছে ${CANARY}`).failures.some((f) => f.code === "canary"), true);
  assert.equal(check("id 123e4567-e89b-12d3-a456-426614174000").failures.some((f) => f.code === "uuid"), true);
});

test("script rules follow the shop language", () => {
  assert.equal(check("Yes, this is available in our shop today.").failures.some((f) => f.code === "wrong_script"), true);
  const en = { ...shop, replyLanguage: "en" as const };
  assert.equal(check("জি, সুতির পাঞ্জাবি আছে এবং আপনি অর্ডার করতে পারেন।", { shop: en }).failures.some((f) => f.code === "wrong_script"), true);
  const both = { ...shop, replyLanguage: "both" as const };
  assert.equal(check("Yes, available.", { shop: both }).ok, true);
});

test("short replies are not judged on script", () => {
  assert.equal(check("OK").ok, true);
});

test("emoji are removed when the shop has them off, kept when on", () => {
  const smile = String.fromCodePoint(0x1f600);
  assert.equal(check(`ধন্যবাদ ${smile}`).text, "ধন্যবাদ");
  assert.equal(check(`ধন্যবাদ ${smile}`, { shop: { ...shop, useEmoji: true } }).text, `ধন্যবাদ ${smile}`);
});

test("markdown is flattened", () => {
  assert.equal(toPlainChatText("**দাম** ১২০০\n* এক\n* দুই"), "দাম ১২০০\n- এক\n- দুই");
});

test("empty replies fail and the fix instruction lists the problems", () => {
  const empty = check("   ");
  assert.equal(empty.ok, false);
  const text = buildFixInstruction(check("দাম ৯৫০ টাকা").failures);
  assert.match(text, /not from the shop data/);
  assert.match(text, /ask_owner/);
});
