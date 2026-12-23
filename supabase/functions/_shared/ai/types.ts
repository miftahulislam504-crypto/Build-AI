// Shared types for the AI core. Plain TypeScript with no Deno or npm imports, so everything in
// this folder runs under Node tests and is type-checked in CI.
import type { NetworkRisk } from "../fraud/types.ts";

export type Channel = "playground" | "messenger" | "whatsapp";
export type ReplyLanguage = "bn" | "en" | "both";
export type MessageRole = "customer" | "assistant" | "owner" | "system";

// ---------------------------------------------------------------------------
// LLM provider (Gemini today; the pipeline only knows this interface)
// ---------------------------------------------------------------------------

export interface LlmPart {
  text?: string;
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  thought?: boolean;
  /** Opaque value some models return with function calls. It must be sent back unchanged. */
  thoughtSignature?: string;
  [extra: string]: unknown;
}

export interface LlmContent {
  role: "user" | "model";
  parts: LlmPart[];
}

export interface ToolDeclaration {
  name: string;
  description: string;
  /** JSON-schema style object, as accepted by Gemini function declarations. */
  parameters: Record<string, unknown>;
}

export interface LlmRequest {
  system: string;
  contents: LlmContent[];
  tools?: ToolDeclaration[];
  maxOutputTokens: number;
  temperature: number;
  /** Ask the model for a JSON answer only (used by the picture and voice steps, not by chat turns). */
  json?: boolean;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /** Input tokens the provider served from its cache (already part of inputTokens, billed at a lower price). */
  cachedTokens?: number;
}

export interface LlmResponse {
  /** The model's turn exactly as returned (thought signatures included). Append it to the history as is. */
  content: LlmContent;
  text: string;
  functionCalls: Array<{ name: string; args: Record<string, unknown> }>;
  usage: LlmUsage;
  finishReason: string | null;
  /** Set when the provider refused to answer (safety block). */
  blocked: string | null;
}

export interface LlmProvider {
  readonly model: string;
  generate(request: LlmRequest): Promise<LlmResponse>;
}

// ---------------------------------------------------------------------------
// Pictures and voice messages (Phase 5)
// ---------------------------------------------------------------------------

export interface MediaUsage {
  inputTokens: number;
  outputTokens: number;
  llmCalls: number;
}

/** What opening the customer's pictures and voice messages produced. */
export interface MediaResolution {
  /** Short, readable lines. They are saved in the chat as part of the customer's message. */
  text: string;
  /** Instructions for the AI for this turn only (not saved), for example which product to look up. */
  hint: string | null;
  usage: MediaUsage;
  /** Short markers for the run log, for example "media:picture_match". */
  labels: string[];
  /**
   * True when a voice message in this turn was only partly clear or contains numbers. submit_order then refuses
   * a customer confirmation that arrived this way: the customer must confirm in writing (S4, plan B4).
   */
  needsWrittenConfirmation?: boolean;
}

/** Pictures and voice messages that belong to one customer message, ready to be opened. */
export interface TurnMedia {
  /** Saved instead of the details when the AI will not answer this message (the owner is chatting). */
  placeholder: string;
  /** Opens the files. Never throws: a file that cannot be opened becomes a line in the result. */
  resolve(): Promise<MediaResolution>;
}

// ---------------------------------------------------------------------------
// Data the AI works with
// ---------------------------------------------------------------------------

export interface ShopContext {
  id: string;
  ownerId: string;
  name: string;
  businessType: string | null;
  timezone: string;
  replyLanguage: ReplyLanguage;
  orderFields: string[];
  deliveryCharge: number;
  paymentMethods: string[];
  officeOpen: string | null;
  officeClose: string | null;
  planId: string | null;
  aiState: "active" | "paused" | "limit_reached" | "off";
  useEmoji: boolean;
  /** Which email alerts the owner wants (Phase 4 settings). */
  notifyNewOrders: boolean;
  notifyOwnerQuestions: boolean;
  notifyLimit: boolean;
}

export interface ConversationRecord {
  id: string;
  shopId: string;
  channel: Channel;
  /** The connected Page or number (null in the test chat). */
  channelId: string | null;
  customerRef: string | null;
  customerName: string | null;
  state: "open" | "ordered" | "closed";
  blocked: boolean;
  silentUntil: string | null;
  lastCustomerMsgAt: string | null;
  orderDraft: OrderDraft;
}

export interface StoredMessage {
  id: string;
  role: MessageRole;
  text: string;
  createdAt: string;
}

