// An in-memory AiDb for unit tests and the eval harness. It follows the same rules as the SQL
// functions (name and category matching, trigram similarity, plan limit then credits) but has no
// embeddings. It stores no cost prices: the eval harness keeps those on its own side.
import type {
  AiDb,
  AiRunLog,
  Channel,
  ConsumeResult,
  ConversationRecord,
  ItemRecord,
  KnowledgeHit,
  MessageDelivery,
  MessageRole,
  NewOrder,
  OrderNotice,
  OwnerQuestionInput,
  OwnerQuestionRecord,
  PendingReply,
  ShopContext,
  StoredMessage,
} from "../types.ts";
import type { NetworkRisk } from "../../fraud/types.ts";

/** pg_trgm style trigrams: each word padded with two spaces in front and one behind. */
function trigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean)) {
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  }
  return out;
}

export function similarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

function contains(haystack: string | null | undefined, needle: string): boolean {
  return (haystack ?? "").toLowerCase().includes(needle.toLowerCase());
}

export interface MemoryDbSeed {
  shop: ShopContext;
  items?: ItemRecord[];
  knowledge?: Array<{ question: string; answer: string; approved?: boolean }>;
  /** Plan limit per day; null means no plan. */
  dailyLimit?: number | null;
  credits?: number;
}

export class MemoryDb implements AiDb {
  shop: ShopContext;
  items: ItemRecord[];
  knowledge: Array<{ question: string; answer: string; approved?: boolean }>;
  dailyLimit: number | null;
  credits: number;

  conversations = new Map<string, ConversationRecord>();
  messages: Array<StoredMessage & { conversationId: string; shopId: string; meta: Record<string, unknown>; externalKey?: string | null }> = [];
  questions: OwnerQuestionRecord[] = [];
  orders: Array<NewOrder & { id: string; orderNo: number; createdAt: string; ownerNotifiedAt: string | null }> = [];
  runs: AiRunLog[] = [];
  usage = new Map<string, { plan: number; credit: number; playground: number; input: number; output: number }>();

  private seq = 0;
  /** Tests can move the clock used for stored timestamps. */
  clock: () => Date = () => new Date();

  constructor(seed: MemoryDbSeed) {
    this.shop = { ...seed.shop };
    this.items = (seed.items ?? []).map((i) => ({ ...i }));
    this.knowledge = [...(seed.knowledge ?? [])];
    this.dailyLimit = seed.dailyLimit === undefined ? 100 : seed.dailyLimit;
    this.credits = seed.credits ?? 0;
  }

  private id(_prefix: string): string {
    this.seq++;
    return `00000000-0000-4000-8000-${String(this.seq).padStart(12, "0")}`;
  }

  private day(day: string) {
    let row = this.usage.get(day);
    if (!row) {
      row = { plan: 0, credit: 0, playground: 0, input: 0, output: 0 };
      this.usage.set(day, row);
    }
    return row;
  }

  async getShop(shopId: string): Promise<ShopContext | null> {
    return shopId === this.shop.id ? { ...this.shop } : null;
  }

  async getRemainingReplies(_shopId: string, day: string): Promise<number | null> {
    if (this.dailyLimit === null) return null;
    const used = this.day(day);
    const creditsUsed = [...this.usage.values()].reduce((n, u) => n + u.credit, 0);
    return Math.max(this.dailyLimit - used.plan, 0) + Math.max(this.credits - creditsUsed, 0);
  }

  async getPlaygroundReplies(_shopId: string, day: string): Promise<number> {
    return this.day(day).playground;
  }

