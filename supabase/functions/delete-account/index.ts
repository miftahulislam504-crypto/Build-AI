// Deletes the signed-in owner's account, shop and data. POST {confirm: "DELETE"}.
// Connected channels must be disconnected first, so Meta subscriptions are removed properly.
// Rows go by cascade from auth.users; payment records and hashed fraud counts stay.
import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS, json } from "../_shared/http.ts";

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json(500, { error: "Server is not configured." });
  const sb = createClient(url, key, { auth: { persistSession: false } });

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const { data: auth, error: authError } = await sb.auth.getUser(token);
  if (authError || !auth?.user) return json(401, { error: "Sign in first." });
  const body = await req.json().catch(() => null);
  if (body?.confirm !== "DELETE") return json(400, { error: "Confirmation is missing." });

  try {
    const { data: shop, error } = await sb.from("shops").select("id").eq("owner_id", auth.user.id).maybeSingle();
    if (error) throw error;
    if (shop) {
      const open = await sb.from("channels").select("id").eq("shop_id", shop.id).neq("status", "disconnected");
      if (open.error) throw open.error;
      if (open.data.length > 0) return json(409, { error: "Disconnect Messenger and WhatsApp first." });

      // Product pictures: item-images/<shop>/<item>/<file>
      const bucket = sb.storage.from("item-images");
      const list = async (path: string) => {
        const result = await bucket.list(path, { limit: 1000 });
        if (result.error) throw result.error;
        return result.data;
      };
      const remove = async (paths: string[]) => {
        const result = await bucket.remove(paths);
        if (result.error) throw result.error;
      };
      for (let folders = await list(shop.id); folders.length > 0; folders = await list(shop.id)) {
        let removed = 0;
        for (const folder of folders) {
          const files = await list(`${shop.id}/${folder.name}`);
          const paths = files.map((f) => `${shop.id}/${folder.name}/${f.name}`);
          if (paths.length > 0) await remove(paths);
          removed += paths.length;
        }
        if (removed === 0) break;
      }
    }
    const deleted = await sb.auth.admin.deleteUser(auth.user.id);
    if (deleted.error) throw deleted.error;
    return json(200, { ok: true });
  } catch (error) {
    console.error("delete-account failed:", error instanceof Error ? error.message.slice(0, 200) : "database error");
    return json(500, { error: "Could not delete the account. Try again." });
  }
});
