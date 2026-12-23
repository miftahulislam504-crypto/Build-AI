// The six tools the model can call. Every executor is bound to one shop and one conversation by the
// server: ids and prices never come from the model's arguments. Tool results contain no cost prices
// because the AI code never reads them.
import { withDeadline } from "../timeouts.ts";
import type { AiConfig } from "./config.ts";
import {
  assessRisk,
  buildLines,
  buildSummary,
  computeTotals,
  missingFields,
  reviewReasonText,
} from "./order.ts";
import { normalizeBdPhone, toAsciiDigits } from "./text.ts";
import type {
  AiDb,
  ConversationRecord,
  ItemRecord,
  OrderDraft,
  OrderNotice,
  OwnerQuestionReason,
  OwnerQuestionRecord,
  ShopContext,
  ToolDeclaration,
} from "./types.ts";

export const TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    name: "search_items",
    description:
      "Search this shop's catalog for products or services. Returns name, price, stock, variants and description. Call it with 2 to 4 spellings of what the customer means (Bengali script, English and Banglish).",
    parameters: {
      type: "object",
      properties: {
        queries: {
          type: "array",
          items: { type: "string" },
          description: "Short search words, for example [\"গেঞ্জি\", \"genji\", \"t-shirt\"]. At most 4.",
        },
      },
      required: ["queries"],
    },
  },
  {
    name: "get_knowledge",
    description:
      "Look up the shop's saved answers: delivery time, return policy, payment steps, address and other shop information.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string", description: "The customer's question in a few words." },
      },
      required: ["question"],
    },
  },
  {
    name: "update_order_draft",
    description:
      "Save order details the customer gave. Send only what is new or changed. Returns the draft with totals and the fields still missing.",
    parameters: {
      type: "object",
      properties: {
        lines: {
          type: "array",
          description: "The full list of items the customer wants. It replaces the earlier list.",
          items: {
            type: "object",
            properties: {
              item_id: { type: "string", description: "The id from search_items." },
              quantity: { type: "integer" },
              variant: { type: "string", description: "Variant name such as a size or colour, when the item has variants." },
            },
            required: ["item_id", "quantity"],
          },
        },
        customer_name: { type: "string" },
        phone: { type: "string" },
        address: { type: "string" },
        extra: {
          type: "array",
          description: "Other order fields the shop asked for (size, colour, delivery date, ...), as name and value pairs.",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "The field name, as the shop calls it." },
              value: { type: "string" },
            },
            required: ["name", "value"],
          },
        },
        note: { type: "string", description: "A special request from the customer." },
      },
    },
  },
  {
    name: "submit_order",
    description:
      "Place the order. First call it with customer_confirmed=false to get the summary to show. Call it with customer_confirmed=true only after the customer clearly confirmed in a later message.",
    parameters: {
      type: "object",
      properties: {
        customer_confirmed: { type: "boolean" },
        customer_says_advance_paid: { type: "boolean", description: "True if the customer says they already paid an advance." },
      },
      required: ["customer_confirmed"],
    },
  },
  {
    name: "ask_owner",
    description:
      "Ask the shop owner when you cannot answer from the tools, for a discount request, a complaint, a special request, or the status of a specific order. Write the question so the owner can answer it in one line.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", enum: ["unknown_info", "discount_request", "complaint", "other"] },
        question: { type: "string", description: "A standalone question for the owner, with the product name and what the customer wants." },
      },
      required: ["reason", "question"],
    },
  },
  {
    name: "check_phone_risk",
    description: "Check a customer's phone number format and whether it has ordered often in a short time.",
    parameters: {
      type: "object",
      properties: { phone: { type: "string" } },
      required: ["phone"],
    },
  },
];

export const TOOL_NAMES = TOOL_DECLARATIONS.map((t) => t.name);

/** What happened during one turn. Tools write into it; the pipeline reads it afterwards. */
export interface TurnState {
  draft: OrderDraft;
  ownerQuestions: OwnerQuestionRecord[];
  orderId: string | null;
  orderPlaced: boolean;
  /** Set when this turn saved an order, for the owner alert. */
  newOrder: OrderNotice | null;
  toolResults: unknown[];
  toolNames: string[];
  /** The total of the summary submit_order returned for the customer to confirm this turn (S3, B3). */
  summaryTotal: number | null;
}