  async consumeReply(args: {
    shopId: string;
    day: string;
    playground: boolean;
    inputTokens: number;
    outputTokens: number;
    playgroundCap: number;
  }): Promise<ConsumeResult> {
    const row = this.day(args.day);
    if (args.playground) {
      if (row.playground >= args.playgroundCap) return { source: "denied", limitReachedNow: false };
      row.playground++;
      row.input += args.inputTokens;
      row.output += args.outputTokens;
      return { source: "playground", limitReachedNow: false };
    }
    const limit = this.dailyLimit ?? 0;
    let source: ConsumeResult["source"];
    if (row.plan < limit) {
      row.plan++;
      source = "plan";
    } else {
      const creditsUsed = [...this.usage.values()].reduce((n, u) => n + u.credit, 0);
      if (this.credits - creditsUsed <= 0) return { source: "denied", limitReachedNow: false };
      row.credit++;
      source = "credit";
    }
    row.input += args.inputTokens;
    row.output += args.outputTokens;
    const left = (await this.getRemainingReplies(args.shopId, args.day)) ?? 0;
    let reached = false;
    if (left <= 0 && this.shop.aiState === "active") {
      this.shop.aiState = "limit_reached";
      reached = true;
    }
    return { source, limitReachedNow: reached };
  }

  async setAiState(_shopId: string, state: ShopContext["aiState"]): Promise<void> {
    this.shop.aiState = state;
  }

  async getConversation(conversationId: string): Promise<ConversationRecord | null> {
    const c = this.conversations.get(conversationId);
    return c ? { ...c, orderDraft: structuredClone(c.orderDraft) } : null;
  }

  async createConversation(args: { shopId: string; channel: Channel; customerRef: string | null }): Promise<ConversationRecord> {
    const record: ConversationRecord = {
      id: this.id("conv"),
      shopId: args.shopId,
      channel: args.channel,
      channelId: null,
      customerRef: args.customerRef,
      customerName: null,
      state: "open",
      blocked: false,
      silentUntil: null,
      lastCustomerMsgAt: null,
      orderDraft: {},
    };
    this.conversations.set(record.id, record);
    return { ...record };
  }

  async updateConversation(
    conversationId: string,
    patch: { orderDraft?: ConversationRecord["orderDraft"]; state?: ConversationRecord["state"]; lastCustomerMsgAt?: string; customerName?: string },
  ): Promise<void> {
    const c = this.conversations.get(conversationId);
    if (!c) return;
    if (patch.orderDraft !== undefined) c.orderDraft = structuredClone(patch.orderDraft);
    if (patch.state !== undefined) c.state = patch.state;
    if (patch.lastCustomerMsgAt !== undefined) c.lastCustomerMsgAt = patch.lastCustomerMsgAt;
    if (patch.customerName !== undefined) c.customerName = patch.customerName;
  }

  claimed = new Set<string>();
  async claimConversation(conversationId: string): Promise<boolean> {
    if (this.claimed.has(conversationId)) return false;
    this.claimed.add(conversationId);
    return true;
  }
  async releaseConversation(conversationId: string): Promise<void> {
    this.claimed.delete(conversationId);
  }

  async loadMessages(conversationId: string, limit: number): Promise<StoredMessage[]> {
    const all = this.messages.filter((m) => m.conversationId === conversationId);
    return all.slice(-limit).map((m) => ({ id: m.id, role: m.role, text: m.text, createdAt: m.createdAt }));
  }

  async addMessage(
    args: { conversationId: string; shopId: string; role: MessageRole; text: string; meta?: Record<string, unknown>; externalKey?: string },
  ): Promise<StoredMessage> {
    if (args.externalKey) {
      const same = this.messages.find((m) => m.conversationId === args.conversationId && m.externalKey === args.externalKey);
      if (same) return { id: same.id, role: same.role, text: same.text, createdAt: same.createdAt };
    }
    const record = {
      externalKey: args.externalKey ?? null,
      id: this.id("msg"),
      role: args.role,
      text: args.text,
      createdAt: this.clock().toISOString(),
      conversationId: args.conversationId,
      shopId: args.shopId,
      meta: args.meta ?? {},
    };
    this.messages.push(record);
    return { id: record.id, role: record.role, text: record.text, createdAt: record.createdAt };
  }