/** How an assistant reply left the system. A reply with no mark was sent. */
export interface MessageDelivery {
  state: "pending" | "sent" | "failed";
  /** Send attempts made so far (pending and failed). */
  attempts?: number;
  /** Pending: do not retry before this time. */
  nextAt?: string | null;
  /** Failed or pending: why the last attempt did not go out. */
  error?: string | null;
}

/** A reply that was written and saved, but Meta did not take it yet (R-04). */
export interface PendingReply {
  messageId: string;
  shopId: string;
  conversationId: string;
  text: string;
  createdAt: string;
  attempts: number;
  nextAt: string | null;
}

export interface ItemVariantInfo {
  name: string;
  price?: number | null;
  stock?: number | null;
}

/** What the AI may know about an item. There is deliberately no cost price field. */
export interface ItemRecord {
  id: string;
  name: string;
  type: "product" | "service";
  category: string | null;
  description: string | null;
  price: number | null;
  stock: number | null;
  variants: ItemVariantInfo[];
  attributes: Record<string, unknown>;
  hasImages: boolean;
  score?: number;
  /** When the owner (or a sync) last changed the item. The AI is told how old a stock number is (S3, B1). */
  updatedAt?: string | null;
}

export interface KnowledgeHit {
  question: string;
  answer: string;
  score?: number;
}

export type OwnerQuestionReason =
  | "unknown_info"
  | "discount_request"
  | "complaint"
  | "order_review"
  | "other";

export interface OwnerQuestionInput {
  shopId: string;
  conversationId: string;
  reason: OwnerQuestionReason;
  question: string;
  customerMessage: string | null;
  orderId?: string | null;
}

export interface OwnerQuestionRecord {
  id: string;
  shopId: string;
  conversationId: string;
  reason: OwnerQuestionReason;
  question: string;
  customerMessage: string | null;
  status: "open" | "answered" | "expired" | "dismissed";
  answer: string | null;
  notifiedAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export interface OrderLine {
  itemId: string;
  name: string;
  variant: string | null;
  quantity: number;
  unitPrice: number;
}

export interface OrderDraft {
  lines?: OrderLine[];
  customer?: {
    name?: string;
    phone?: string;
    address?: string;
    /** The customer typed the same unusual number twice, so we stop asking. The order goes to review. */
    phoneInsisted?: boolean;
  };
  /** Other order fields the shop asked for (size, colour, delivery date, ...). */
  extra?: Record<string, string>;
  note?: string;
  /** "awaiting_confirmation" once the summary has been shown to the customer. */
  status?: "collecting" | "awaiting_confirmation";
  /** Id of the last customer message at the time the summary was produced. */
  awaitingAfterMessageId?: string | null;
}

/** What the owner alert about an order needs. */
export interface OrderNotice {
  id: string;
  orderNo: number;
  status: "pending" | "needs_review";
  total: number;
  itemCount: number;
  customerName: string | null;
  source: "messenger" | "whatsapp" | "manual" | "playground";
  reviewReason: string | null;
  createdAt: string;
}

export interface NewOrder {
  shopId: string;
  conversationId: string;
  source: "messenger" | "whatsapp" | "playground";
  customerName: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  extra: Record<string, string>;
  lines: OrderLine[];
  subtotal: number;
  deliveryCharge: number;
  total: number;
  status: "pending" | "needs_review";
  reviewReason: string | null;
  note: string | null;
  /** The same key never makes a second order: a retried request returns the first one (R-05, R-06). */
  idempotencyKey?: string | null;
}

// ---------------------------------------------------------------------------
// Database access. The real implementation (db.ts) talks to Supabase; tests use an in-memory one.
// Every method is scoped to one shop and never exposes cost prices.
// ---------------------------------------------------------------------------

export interface AiRunLog {
  shopId: string;
  conversationId: string | null;
  channel: Channel;
  model: string;
  status: string;
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  /** Part of inputTokens that came from the provider's cache. Left out where it is not measured. */
  cachedTokens?: number;
  tools: string[];
  guardFailures: string[];
  latencyMs: number;
}

export interface ConsumeResult {
  source: "plan" | "credit" | "playground" | "denied";
  limitReachedNow: boolean;
}

export interface AiDb {
  /** Summary of messages older than the history window. */
  loadSummary?: (conversationId: string, shopId?: string) => Promise<string | null>;
  getShop(shopId: string): Promise<ShopContext | null>;
  /** Replies still available today (plan limit plus credits). Null when the shop has no plan. */
  getRemainingReplies(shopId: string, day: string): Promise<number | null>;
  consumeReply(args: {
    shopId: string;
    day: string;
    playground: boolean;
    inputTokens: number;
    outputTokens: number;
    playgroundCap: number;
  }): Promise<ConsumeResult>;
  /** Test chat replies already sent today (counted against a safety cap, not the plan). */
  getPlaygroundReplies(shopId: string, day: string): Promise<number>;
  setAiState(shopId: string, state: ShopContext["aiState"]): Promise<void>;

