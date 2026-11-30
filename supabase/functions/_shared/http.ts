// Small helpers shared by the Edge Functions added in Phase 3.
import type { SupabaseLike } from "./ai/db.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

/** Plain text. Supabase serves function responses as text/plain even for HTML, so pages are not used here. */
export function plain(status: number, body: string): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export type OwnerAuth = { ok: true; userId: string; shopId: string } | { ok: false; response: Response };

/** Finds the signed-in owner and their shop from the request's bearer token. */
export async function authenticateOwner(sb: SupabaseLike, req: Request): Promise<OwnerAuth> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  if (userError || !userData?.user) return { ok: false, response: json(401, { error: "Sign in first." }) };
  const { data: shop } = await sb.from("shops").select("id").eq("owner_id", userData.user.id).maybeSingle();
  if (!shop) return { ok: false, response: json(400, { error: "Create your shop first." }) };
  return { ok: true, userId: userData.user.id, shopId: shop.id };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