  async setMessageDelivery(messageId: string, delivery: MessageDelivery): Promise<void> {
    const message = this.messages.find((m) => m.id === messageId);
    if (!message) return;
    message.meta = {
      ...message.meta,
      delivery: delivery.state,
      delivery_attempts: delivery.attempts ?? message.meta.delivery_attempts ?? 0,
      delivery_next_at: delivery.nextAt ?? null,
      delivery_error: delivery.error ?? null,
    };
  }

  async countAssistantReplies(conversationId: string, sinceIso: string): Promise<number> {
    return this.messages.filter((m) => m.conversationId === conversationId && m.role === "assistant" && m.createdAt >= sinceIso).length;
  }

  async listPendingReplies(limit: number): Promise<PendingReply[]> {
    return this.messages
      .filter((m) => m.meta.delivery === "pending")
      .slice(0, limit)
      .map((m) => ({
        messageId: m.id,
        shopId: m.shopId,
        conversationId: m.conversationId,
        text: m.text,
        createdAt: m.createdAt,
        attempts: Number(m.meta.delivery_attempts ?? 0),
        nextAt: (m.meta.delivery_next_at as string | null) ?? null,
      }));
  }

  async searchItems(shopId: string, query: string, _embedding: number[] | null, limit: number): Promise<ItemRecord[]> {
    if (shopId !== this.shop.id) return [];
    const hits: ItemRecord[] = [];
    for (const item of this.items) {
      const sim = similarity(item.name, query);
      const direct = contains(item.name, query) || contains(item.category, query) || contains(item.description, query);
      if (!direct && sim <= 0.2) continue;
      hits.push({ ...item, score: Math.max(sim, direct ? 0.6 : 0) });
    }
    return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
  }

  async getItems(shopId: string, ids: string[]): Promise<ItemRecord[]> {
    if (shopId !== this.shop.id) return [];
    return this.items.filter((i) => ids.includes(i.id)).map((i) => ({ ...i }));
  }

