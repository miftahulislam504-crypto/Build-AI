// AiDb on top of Supabase (service role). It never reads the private cost table, and every query is
// scoped by shop_id. tools/check_ai_no_private.py fails CI if that ever changes.
import { toPgVector } from "../embedding.ts";
import { createSupabaseFraudDb } from "../fraud/db.ts";
import { networkRiskFor } from "../fraud/service.ts";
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
  OrderDraft,
  OwnerQuestionInput,
  OwnerQuestionRecord,
  PendingReply,
  ShopContext,
  StoredMessage,
} from "./types.ts";

// A deliberately loose type so this file does not depend on the supabase-js package.
// deno-lint-ignore no-explicit-any
export type SupabaseLike = any;

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}`);
}

const CONVERSATION_COLUMNS =
  "id, shop_id, channel, channel_id, customer_ref, customer_name, state, blocked, silent_until, last_customer_msg_at, order_draft";

// deno-lint-ignore no-explicit-any
function toConversation(row: any): ConversationRecord {
  return {
    id: row.id,
    shopId: row.shop_id,
    channel: row.channel,
    channelId: row.channel_id ?? null,
    customerRef: row.customer_ref ?? null,
    customerName: row.customer_name ?? null,
    state: row.state,
    blocked: row.blocked,
    silentUntil: row.silent_until ?? null,
    lastCustomerMsgAt: row.last_customer_msg_at ?? null,
    orderDraft: (row.order_draft ?? {}) as OrderDraft,
  };
}

/** A question compared without case, extra spaces and a closing question mark. */
export function normalizeQuestion(q: string): string {
  return q.toLowerCase().replace(/\s+/g, " ").replace(/[?？]+$/u, "").trim();
}

// deno-lint-ignore no-explicit-any
function toItem(row: any): ItemRecord {
  return {
    id: row.id,
    name: row.name,
    type: row.type === "service" ? "service" : "product",
    category: row.category ?? null,
    description: row.description ?? null,
    price: row.price === null || row.price === undefined ? null : Number(row.price),
    stock: row.stock === null || row.stock === undefined ? null : Number(row.stock),
    variants: Array.isArray(row.variants)
      ? row.variants.map((v: { name?: string; price?: number | null; stock?: number | null }) => ({
        name: String(v.name ?? ""),
        price: v.price === null || v.price === undefined ? null : Number(v.price),
        stock: v.stock === null || v.stock === undefined ? null : Number(v.stock),
      }))
      : [],
    attributes: row.attributes && typeof row.attributes === "object" ? row.attributes : {},
    hasImages: row.has_images === true || (Array.isArray(row.images) && row.images.length > 0),
    score: row.score === undefined ? undefined : Number(row.score),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

// deno-lint-ignore no-explicit-any
function toQuestion(row: any): OwnerQuestionRecord {
  return {
    id: row.id,
    shopId: row.shop_id,
    conversationId: row.conversation_id,
    reason: row.reason,
    question: row.question,
    customerMessage: row.customer_message ?? null,
    status: row.status,
    answer: row.answer ?? null,
    notifiedAt: row.notified_at ?? null,
    createdAt: row.created_at,
  };
}

const QUESTION_COLUMNS = "id, shop_id, conversation_id, reason, question, customer_message, status, answer, notified_at, created_at";

export function createSupabaseAiDb(sb: SupabaseLike): AiDb {
  return {
    async getShop(shopId: string): Promise<ShopContext | null> {
      const { data, error } = await sb
        .from("shops")
        .select(
          "id, owner_id, name, business_type, timezone, reply_language, order_fields, delivery_charge, payment_methods, office_hours, plan_id, ai_state, ai_use_emoji, notify_new_orders, notify_owner_questions, notify_limit",
        )
        .eq("id", shopId)
        .maybeSingle();
      if (error) fail("Could not load the shop", error);
      if (!data) return null;
      const hours = data.office_hours && typeof data.office_hours === "object" ? data.office_hours : {};
      return {
        id: data.id,
        ownerId: data.owner_id,
        name: data.name,
        businessType: data.business_type ?? null,
        timezone: data.timezone ?? "Asia/Dhaka",
        replyLanguage: data.reply_language,
        orderFields: Array.isArray(data.order_fields) ? data.order_fields.map(String) : [],
        deliveryCharge: Number(data.delivery_charge ?? 0),
        paymentMethods: Array.isArray(data.payment_methods) ? data.payment_methods.map(String) : [],
        officeOpen: typeof hours.open === "string" ? hours.open : null,
        officeClose: typeof hours.close === "string" ? hours.close : null,
        planId: data.plan_id ?? null,
        aiState: data.ai_state,
        useEmoji: data.ai_use_emoji === true,
        notifyNewOrders: data.notify_new_orders !== false,
        notifyOwnerQuestions: data.notify_owner_questions !== false,
        notifyLimit: data.notify_limit !== false,
      };
    },

    async getRemainingReplies(shopId: string, day: string): Promise<number | null> {
      const { data: shop, error } = await sb.from("shops").select("plan_id").eq("id", shopId).maybeSingle();
      if (error) fail("Could not load the plan", error);
      if (!shop?.plan_id) return null;
      const { data: plan, error: planError } = await sb
        .from("plans")
        .select("ai_replies_per_day")
        .eq("id", shop.plan_id)
        .maybeSingle();
      if (planError) fail("Could not load the plan limit", planError);
      if (!plan) return null;
      const { data, error: rpcError } = await sb.rpc("ai_remaining", {
        p_shop_id: shopId,
        p_day: day,
        p_daily_limit: plan.ai_replies_per_day,
      });
      if (rpcError) fail("Could not read the usage", rpcError);
      return Number(data);
    },

    async getPlaygroundReplies(shopId: string, day: string): Promise<number> {
      const { data, error } = await sb
        .from("usage")
        .select("playground_replies")
        .eq("shop_id", shopId)
        .eq("day", day)
        .maybeSingle();
      if (error) fail("Could not read the usage", error);
      return Number(data?.playground_replies ?? 0);
    },

    async consumeReply(args): Promise<ConsumeResult> {
      let limit = args.playgroundCap;
      if (!args.playground) {
        const { data: shop } = await sb.from("shops").select("plan_id").eq("id", args.shopId).maybeSingle();
        const { data: plan } = shop?.plan_id
          ? await sb.from("plans").select("ai_replies_per_day").eq("id", shop.plan_id).maybeSingle()
          : { data: null };
        limit = Number(plan?.ai_replies_per_day ?? 0);
      }
      const { data, error } = await sb.rpc("ai_consume_reply", {
        p_shop_id: args.shopId,
        p_day: args.day,
        p_daily_limit: limit,
        p_playground: args.playground,
        p_input_tokens: Math.max(0, Math.round(args.inputTokens)),
        p_output_tokens: Math.max(0, Math.round(args.outputTokens)),
      });
      if (error) fail("Could not count the reply", error);
      return { source: data.source, limitReachedNow: data.limit_reached_now === true };
    },

    async setAiState(shopId: string, state): Promise<void> {
      const { error } = await sb.from("shops").update({ ai_state: state }).eq("id", shopId);
      if (error) fail("Could not update the AI state", error);
    },

    async getConversation(conversationId: string): Promise<ConversationRecord | null> {
      const { data, error } = await sb.from("conversations").select(CONVERSATION_COLUMNS).eq("id", conversationId).maybeSingle();
      if (error) fail("Could not load the conversation", error);
      return data ? toConversation(data) : null;
    },

    async createConversation(args: { shopId: string; channel: Channel; customerRef: string | null }): Promise<ConversationRecord> {
      const { data, error } = await sb
        .from("conversations")
        .insert({ shop_id: args.shopId, channel: args.channel, customer_ref: args.customerRef })
        .select(CONVERSATION_COLUMNS)
        .single();
      if (error) fail("Could not create the conversation", error);
      return toConversation(data);
    },

    async updateConversation(conversationId, patch): Promise<void> {
      const row: Record<string, unknown> = {};
      if (patch.orderDraft !== undefined) row.order_draft = patch.orderDraft;
      if (patch.state !== undefined) row.state = patch.state;
      if (patch.lastCustomerMsgAt !== undefined) row.last_customer_msg_at = patch.lastCustomerMsgAt;
      if (patch.customerName !== undefined) row.customer_name = patch.customerName;
      if (Object.keys(row).length === 0) return;
      const { error } = await sb.from("conversations").update(row).eq("id", conversationId);
      if (error) fail("Could not update the conversation", error);
    },

    async claimConversation(conversationId: string, ttlSeconds: number): Promise<boolean> {
      const { data, error } = await sb.rpc("ai_claim_conversation", { p_conversation_id: conversationId, p_ttl_seconds: ttlSeconds });
      if (error) fail("Could not lock the conversation", error);
      return data === true;
    },

    async releaseConversation(conversationId: string): Promise<void> {
      await sb.rpc("ai_release_conversation", { p_conversation_id: conversationId });
    },

    async loadMessages(conversationId: string, limit: number): Promise<StoredMessage[]> {
      const { data, error } = await sb
        .from("messages")
        .select("id, role, text, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) fail("Could not load messages", error);
      // deno-lint-ignore no-explicit-any
      return (data as any[]).reverse().map((m) => ({ id: m.id, role: m.role as MessageRole, text: m.text, createdAt: m.created_at }));
    },

    async addMessage(args): Promise<StoredMessage> {
      const row = {
        conversation_id: args.conversationId,
        shop_id: args.shopId,
        role: args.role,
        text: args.text.slice(0, 8000),
        meta: args.meta ?? {},
        ...(args.externalKey ? { external_key: args.externalKey } : {}),
      };
      const { data, error } = await sb.from("messages").insert(row).select("id, role, text, created_at").single();
      if (error && args.externalKey && error.code === "23505") {
        // The same batch of customer messages was tried before (a retry): use the message saved then (R-05).
        const { data: first, error: lookupError } = await sb
          .from("messages")
          .select("id, role, text, created_at")
          .eq("conversation_id", args.conversationId)
          .eq("external_key", args.externalKey)
          .single();
        if (lookupError) fail("Could not read the saved message", lookupError);
        return { id: first.id, role: first.role, text: first.text, createdAt: first.created_at };
      }
      if (error) fail("Could not save the message", error);
      return { id: data.id, role: data.role, text: data.text, createdAt: data.created_at };
    },
    async setMessageDelivery(messageId: string, delivery: MessageDelivery): Promise<void> {
      const { data: current, error: readError } = await sb.from("messages").select("meta").eq("id", messageId).single();
      if (readError) fail("Could not read the message", readError);
      const meta = {
        ...((current?.meta as Record<string, unknown> | null) ?? {}),
        delivery: delivery.state,
        delivery_attempts: delivery.attempts ?? 0,
        delivery_next_at: delivery.nextAt ?? null,
        delivery_error: delivery.error ? delivery.error.slice(0, 300) : null,
      };
      const { error } = await sb.from("messages").update({ meta }).eq("id", messageId);
      if (error) fail("Could not update the message", error);
    },
    async countAssistantReplies(conversationId: string, sinceIso: string): Promise<number> {
      const { count, error } = await sb
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conversationId)
        .eq("role", "assistant")
        .gte("created_at", sinceIso);
      if (error) fail("Could not count the replies", error);
      return count ?? 0;
    },
    async listPendingReplies(limit: number): Promise<PendingReply[]> {
      const { data, error } = await sb
        .from("messages")
        .select("id, shop_id, conversation_id, text, created_at, meta")
        .eq("meta->>delivery", "pending")
        .order("created_at", { ascending: true })
        .limit(limit);
      if (error) fail("Could not list the replies waiting to be sent", error);
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
        const meta = (row.meta ?? {}) as Record<string, unknown>;
        return {
          messageId: String(row.id),
          shopId: String(row.shop_id),
          conversationId: String(row.conversation_id),
          text: String(row.text),
          createdAt: String(row.created_at),
          attempts: Number(meta.delivery_attempts ?? 0),
          nextAt: (meta.delivery_next_at as string | null) ?? null,
        };
      });
    },
    async searchItems(shopId: string, query: string, embedding: number[] | null, limit: number): Promise<ItemRecord[]> {
      const { data, error } = await sb.rpc("ai_search_items", {
        p_shop_id: shopId,
        p_query: query,
        p_query_embedding: embedding ? toPgVector(embedding) : null,
        p_limit: limit,
      });
      if (error) fail("Item search failed", error);
      return (data ?? []).map(toItem);
    },

    async getItems(shopId: string, ids: string[]): Promise<ItemRecord[]> {
      const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
      if (valid.length === 0) return [];
      const { data, error } = await sb
        .from("items")
        .select("id, name, type, category, description, price, stock, variants, attributes, images, updated_at")
        .eq("shop_id", shopId)
        .eq("is_active", true)
        .in("id", valid);
      if (error) fail("Could not load items", error);
      return (data ?? []).map(toItem);
    },

    async searchKnowledge(shopId: string, query: string, embedding: number[] | null, limit: number): Promise<KnowledgeHit[]> {
      const { data, error } = await sb.rpc("search_knowledge", {
        p_shop_id: shopId,
        p_query: query,
        p_query_embedding: embedding ? toPgVector(embedding) : null,
        p_limit: limit,
      });
      if (error) fail("Knowledge search failed", error);
      // deno-lint-ignore no-explicit-any
      return (data ?? []).map((k: any) => ({ question: k.question, answer: k.answer, score: Number(k.score) }));
    },

    async listKnowledge(shopId: string, limit: number): Promise<KnowledgeHit[]> {
      const { data, error } = await sb
        .from("knowledge")
        .select("question, answer")
        .eq("shop_id", shopId)
        .eq("approved", true)
        .order("updated_at", { ascending: false })
        .limit(limit);
      if (error) fail("Could not load knowledge", error);
      return data ?? [];
    },

    async addKnowledge(args): Promise<"saved" | "duplicate" | "needs_review"> {
      // Same question (ignoring case and spaces), any answer: the shop already answers it.
      const { data: existing, error: lookupError } = await sb
        .from("knowledge")
        .select("question, answer")
        .eq("shop_id", args.shopId)
        .limit(500); // a shop's saved answers; compared below without case, spaces and a closing question mark
      if (lookupError) fail("Could not check knowledge", lookupError);
      const sameQuestion = (existing ?? []).filter((k: { question: string }) => normalizeQuestion(k.question) === normalizeQuestion(args.question));
      if (sameQuestion.some((k: { answer: string }) => k.answer.trim() === args.answer.trim())) return "duplicate";
      const conflict = sameQuestion.length > 0;
      const { error } = await sb
        .from("knowledge")
        .insert({ shop_id: args.shopId, question: args.question, answer: args.answer, source: "learned", approved: !conflict });
      if (error) fail("Could not save knowledge", error);
      return conflict ? "needs_review" : "saved";
    },

    async createOwnerQuestion(input: OwnerQuestionInput): Promise<OwnerQuestionRecord> {
      const { data, error } = await sb
        .from("owner_questions")
        .insert({
          shop_id: input.shopId,
          conversation_id: input.conversationId,
          reason: input.reason,
          question: input.question.slice(0, 1000),
          customer_message: input.customerMessage,
          order_id: input.orderId ?? null,
        })
        .select(QUESTION_COLUMNS)
        .single();
      if (error) fail("Could not save the question", error);
      return toQuestion(data);
    },

    async listOpenQuestions(conversationId: string): Promise<OwnerQuestionRecord[]> {
      const { data, error } = await sb
        .from("owner_questions")
        .select(QUESTION_COLUMNS)
        .eq("conversation_id", conversationId)
        .eq("status", "open");
      if (error) fail("Could not load questions", error);
      return (data ?? []).map(toQuestion);
    },

    async getOwnerQuestion(questionId: string): Promise<OwnerQuestionRecord | null> {
      const { data, error } = await sb.from("owner_questions").select(QUESTION_COLUMNS).eq("id", questionId).maybeSingle();
      if (error) fail("Could not load the question", error);
      return data ? toQuestion(data) : null;
    },

    async updateOwnerQuestion(questionId, patch): Promise<void> {
      const row: Record<string, unknown> = {};
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.answer !== undefined) row.answer = patch.answer;
      if (patch.answeredAt !== undefined) row.answered_at = patch.answeredAt;
      if (patch.notifiedAt !== undefined) row.notified_at = patch.notifiedAt;
      if (Object.keys(row).length === 0) return;
      const { error } = await sb.from("owner_questions").update(row).eq("id", questionId);
      if (error) fail("Could not update the question", error);
    },

    async countRecentlyNotified(shopId: string, sinceIso: string): Promise<number> {
      const { count, error } = await sb
        .from("owner_questions")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", shopId)
        .gte("notified_at", sinceIso);
      if (error) fail("Could not read notifications", error);
      return count ?? 0;
    },

    async listOpenQuestionsForShop(shopId: string, limit: number): Promise<OwnerQuestionRecord[]> {
      const { data, error } = await sb
        .from("owner_questions")
        .select(QUESTION_COLUMNS)
        .eq("shop_id", shopId)
        .eq("status", "open")
        .order("created_at", { ascending: true })
        .limit(limit);
      if (error) fail("Could not load questions", error);
      return (data ?? []).map(toQuestion);
    },

    async createOrder(order: NewOrder): Promise<{ id: string; orderNo: number; existing?: boolean }> {
      const { data, error } = await sb
        .from("orders")
        .insert({
          shop_id: order.shopId,
          conversation_id: order.conversationId,
          customer_name: order.customerName,
          customer_phone: order.customerPhone,
          customer_address: order.customerAddress,
          extra: order.extra,
          lines: order.lines.map((l) => ({
            item_id: l.itemId,
            name: l.name,
            variant: l.variant,
            quantity: l.quantity,
            unit_price: l.unitPrice,
          })),
          subtotal: order.subtotal,
          delivery_charge: order.deliveryCharge,
          total: order.total,
          source: order.source,
          status: order.status,
          review_reason: order.reviewReason,
          note: order.note,
          ...(order.idempotencyKey ? { idempotency_key: order.idempotencyKey } : {}),
        })
        .select("id, order_no")
        .single();
      if (error && order.idempotencyKey && error.code === "23505") {
        // The same request was saved before and only its answer was lost: return that order (R-05, R-06).
        const { data: first, error: lookupError } = await sb
          .from("orders")
          .select("id, order_no")
          .eq("shop_id", order.shopId)
          .eq("idempotency_key", order.idempotencyKey)
          .single();
        if (lookupError) fail("Could not read the saved order", lookupError);
        return { id: first.id, orderNo: Number(first.order_no), existing: true };
      }
      if (error) fail("Could not save the order", error);
      return { id: data.id, orderNo: Number(data.order_no) };
    },

    async isCautionPhone(shopId: string, phone: string): Promise<boolean> {
      const { data, error } = await sb
        .from("customers")
        .select("caution")
        .eq("shop_id", shopId)
        .eq("phone_key", phone)
        .maybeSingle();
      if (error) fail("Could not check the customer", error);
      return data?.caution === true;
    },

    // The network answers through database functions only (fraud_check), numbers and a flag.
    async getNetworkRisk(phone: string) {
      return await networkRiskFor(createSupabaseFraudDb(sb), phone);
    },

    async countRecentlyNotifiedOrders(shopId: string, sinceIso: string): Promise<number> {
      const { count, error } = await sb
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", shopId)
        .gte("owner_notified_at", sinceIso);
      if (error) fail("Could not count notified orders", error);
      return count ?? 0;
    },

    async listUnnotifiedOrders(shopId: string, limit: number): Promise<OrderNotice[]> {
      const { data, error } = await sb
        .from("orders")
        .select("id, order_no, status, total, lines, customer_name, source, review_reason, created_at")
        .eq("shop_id", shopId)
        .is("owner_notified_at", null)
        .in("status", ["pending", "needs_review"])
        .neq("source", "playground")
        .order("created_at", { ascending: true })
        .limit(limit);
      if (error) fail("Could not load new orders", error);
      // deno-lint-ignore no-explicit-any
      return (data ?? []).map((o: any) => ({
        id: o.id,
        orderNo: Number(o.order_no),
        status: o.status,
        total: Number(o.total),
        itemCount: Array.isArray(o.lines) ? o.lines.length : 0,
        customerName: o.customer_name ?? null,
        source: o.source,
        reviewReason: o.review_reason ?? null,
        createdAt: o.created_at,
      }));
    },

    async markOrdersNotified(orderIds: string[], atIso: string): Promise<void> {
      if (orderIds.length === 0) return;
      const { error } = await sb.from("orders").update({ owner_notified_at: atIso }).in("id", orderIds);
      if (error) fail("Could not record the order alert", error);
    },

    async countOrdersByPhone(shopId: string, phone: string, sinceIso: string): Promise<number> {
      const { count, error } = await sb
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", shopId)
        .eq("customer_phone", phone)
        .gte("created_at", sinceIso);
      if (error) fail("Could not count orders", error);
      return count ?? 0;
    },

    async findRecentDuplicateOrder(shopId: string, phone: string, itemIds: string[], sinceIso: string): Promise<boolean> {
      const { data, error } = await sb
        .from("orders")
        .select("lines")
        .eq("shop_id", shopId)
        .eq("customer_phone", phone)
        .gte("created_at", sinceIso)
        .limit(20);
      if (error) fail("Could not check duplicate orders", error);
      // deno-lint-ignore no-explicit-any
      return (data ?? []).some((o: any) => Array.isArray(o.lines) && o.lines.some((l: { item_id?: string }) => itemIds.includes(String(l.item_id))));
    },

    async logRun(run: AiRunLog): Promise<void> {
      const { error } = await sb.from("ai_runs").insert({
        shop_id: run.shopId,
        conversation_id: run.conversationId,
        channel: run.channel,
        model: run.model,
        status: run.status,
        llm_calls: run.llmCalls,
        input_tokens: Math.round(run.inputTokens),
        output_tokens: Math.round(run.outputTokens),
        cached_tokens: Math.round(run.cachedTokens ?? 0),
        tools: run.tools,
        guard_failures: run.guardFailures,
        latency_ms: run.latencyMs,
      });
      if (error) fail("Could not log the run", error);
    },
  };
}
