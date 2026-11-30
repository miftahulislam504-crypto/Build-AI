import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_MESSAGE_LENGTH,
  sendOrderMessage,
  type ChatForMessage,
  type OrderForMessage,
  type OrderMessageDeps,
} from "./message.ts";

const NOW = new Date("2026-11-20T10:00:00Z");

function setup(opts: { order?: OrderForMessage | null; chat?: ChatForMessage | null; deliverError?: string } = {}) {
  const sent: Array<{ conversationId: string; text: string }> = [];
  const recorded: string[] = [];
  const order: OrderForMessage | null =
    opts.order === undefined ? { id: "o1", orderNo: 7, conversationId: "c1", customerPhone: "+8801712345678" } : opts.order;
  const chat: ChatForMessage | null =
    opts.chat === undefined
      ? { id: "c1", channel: "messenger", lastCustomerMsgAt: new Date(NOW.getTime() - 3600_000).toISOString() }
      : opts.chat;
  const deps: OrderMessageDeps = {
    loadOrder: async (_shop, id) => (order && order.id === id ? order : null),
    loadChat: async () => chat,
    deliver: async (conversationId, text) => {
      if (opts.deliverError) throw new Error(opts.deliverError);
      sent.push({ conversationId, text });
    },
    record: async ({ text }) => {
      recorded.push(text);
    },
    now: () => NOW,
    replyWindowHours: 24,
  };
  return { deps, sent, recorded };
}

test("order message: sends the owner's words as written and records them", async () => {
  const { deps, sent, recorded } = setup();
  const result = await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "  Did you pay the advance?  " });
  assert.deepEqual(result, { status: "sent" });
  assert.deepEqual(sent, [{ conversationId: "c1", text: "Did you pay the advance?" }]);
  assert.deepEqual(recorded, ["Did you pay the advance?"]);
});

test("order message: empty and too long messages are refused before anything is sent", async () => {
  const { deps, sent } = setup();
  assert.equal((await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "   " })).status, "invalid");
  const long = await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "a".repeat(MAX_MESSAGE_LENGTH + 1) });
  assert.equal(long.status, "invalid");
  assert.equal(sent.length, 0);
});

test("order message: an order of another shop or an unknown order is not found", async () => {
  const { deps } = setup({ order: null });
  assert.deepEqual(await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "hi" }), { status: "not_found" });
});

test("order message: a manual order has no chat, so the owner gets the phone number to call", async () => {
  const { deps, sent } = setup({ order: { id: "o1", orderNo: 7, conversationId: null, customerPhone: "+8801712345678" } });
  assert.deepEqual(await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "hi" }), {
    status: "no_chat",
    phone: "+8801712345678",
  });
  assert.equal(sent.length, 0);
});

test("order message: after the 24 hour window nothing is sent", async () => {
  const old = new Date(NOW.getTime() - 25 * 3600_000).toISOString();
  const { deps, sent, recorded } = setup({ chat: { id: "c1", channel: "messenger", lastCustomerMsgAt: old } });
  assert.deepEqual(await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "hi" }), {
    status: "expired",
    phone: "+8801712345678",
  });
  assert.equal(sent.length, 0);
  assert.equal(recorded.length, 0);
});

test("order message: exactly inside the window still goes out", async () => {
  const edge = new Date(NOW.getTime() - 24 * 3600_000).toISOString();
  const { deps, sent } = setup({ chat: { id: "c1", channel: "messenger", lastCustomerMsgAt: edge } });
  assert.equal((await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "hi" })).status, "sent");
  assert.equal(sent.length, 1);
});

test("order message: a failed delivery is reported and nothing is recorded", async () => {
  const { deps, recorded } = setup({ deliverError: "This Page is disconnected." });
  assert.deepEqual(await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "hi" }), {
    status: "error",
    reason: "This Page is disconnected.",
  });
  assert.equal(recorded.length, 0);
});

test("order message: the test chat stores the message without sending", async () => {
  const { deps, sent, recorded } = setup({ chat: { id: "c1", channel: "playground", lastCustomerMsgAt: null } });
  assert.equal((await sendOrderMessage(deps, { shopId: "s1", orderId: "o1", text: "hi" })).status, "sent");
  assert.equal(sent.length, 0);
  assert.deepEqual(recorded, ["hi"]);
});