  getConversation(conversationId: string): Promise<ConversationRecord | null>;
  createConversation(args: { shopId: string; channel: Channel; customerRef: string | null }): Promise<ConversationRecord>;
  updateConversation(
    conversationId: string,
    patch: { orderDraft?: OrderDraft; state?: ConversationRecord["state"]; lastCustomerMsgAt?: string; customerName?: string },
  ): Promise<void>;
  claimConversation(conversationId: string, ttlSeconds: number): Promise<boolean>;
  releaseConversation(conversationId: string): Promise<void>;

  loadMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
  addMessage(args: {
    conversationId: string;
    shopId: string;
    role: MessageRole;
    text: string;
    meta?: Record<string, unknown>;
    /** When set, saving the same key again in this conversation returns the first message (R-05). */
    externalKey?: string;
  }): Promise<StoredMessage>;
  /** Marks how a reply left the system (R-03, R-04). */
  setMessageDelivery(messageId: string, delivery: MessageDelivery): Promise<void>;
  /** How many AI replies this chat got since the given time (R-12). */
  countAssistantReplies(conversationId: string, sinceIso: string): Promise<number>;
  /** Replies waiting for a new send attempt, oldest first. */
  listPendingReplies(limit: number): Promise<PendingReply[]>;

  searchItems(shopId: string, query: string, embedding: number[] | null, limit: number): Promise<ItemRecord[]>;
  getItems(shopId: string, ids: string[]): Promise<ItemRecord[]>;
  searchKnowledge(shopId: string, query: string, embedding: number[] | null, limit: number): Promise<KnowledgeHit[]>;
  listKnowledge(shopId: string, limit: number): Promise<KnowledgeHit[]>;
  /**
   * Saves an answer the owner chose to remember. "duplicate": the same answer is already there. "needs_review": the
   * shop already has a different answer to the same question, so the new one is saved NOT approved (the AI does not use
   * it) and the owner decides which one stays (S3, B6). Otherwise "saved", and the AI uses it at once.
   */
  addKnowledge(args: { shopId: string; question: string; answer: string }): Promise<"saved" | "duplicate" | "needs_review">;

  createOwnerQuestion(input: OwnerQuestionInput): Promise<OwnerQuestionRecord>;
  listOpenQuestions(conversationId: string): Promise<OwnerQuestionRecord[]>;
  getOwnerQuestion(questionId: string): Promise<OwnerQuestionRecord | null>;
  updateOwnerQuestion(
    questionId: string,
    patch: { status?: OwnerQuestionRecord["status"]; answer?: string; answeredAt?: string; notifiedAt?: string },
  ): Promise<void>;
  /** Questions of this shop that are open and were already emailed after the given time. */
  countRecentlyNotified(shopId: string, sinceIso: string): Promise<number>;
  listOpenQuestionsForShop(shopId: string, limit: number): Promise<OwnerQuestionRecord[]>;

  createOrder(order: NewOrder): Promise<{ id: string; orderNo: number; existing?: boolean }>;
  /** True when the owner marked this customer (phone, normalized) with a caution. */
  isCautionPhone(shopId: string, phone: string): Promise<boolean>;
  /**
   * What the shared fraud network knows about this number (Phase 8): numbers and a flag only.
   * Null when the network is off, the number is not valid or the call failed: it never blocks an order.
   */
  getNetworkRisk(phone: string): Promise<NetworkRisk | null>;
  /** Orders emailed to the owner after the given time (for the email throttle). */
  countRecentlyNotifiedOrders(shopId: string, sinceIso: string): Promise<number>;
  /** New or to-review orders the owner has not been emailed about yet, oldest first. */
  listUnnotifiedOrders(shopId: string, limit: number): Promise<OrderNotice[]>;
  markOrdersNotified(orderIds: string[], atIso: string): Promise<void>;
  countOrdersByPhone(shopId: string, phone: string, sinceIso: string): Promise<number>;
  findRecentDuplicateOrder(shopId: string, phone: string, itemIds: string[], sinceIso: string): Promise<boolean>;

  logRun(run: AiRunLog): Promise<void>;
}