  async searchKnowledge(shopId: string, query: string, _embedding: number[] | null, limit: number): Promise<KnowledgeHit[]> {
    if (shopId !== this.shop.id) return [];
    return this.knowledge
      .filter((k) => k.approved !== false)
      .map((k) => ({ question: k.question, answer: k.answer, score: Math.max(similarity(k.question, query), contains(k.question, query) ? 0.6 : 0) }))
      .filter((k) => k.score > 0.2)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async listKnowledge(shopId: string, limit: number): Promise<KnowledgeHit[]> {
    return shopId === this.shop.id ? this.knowledge.filter((k) => k.approved !== false).slice(0, limit).map((k) => ({ question: k.question, answer: k.answer })) : [];
  }

  async addKnowledge(args: { shopId: string; question: string; answer: string }): Promise<"saved" | "duplicate" | "needs_review"> {
    const norm = (q: string) => q.toLowerCase().replace(/\s+/g, " ").replace(/[?？]+$/u, "").trim();
    const same = this.knowledge.filter((k) => norm(k.question) === norm(args.question));
    if (same.some((k) => k.answer.trim() === args.answer.trim())) return "duplicate";
    const conflict = same.length > 0;
    this.knowledge.push({ question: args.question, answer: args.answer, approved: !conflict });
    return conflict ? "needs_review" : "saved";
  }

  async createOwnerQuestion(input: OwnerQuestionInput): Promise<OwnerQuestionRecord> {
    const record: OwnerQuestionRecord = {
      id: this.id("oq"),
      shopId: input.shopId,
      conversationId: input.conversationId,
      reason: input.reason,
      question: input.question,
      customerMessage: input.customerMessage,
      status: "open",
      answer: null,
      notifiedAt: null,
      createdAt: this.clock().toISOString(),
    };
    this.questions.push(record);
    return { ...record };
  }

  async listOpenQuestions(conversationId: string): Promise<OwnerQuestionRecord[]> {
    return this.questions.filter((q) => q.conversationId === conversationId && q.status === "open").map((q) => ({ ...q }));
  }

  async getOwnerQuestion(questionId: string): Promise<OwnerQuestionRecord | null> {
    const q = this.questions.find((x) => x.id === questionId);
    return q ? { ...q } : null;
  }

  async updateOwnerQuestion(
    questionId: string,
    patch: { status?: OwnerQuestionRecord["status"]; answer?: string; answeredAt?: string; notifiedAt?: string },
  ): Promise<void> {
    const q = this.questions.find((x) => x.id === questionId);
    if (!q) return;
    if (patch.status) q.status = patch.status;
    if (patch.answer !== undefined) q.answer = patch.answer;
    if (patch.notifiedAt !== undefined) q.notifiedAt = patch.notifiedAt;
  }

  async countRecentlyNotified(_shopId: string, sinceIso: string): Promise<number> {
    return this.questions.filter((q) => q.notifiedAt !== null && q.notifiedAt >= sinceIso).length;
  }

  async listOpenQuestionsForShop(_shopId: string, limit: number): Promise<OwnerQuestionRecord[]> {
    return this.questions.filter((q) => q.status === "open").slice(0, limit).map((q) => ({ ...q }));
  }

  async createOrder(order: NewOrder): Promise<{ id: string; orderNo: number; existing?: boolean }> {
    if (order.idempotencyKey) {
      const same = this.orders.find((o) => o.shopId === order.shopId && o.idempotencyKey === order.idempotencyKey);
      if (same) return { id: same.id, orderNo: same.orderNo, existing: true };
    }
    const id = this.id("ord");
    const orderNo = this.orders.length + 1;
    this.orders.push({ ...order, id, orderNo, createdAt: this.clock().toISOString(), ownerNotifiedAt: null });
    return { id, orderNo };
  }

  /** Phone numbers (normalized) the owner marked with a caution. Tests fill this. */
  cautionPhones = new Set<string>();

  async isCautionPhone(_shopId: string, phone: string): Promise<boolean> {
    return this.cautionPhones.has(phone);
  }

  /** What the fraud network says about a normalized number. Tests fill this; a number not here is unknown. */
  networkRisks = new Map<string, NetworkRisk>();
  /** Set to make the network look broken: the AI must carry on without it. */
  networkDown = false;
  networkCalls: string[] = [];

  async getNetworkRisk(phone: string): Promise<NetworkRisk | null> {
    this.networkCalls.push(phone);
    if (this.networkDown) return null;
    return this.networkRisks.get(phone) ?? null;
  }

  async countRecentlyNotifiedOrders(_shopId: string, sinceIso: string): Promise<number> {
    return this.orders.filter((o) => o.ownerNotifiedAt !== null && o.ownerNotifiedAt >= sinceIso).length;
  }

  async listUnnotifiedOrders(_shopId: string, limit: number): Promise<OrderNotice[]> {
    return this.orders
      .filter((o) => o.ownerNotifiedAt === null && o.source !== "playground")
      .slice(0, limit)
      .map((o) => ({
        id: o.id,
        orderNo: o.orderNo,
        status: o.status,
        total: o.total,
        itemCount: o.lines.length,
        customerName: o.customerName,
        source: o.source,
        reviewReason: o.reviewReason,
        createdAt: o.createdAt,
      }));
  }

  async markOrdersNotified(orderIds: string[], atIso: string): Promise<void> {
    for (const o of this.orders) if (orderIds.includes(o.id)) o.ownerNotifiedAt = atIso;
  }

  async countOrdersByPhone(_shopId: string, phone: string, sinceIso: string): Promise<number> {
    return this.orders.filter((o) => o.customerPhone === phone && o.createdAt >= sinceIso).length;
  }

  async findRecentDuplicateOrder(_shopId: string, phone: string, itemIds: string[], sinceIso: string): Promise<boolean> {
    return this.orders.some(
      (o) => o.customerPhone === phone && o.createdAt >= sinceIso && o.lines.some((l) => itemIds.includes(l.itemId)),
    );
  }

  async logRun(run: AiRunLog): Promise<void> {
    this.runs.push(run);
  }
}
