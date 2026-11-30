// The owner writes to the customer of an order (for example to ask about an advance payment on an
// order that needs review). The text goes out through the chat the order came from, exactly as the
// owner typed it: it is the owner's message, so the AI does not rewrite it.
//
// Everything outside the rules (database, sending, clock) is injected, like the rest of the server
// code, so the rules run in plain unit tests.

export interface OrderForMessage {
  id: string;
  orderNo: number;
  /** The chat the order came from. Null for manual orders. */
  conversationId: string | null;
  customerPhone: string | null;
}

export interface ChatForMessage {
  id: string;
  channel: "playground" | "messenger" | "whatsapp";
  lastCustomerMsgAt: string | null;
}

export interface OrderMessageDeps {
  loadOrder(shopId: string, orderId: string): Promise<OrderForMessage | null>;
  loadChat(conversationId: string): Promise<ChatForMessage | null>;
  /** Sends on the real channel. Throws an Error with a sentence the owner can read. */
  deliver(conversationId: string, text: string): Promise<void>;
  /** Stores the message in the chat, adds a line to the order history, and quiets the AI for a while. */
  record(args: { shopId: string; order: OrderForMessage; chat: ChatForMessage; text: string }): Promise<void>;
  now: () => Date;
  replyWindowHours: number;
}

export const MAX_MESSAGE_LENGTH = 1000;

export type OrderMessageResult =
  | { status: "sent" }
  | { status: "not_found" }
  | { status: "invalid"; reason: string }
  /** No chat to write in (a manual order): the owner should call the customer. */
  | { status: "no_chat"; phone: string | null }
  /** The 24 hour window is closed: the owner should write to the customer directly. */
  | { status: "expired"; phone: string | null }
  | { status: "error"; reason: string };

export async function sendOrderMessage(
  deps: OrderMessageDeps,
  args: { shopId: string; orderId: string; text: string },
): Promise<OrderMessageResult> {
  const text = args.text.trim();
  if (text === "") return { status: "invalid", reason: "Write a message first." };
  if (text.length > MAX_MESSAGE_LENGTH) {
    return { status: "invalid", reason: `Keep the message under ${MAX_MESSAGE_LENGTH} characters.` };
  }

  const order = await deps.loadOrder(args.shopId, args.orderId);
  if (!order) return { status: "not_found" };
  if (!order.conversationId) return { status: "no_chat", phone: order.customerPhone };

  const chat = await deps.loadChat(order.conversationId);
  if (!chat) return { status: "no_chat", phone: order.customerPhone };

  if (chat.channel !== "playground") {
    // Messenger and WhatsApp only allow a reply within a window after the customer's last message.
    if (chat.lastCustomerMsgAt) {
      const age = deps.now().getTime() - new Date(chat.lastCustomerMsgAt).getTime();
      if (age > deps.replyWindowHours * 3600_000) return { status: "expired", phone: order.customerPhone };
    }
    try {
      await deps.deliver(chat.id, text);
    } catch (error) {
      // Not delivered, so nothing is recorded and the owner can try again.
      return { status: "error", reason: error instanceof Error ? error.message : "The message could not be sent." };
    }
  }

  await deps.record({ shopId: args.shopId, order, chat, text });
  return { status: "sent" };
}
