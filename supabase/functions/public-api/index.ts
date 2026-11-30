// Public API for a shop owner's own website or tools. Authenticated with a shop API key
// (created in the app under Inventory, API access). See docs/API.md.
//
// Base URL: https://<project-ref>.supabase.co/functions/v1/public-api
//   GET   /v1/items                list items (no cost price)
//   PUT   /v1/items                create or update items by external_id (max 200 per call)
//   PATCH /v1/items/stock          update stock and/or price by external_id
//   POST  /v1/webhooks/stock       same as PATCH /v1/items/stock, for webhooks sent by a website
import { createClient } from "npm:@supabase/supabase-js@2";
import { looksLikeApiKey, readApiKey, sha256Hex } from "../_shared/auth.ts";
import { validateStockBody, validateUpsertBody } from "../_shared/validate.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-api-key, content-type",
  "Access-Control-Allow-Methods": "GET, PUT, PATCH, POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function fail(status: number, message: string): Response {
  return json(status, { error: message });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  const url = new URL(req.url);
  // The path arrives as /public-api/v1/... (or /v1/... behind a proxy). Keep what follows "/v1".
  const marker = url.pathname.indexOf("/v1");
  const route = marker === -1 ? "" : url.pathname.slice(marker + 3).replace(/\/+$/, "");

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return fail(500, "Server is not configured.");

  const apiKey = readApiKey(req.headers);
  if (!apiKey || !looksLikeApiKey(apiKey)) {
    return fail(401, "Missing or invalid API key. Send it as Authorization: Bearer <key>.");
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const keyHash = await sha256Hex(apiKey);
  const { data: keyRow, error: keyError } = await db
    .from("shop_api_keys")
    .select("id, shop_id")
    .eq("key_hash", keyHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (keyError) return fail(500, "Could not check the API key.");
  if (!keyRow) return fail(401, "Missing or invalid API key.");

  const shopId: string = keyRow.shop_id;

  // Best effort, never blocks the request.
  db.from("shop_api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", keyRow.id)
    .then(() => {}, () => {});

  try {
    if (req.method === "GET" && route === "/items") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);
      const { data, error } = await db
        .from("items")
        .select("external_id, name, type, category, description, price, stock, is_active, source, updated_at")
        .eq("shop_id", shopId)
        .order("updated_at", { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) return fail(500, "Could not list items.");
      return json(200, { items: data, limit, offset });
    }

    if (req.method === "PUT" && route === "/items") {
      const body = await req.json().catch(() => null);
      const checked = validateUpsertBody(body);
      if (!checked.ok) return fail(400, checked.error);

      const { data, error } = await db.rpc("import_items", {
        p_shop_id: shopId,
        p_rows: checked.value,
        p_source: "api",
      });
      if (error) return fail(500, "Could not save items.");
      return json(200, data);
    }

    if (
      (req.method === "PATCH" && route === "/items/stock") ||
      (req.method === "POST" && route === "/webhooks/stock")
    ) {
      const body = await req.json().catch(() => null);
      const checked = validateStockBody(body);
      if (!checked.ok) return fail(400, checked.error);

      const { data, error } = await db.rpc("update_stock", {
        p_shop_id: shopId,
        p_updates: checked.value,
      });
      if (error) return fail(500, "Could not update stock.");
      return json(200, data);
    }

    return fail(404, "Unknown route or method.");
  } catch (_error) {
    return fail(500, "Unexpected error.");
  }
});
