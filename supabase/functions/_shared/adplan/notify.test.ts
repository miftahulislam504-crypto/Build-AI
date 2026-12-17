import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmailConfig } from "../ai/notify.ts";
import { adPlanEmail, notifyAdPlan, type AdPlanNotifyDeps } from "./notify.ts";
import type { NotifyInfo } from "./types.ts";

const EMAIL: EmailConfig = { apiKey: "key", from: "EZ Sales AI <a@example.test>", appUrl: "https://app.example.test", baseUrl: "https://mail.example.test" };
const INFO: NotifyInfo = { ownerId: "owner-1", shopName: "Rongdhonu", notifyAdPlan: true };

function setup(over: Partial<AdPlanNotifyDeps> = {}, info: NotifyInfo | null = INFO) {
  const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
  const deps: AdPlanNotifyDeps = {
    db: { getNotifyInfo: async () => info },
    email: EMAIL,
    fetchFn: async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response("{}", { status: 200 });
    },
    getOwnerEmail: async () => "owner@example.test",
    ...over,
  };
  return { deps, sent };
}
const event = { shopId: "s", title: "Cotton Panjabi", ok: true };

test("a finished plan sends one email with a link to the screen", async () => {
  const { deps, sent } = setup();
  assert.deepEqual(await notifyAdPlan(deps, event), { sent: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]?.body["to"], ["owner@example.test"]);
  assert.match(String(sent[0]?.body["subject"]), /ready/);
  assert.match(String(sent[0]?.body["text"]), /https:\/\/app\.example\.test\/more\/ad-plan/);
});

test("a failed plan says so and says no credit was used", async () => {
  const mail = adPlanEmail("Rongdhonu", "Cotton Panjabi", false, "");
  assert.match(mail.subject, /could not be made/);
  assert.match(mail.text, /No credit was used/);
  assert.match(mail.text, /More, Ad plan/);
});

test("nothing is sent when the owner turned it off, has no email, or email is not set up", async () => {
  assert.deepEqual(await notifyAdPlan(setup({}, { ...INFO, notifyAdPlan: false }).deps, event), { sent: false, reason: "turned_off" });
  assert.deepEqual(await notifyAdPlan(setup({ getOwnerEmail: async () => null }).deps, event), { sent: false, reason: "no_owner_email" });
  assert.equal((await notifyAdPlan(setup({ email: null }).deps, event)).sent, false);
  assert.deepEqual(await notifyAdPlan(setup({}, null).deps, event), { sent: false, reason: "no_shop" });
});

test("notify never throws", async () => {
  const { deps } = setup({ fetchFn: async () => { throw new Error("network down"); } });
  const r = await notifyAdPlan(deps, event);
  assert.equal(r.sent, false);
  const { deps: d2 } = setup({ getOwnerEmail: async () => { throw new Error("auth down"); } });
  assert.equal((await notifyAdPlan(d2, event)).sent, false);
});
