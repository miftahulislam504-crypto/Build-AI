// Creates embeddings for items and knowledge entries that are marked "pending".
//
// Called two ways:
//  - by the app (signed-in owner) right after saving: only that shop's rows are processed;
//  - by the database cron (service role key): all shops.
//
// Without EMBEDDING_API_KEY nothing is embedded and rows stay "pending"; search still works
// by name. See docs/API.md, section "Embeddings".
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  buildItemText,
  buildKnowledgeText,
  chunk,
  configFromEnv,
  embedTexts,
  toPgVector,
} from "../_shared/embedding.ts";

const BATCH = 20;
const MAX_ATTEMPTS = 5;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

type Table = "items" | "knowledge";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "Server is not configured." });

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // Who is calling? The service role key means "all shops"; a user token means "their shop".
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  let shopId: string | null = null;
  if (token !== serviceKey) {
    const { data: userData, error: userError } = await db.auth.getUser(token);
    if (userError || !userData.user) return json(401, { error: "Sign in first." });
    const { data: shop } = await db
      .from("shops")
      .select("id")
      .eq("owner_id", userData.user.id)
      .maybeSingle();
    if (!shop) return json(200, { configured: true, processed: 0, note: "No shop yet." });
    shopId = shop.id;
  }

  const config = configFromEnv((name) => Deno.env.get(name));
  if (!config) {
    return json(200, {
      configured: false,
      processed: 0,
      note: "EMBEDDING_API_KEY is not set. Items stay pending; name search still works.",
    });
  }

  const totals = { processed: 0, failed: 0, retried: 0 };

  for (const table of ["items", "knowledge"] as Table[]) {
    const columns = table === "items"
      ? "id, name, type, category, description, attributes, variants, updated_at, embedding_attempts"
      : "id, question, answer, updated_at, embedding_attempts";

    let query = db
      .from(table)
      .select(columns)
      .eq("embedding_status", "pending")
      .order("updated_at", { ascending: true })
      .limit(100);
    if (shopId) query = query.eq("shop_id", shopId);

    const { data: rows, error } = await query;
    if (error || !rows) continue;

    for (const group of chunk(rows as unknown as Record<string, unknown>[], BATCH)) {
      const texts = group.map((row) =>
        table === "items"
          ? buildItemText(row as never)
          : buildKnowledgeText(row as never)
      );

      let vectors: number[][];
      try {
        vectors = await embedTexts(texts, config, (u, init) => fetch(u, init));
      } catch (_error) {
        // Provider problem: count an attempt for each row, give up after MAX_ATTEMPTS.
        for (const row of group) {
          const attempts = Number(row.embedding_attempts ?? 0) + 1;
          const failed = attempts >= MAX_ATTEMPTS;
          await db
            .from(table)
            .update({
              embedding_attempts: attempts,
              embedding_status: failed ? "failed" : "pending",
            })
            .eq("id", row.id as string)
            .eq("updated_at", row.updated_at as string);
          if (failed) totals.failed++;
          else totals.retried++;
        }
        continue;
      }

      for (let i = 0; i < group.length; i++) {
        const row = group[i];
        // Only write if the row was not edited while we were embedding it.
        const { data: updated } = await db
          .from(table)
          .update({
            embedding: toPgVector(vectors[i]),
            embedding_status: "ready",
            embedding_attempts: 0,
            embedded_at: new Date().toISOString(),
          })
          .eq("id", row.id as string)
          .eq("updated_at", row.updated_at as string)
          .select("id");
        if (updated && updated.length > 0) totals.processed++;
      }
    }
  }

  return json(200, { configured: true, ...totals });
});