export interface ToolContext {
  db: AiDb;
  shop: ShopContext;
  conversation: ConversationRecord;
  config: AiConfig;
  /** Embeds texts for semantic search. Returns null when no embedding provider is set up. */
  embed: (texts: string[]) => Promise<number[][] | null>;
  now: Date;
  customerMessage: string;
  customerMessageId: string;
  /**
   * True when a voice message in this turn was only partly clear or has numbers (S4, plan B4). A confirmation that
   * arrived like that is not accepted by submit_order: the customer must confirm in writing.
   */
  writtenConfirmationNeeded?: boolean;
  state: TurnState;
}

export function newTurnState(draft: OrderDraft): TurnState {
  return { draft: { ...draft }, ownerQuestions: [], orderId: null, orderPlaced: false, newOrder: null, toolResults: [], toolNames: [], summaryTotal: null };
}

type Args = Record<string, unknown>;
type Result = Record<string, unknown>;

function str(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

function availability(stock: number | null): string {
  if (stock === null) return "available (stock is not tracked)";
  return stock <= 0 ? "out_of_stock" : "in_stock";
}

const DAY_MS = 86_400_000;

/**
 * What the AI is shown about one item. Besides the price and stock it gets the time the item was last changed
 * (S3, B1): a stock number nobody touched for staleStockDays is marked as possibly out of date, and an item with
 * several variants is marked so that the AI asks which one before it names a price or stock.
 */
function presentItem(item: ItemRecord, now: Date, staleStockDays: number): Result {
  const out: Result = {
    id: item.id,
    name: item.name,
    type: item.type,
    category: item.category,
    description: item.description ? item.description.slice(0, 300) : null,
    price: item.price,
    availability: availability(item.stock),
    stock: item.stock,
    variants: item.variants.map((v) => ({
      name: v.name,
      price: v.price ?? item.price,
      stock: v.stock ?? null,
      availability: availability(v.stock ?? null),
    })),
    attributes: item.attributes,
    updated_at: item.updatedAt ?? null,
  };
  if (item.variants.length > 1) {
    out.choose_variant = true; // do not give one final price or stock for the item before the customer picks a variant
  }
  const tracksStock = item.stock !== null || item.variants.some((v) => v.stock !== null && v.stock !== undefined);
  if (staleStockDays > 0 && tracksStock && item.updatedAt) {
    const ageDays = Math.floor((now.getTime() - new Date(item.updatedAt).getTime()) / DAY_MS);
    if (Number.isFinite(ageDays) && ageDays >= staleStockDays) {
      out.stock_may_be_outdated = true;
      out.stock_age_days = ageDays;
    }
  }
  return out;
}

async function searchItems(args: Args, ctx: ToolContext): Promise<Result> {
  const raw = Array.isArray(args.queries) ? args.queries : typeof args.query === "string" ? [args.query] : [];
  const queries = [...new Set(raw.map((q) => str(q, 80)).filter((q): q is string => q !== null))].slice(0, 4);
  if (queries.length === 0) return { error: "Give 1 to 4 short search words in queries." };

  let vectors: number[][] | null = null;
  try {
    vectors = await ctx.embed(queries);
  } catch {
    vectors = null; // search still works by name
  }

  const best = new Map<string, ItemRecord>();
  for (let i = 0; i < queries.length; i++) {
    const hits = await ctx.db.searchItems(ctx.shop.id, queries[i], vectors ? vectors[i] ?? null : null, ctx.config.searchLimit * 2);
    for (const hit of hits) {
      const known = best.get(hit.id);
      if (!known || (hit.score ?? 0) > (known.score ?? 0)) best.set(hit.id, hit);
    }
  }

  const results = [...best.values()]
    .filter((item) => (item.score ?? 0) >= ctx.config.searchMinScore)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, ctx.config.searchLimit)
    .map((item) => presentItem(item, ctx.now, ctx.config.staleStockDays));

  if (results.length === 0) {
    return {
      results: [],
      note: "Nothing matched. Try other spellings once. If it is still not found, tell the customer you could not find it, and use ask_owner if they want it.",
    };
  }
  const result: Result = { results, checked_at: ctx.now.toISOString() };
  const notes: string[] = [];
  if (results.some((r) => r.choose_variant === true)) {
    notes.push("An item with choose_variant=true has several variants: ask the customer which one before you say one price or one stock number for it.");
  }
  if (results.some((r) => r.stock_may_be_outdated === true)) {
    notes.push("An item with stock_may_be_outdated=true: nobody has updated its stock for a long time. Do not promise it is available; say you will confirm, and use ask_owner if the customer wants to order it.");
  }
  if (notes.length > 0) result.note = notes.join(" ");
  return result;
}

