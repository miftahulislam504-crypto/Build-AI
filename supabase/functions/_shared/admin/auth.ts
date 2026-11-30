// Finds the signed-in operator: a valid sign-in whose user is in the admins table.
import type { SupabaseLike } from "../ai/db.ts";
import { json } from "../http.ts";

export type AdminAuth = { ok: true; userId: string } | { ok: false; response: Response };

export async function authenticateAdmin(sb: SupabaseLike, req: Request): Promise<AdminAuth> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return { ok: false, response: json(401, { error: "Sign in first." }) };
  const { data: row } = await sb.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  // The same answer for "not an admin" and "no such thing": nothing to learn from it.
  if (!row) return { ok: false, response: json(403, { error: "Not allowed." }) };
  return { ok: true, userId: data.user.id };
}