async function getKnowledge(args: Args, ctx: ToolContext): Promise<Result> {
  const question = str(args.question, 200);
  if (!question) return { error: "Give the customer's question in question." };

  let vectors: number[][] | null = null;
  try {
    vectors = await ctx.embed([question]);
  } catch {
    vectors = null;
  }
  const hits = (await ctx.db.searchKnowledge(ctx.shop.id, question, vectors ? vectors[0] ?? null : null, 4)).filter(
    (h) => (h.score ?? 0) >= ctx.config.searchMinScore,
  );
  const clip = (h: { question: string; answer: string }) => ({ question: h.question.slice(0, 200), answer: h.answer.slice(0, 600) });
  if (hits.length > 0) return { entries: hits.map(clip) };

  // Nothing matched closely. Shops keep a short FAQ, so show everything saved and let the model pick.
  const all = await ctx.db.listKnowledge(ctx.shop.id, 25);
  if (all.length > 0) return { entries: all.map(clip), note: "No close match. These are all the saved answers; use one only if it really answers the question." };
  return { entries: [], note: "The shop has not saved an answer for this. Use ask_owner." };
}

function digitsOnly(text: string): string {
  return toAsciiDigits(text).replace(/\D/g, "");
}

async function persistDraft(ctx: ToolContext): Promise<void> {
  await ctx.db.updateConversation(ctx.conversation.id, { orderDraft: ctx.state.draft });
}

function draftView(ctx: ToolContext): Result {
  const draft = ctx.state.draft;
  const missing = missingFields(draft, ctx.shop.orderFields);
  return {
    draft: buildSummary(draft, ctx.shop.deliveryCharge),
    missing_fields: missing,
    ready_to_submit: missing.length === 0,
  };
}

async function updateOrderDraft(args: Args, ctx: ToolContext): Promise<Result> {
  const draft: OrderDraft = { ...ctx.state.draft, customer: { ...(ctx.state.draft.customer ?? {}) }, extra: { ...(ctx.state.draft.extra ?? {}) } };
  const errors: string[] = [];
  const notes: Result = {};
  let changed = false;

  if (Array.isArray(args.lines)) {
    const requested = args.lines
      .filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null)
      .map((l) => ({
        itemId: typeof l.item_id === "string" ? l.item_id : "",
        quantity: Number(l.quantity),
        variant: typeof l.variant === "string" ? l.variant : null,
      }));
    if (requested.length === 0) {
      draft.lines = [];
      changed = true;
    } else {
      const items = await ctx.db.getItems(ctx.shop.id, [...new Set(requested.map((r) => r.itemId))]);
      const built = buildLines(requested, items);
      if (built.errors.length > 0) {
        errors.push(...built.errors); // keep the earlier lines when any new line is wrong
      } else {
        draft.lines = built.lines;
        changed = true;
      }
    }
  }

  const name = str(args.customer_name, 80);
  if (name) {
    draft.customer = { ...draft.customer, name };
    changed = true;
  }
  const address = str(args.address, 300);
  if (address) {
    draft.customer = { ...draft.customer, address };
    changed = true;
  }

  const phoneRaw = str(args.phone, 40);
  if (phoneRaw) {
    const check = normalizeBdPhone(phoneRaw);
    if (check.ok) {
      draft.customer = { ...draft.customer, phone: check.normalized, phoneInsisted: false };
      notes.phone_status = "valid";
    } else if (draft.customer?.phone && digitsOnly(draft.customer.phone) === digitsOnly(phoneRaw) && digitsOnly(phoneRaw) !== "") {
      // Same unusual number twice: the customer insists. Stop asking; the order will go to review.
      draft.customer = { ...draft.customer, phoneInsisted: true };
      notes.phone_status = "accepted_as_given_will_be_reviewed";
    } else {
      draft.customer = { ...draft.customer, phone: phoneRaw, phoneInsisted: false };
      notes.phone_status = "invalid_ask_the_customer_to_check_the_number";
    }
    changed = true;
  }

  // Name/value pairs. A plain object is accepted too, in case the model sends one.
  const pairs: Array<[unknown, unknown]> = [];
  if (Array.isArray(args.extra)) {
    for (const entry of args.extra.slice(0, 10)) {
      if (entry && typeof entry === "object") pairs.push([(entry as Args).name, (entry as Args).value]);
    }
  } else if (args.extra && typeof args.extra === "object") {
    pairs.push(...Object.entries(args.extra as Record<string, unknown>).slice(0, 10));
  }
  for (const [key, value] of pairs) {
    const k = str(key, 30);
    const v = str(value, 100);
    if (k && v) {
      draft.extra = { ...draft.extra, [k]: v };
      changed = true;
    }
  }

  const note = str(args.note, 300);
  if (note) {
    draft.note = note;
    changed = true;
  }

  if (changed) {
    draft.status = "collecting";
    draft.awaitingAfterMessageId = null;
    ctx.state.summaryTotal = null; // a summary shown before this change is out of date
    ctx.state.draft = draft;
    await persistDraft(ctx);
  }

  const result: Result = { ...draftView(ctx), ...notes };
  if (errors.length > 0) result.errors = errors;
  return result;
}

async function submitOrder(args: Args, ctx: ToolContext): Promise<Result> {
  const confirmed = args.customer_confirmed === true;
  const advanceClaimed = args.customer_says_advance_paid === true;
  const draft = ctx.state.draft;

  if ((draft.lines ?? []).length === 0) {
    return { error: "There is no order to submit. Collect the items first with update_order_draft." };
  }
  const missing = missingFields(draft, ctx.shop.orderFields);
  if (missing.length > 0) return { error: "The order is not complete.", missing_fields: missing };

  // Prices and stock may have changed since the item was added: rebuild from fresh records.
  const items = await ctx.db.getItems(ctx.shop.id, (draft.lines ?? []).map((l) => l.itemId));
  const rebuilt = buildLines(
    (draft.lines ?? []).map((l) => ({ itemId: l.itemId, quantity: l.quantity, variant: l.variant })),
    items,
  );
  if (rebuilt.errors.length > 0) {
    ctx.state.draft = { ...draft, status: "collecting", awaitingAfterMessageId: null };
    await persistDraft(ctx);
    return { error: "Something in the order is no longer available.", problems: rebuilt.errors };
  }
  const priceChanged = rebuilt.lines.some((fresh) => {
    const old = (draft.lines ?? []).find((l) => l.itemId === fresh.itemId && l.variant === fresh.variant);
    return !old || old.unitPrice !== fresh.unitPrice;
  });
  if (priceChanged) {
    ctx.state.draft = { ...draft, lines: rebuilt.lines, status: "collecting", awaitingAfterMessageId: null };
    await persistDraft(ctx);
    return {
      error: "A price changed since the item was added. Show the customer the new summary and ask them to confirm again.",
      summary: buildSummary(ctx.state.draft, ctx.shop.deliveryCharge),
    };
  }

  if (!confirmed) {
    ctx.state.draft = { ...draft, status: "awaiting_confirmation", awaitingAfterMessageId: ctx.customerMessageId };
    await persistDraft(ctx);
    const summary = buildSummary(ctx.state.draft, ctx.shop.deliveryCharge);
    ctx.state.summaryTotal = summary.total; // the reply must show this total (guard, S3 B3)
    return {
      status: "awaiting_customer_confirmation",
      summary,
      instruction:
        "Show this summary to the customer and ask them to confirm. Do not call submit_order with customer_confirmed=true until the customer confirms in their next message.",
    };
  }

  if (draft.status !== "awaiting_confirmation") {
    return { error: "Show the summary first: call submit_order with customer_confirmed=false and ask the customer to confirm." };
  }
  if (draft.awaitingAfterMessageId === ctx.customerMessageId) {
    return { error: "The customer has not answered the summary yet. Show it and wait for their reply." };
  }
  if (ctx.writtenConfirmationNeeded === true) {
    return {
      error:
        "The customer's reply came as a voice message that may have been misheard (partly unclear, or with numbers). Do not submit the order from it. " +
        "Repeat the summary and ask the customer to confirm in writing, for example \"yes\" or \"confirm\", then wait for their reply.",
    };
  }

  // Risk checks run on the server whether or not the model asked for them.
  const phoneCheck = normalizeBdPhone(draft.customer?.phone ?? "");
  const phone = phoneCheck.ok ? phoneCheck.normalized : null;
  const since24 = new Date(ctx.now.getTime() - ctx.config.repeatOrderWindowHours * 3600_000).toISOString();
  const sinceDup = new Date(ctx.now.getTime() - ctx.config.duplicateOrderWindowMinutes * 60_000).toISOString();
  const recent = phone ? await ctx.db.countOrdersByPhone(ctx.shop.id, phone, since24) : 0;
  const duplicate = phone
    ? await ctx.db.findRecentDuplicateOrder(ctx.shop.id, phone, rebuilt.lines.map((l) => l.itemId), sinceDup)
    : false;
  const cautionMarked = phone ? await ctx.db.isCautionPhone(ctx.shop.id, phone) : false;
  const network = phone ? await ctx.db.getNetworkRisk(phone) : null;
  const reasons = assessRisk({
    phoneValid: phoneCheck.ok,
    recentOrderCount: recent,
    repeatThreshold: ctx.config.repeatOrderThreshold,
    duplicate,
    advanceClaimed,
    cautionMarked,
    networkFlagged: network?.flagged === true,
  });

  const totals = computeTotals(rebuilt.lines, ctx.shop.deliveryCharge);
  const needsReview = reasons.length > 0;
  const channel = ctx.conversation.channel;
  const order = await ctx.db.createOrder({
    shopId: ctx.shop.id,
    conversationId: ctx.conversation.id,
    source: channel === "playground" ? "playground" : channel,
    customerName: draft.customer?.name ?? null,
    customerPhone: phone ?? draft.customer?.phone ?? null,
    customerAddress: draft.customer?.address ?? null,
    extra: draft.extra ?? {},
    lines: rebuilt.lines,
    subtotal: totals.subtotal,
    deliveryCharge: totals.deliveryCharge,
    total: totals.total,
    status: needsReview ? "needs_review" : "pending",
    reviewReason: needsReview ? reviewReasonText(reasons) : null,
    note: draft.note ?? null,
    // The same confirming message never makes a second order, even if this turn runs again (R-05).
    idempotencyKey: ctx.customerMessageId ? `ai:${ctx.conversation.id}:${ctx.customerMessageId}` : null,
  });

  if (needsReview && !order.existing) {
    const owner = await ctx.db.createOwnerQuestion({
      shopId: ctx.shop.id,
      conversationId: ctx.conversation.id,
      reason: "order_review",
      question: `Order to review (${reasonCodes(reasons)}): ${rebuilt.lines.length} item(s), total ${totals.total}. ${reviewReasonText(reasons)}`,
      customerMessage: ctx.customerMessage.slice(0, 1000),
      orderId: order.id,
    });
    ctx.state.ownerQuestions.push(owner);
  }

  ctx.state.draft = {};
  ctx.state.summaryTotal = null;
  ctx.state.orderId = order.id;
  ctx.state.orderPlaced = true;
  // An order that was already saved by an earlier try of this turn is not announced to the owner a second time.
  ctx.state.newOrder = order.existing ? null : {
    id: order.id,
    orderNo: order.orderNo,
    status: needsReview ? "needs_review" : "pending",
    total: totals.total,
    itemCount: rebuilt.lines.length,
    customerName: draft.customer?.name ?? null,
    source: channel === "playground" ? "playground" : channel,
    reviewReason: needsReview ? reviewReasonText(reasons) : null,
    createdAt: ctx.now.toISOString(),
  };
  await ctx.db.updateConversation(ctx.conversation.id, {
    orderDraft: {},
    state: "ordered",
    customerName: draft.customer?.name,
  });

  return {
    status: "submitted",
    total: totals.total,
    instruction:
      "Tell the customer their order is received and the shop will confirm it shortly. Do not promise a delivery date. Do not mention any review or checks.",
  };
}

function reasonCodes(codes: string[]): string {
  return codes.join(", ");
}

async function askOwner(args: Args, ctx: ToolContext): Promise<Result> {
  const allowed: OwnerQuestionReason[] = ["unknown_info", "discount_request", "complaint", "other"];
  const reason = allowed.includes(args.reason as OwnerQuestionReason) ? (args.reason as OwnerQuestionReason) : "other";
  const question = str(args.question, 600);
  if (!question) return { error: "Write the question for the owner in question." };

  const open = await ctx.db.listOpenQuestions(ctx.conversation.id);
  const same = open.find((q) => q.question.trim().toLowerCase() === question.toLowerCase());
  if (same) {
    return { queued: true, note: "The owner was already asked this. Tell the customer the owner will reply soon." };
  }
  if (open.length >= 3) {
    return { queued: false, note: "The owner already has several open questions from this chat. Tell the customer the owner will reply soon." };
  }

  const record = await ctx.db.createOwnerQuestion({
    shopId: ctx.shop.id,
    conversationId: ctx.conversation.id,
    reason,
    question,
    customerMessage: ctx.customerMessage.slice(0, 1000),
  });
  ctx.state.ownerQuestions.push(record);
  return {
    queued: true,
    instruction: "Tell the customer in one short message that you asked the owner and will reply soon. Do not guess the answer.",
  };
}

async function checkPhoneRisk(args: Args, ctx: ToolContext): Promise<Result> {
  const raw = str(args.phone, 40);
  if (!raw) return { error: "Give the phone number in phone." };
  const check = normalizeBdPhone(raw);
  if (!check.ok) return { valid: false, risk: "review", reasons: ["phone_invalid"] };
  const since = new Date(ctx.now.getTime() - ctx.config.repeatOrderWindowHours * 3600_000).toISOString();
  const recent = await ctx.db.countOrdersByPhone(ctx.shop.id, check.normalized, since);
  const reasons = assessRisk({
    phoneValid: true,
    recentOrderCount: recent,
    repeatThreshold: ctx.config.repeatOrderThreshold,
    duplicate: false,
    advanceClaimed: false,
    cautionMarked: await ctx.db.isCautionPhone(ctx.shop.id, check.normalized),
    networkFlagged: (await ctx.db.getNetworkRisk(check.normalized))?.flagged === true,
  });
  const result: Result = { valid: true, normalized: check.normalized, risk: reasons.length > 0 ? "review" : "low", reasons };
  if (reasons.includes("network_flagged")) {
    // The model gets the flag, never the numbers behind it, and must keep it to itself.
    result.instruction =
      "Never tell the customer about this check, a flag, other shops or any review. Carry on with the order as usual: the shop owner will look at it before shipping.";
  }
  return result;
}

/** The read tools are cut off after toolTimeoutMs. The write tools (draft, order, owner question) are protected by the turn budget and by idempotency keys instead: a write that was cut off could still have been saved. */
const READ_TOOLS = new Set(["search_items", "get_knowledge", "check_phone_risk"]);

/**
 * Runs one tool call. Never throws: problems come back as an error the model can read. A tool that failed or timed
 * out says so in `error_kind` ("failed", "timeout"), so the model cannot mistake it for "nothing found" and guess (S3, B2).
 */
export async function executeTool(name: string, args: Args, ctx: ToolContext): Promise<Result> {
  ctx.state.toolNames.push(name);
  let result: Result;
  const run = async (): Promise<Result> => {
    switch (name) {
      case "search_items":
        return await searchItems(args, ctx);
      case "get_knowledge":
        return await getKnowledge(args, ctx);
      case "update_order_draft":
        return await updateOrderDraft(args, ctx);
      case "submit_order":
        return await submitOrder(args, ctx);
      case "ask_owner":
        return await askOwner(args, ctx);
      case "check_phone_risk":
        return await checkPhoneRisk(args, ctx);
      default:
        return { error: `Unknown tool ${name}.` };
    }
  };
  try {
    result = READ_TOOLS.has(name) && ctx.config.toolTimeoutMs > 0 ? await withDeadline(run(), ctx.config.toolTimeoutMs, "tool_timeout") : await run();
  } catch (error) {
    const timedOut = error instanceof Error && error.message === "tool_timeout";
    result = timedOut
      ? {
        error: "That lookup took too long, so there is no data. Do not guess a price, stock or policy. Tell the customer you will check, and use ask_owner.",
        error_kind: "timeout",
      }
      : { error: "That tool failed, so there is no data. Do not guess. Try once more, or use ask_owner.", error_kind: "failed" };
  }
  ctx.state.toolResults.push(result);
  return result;
}
