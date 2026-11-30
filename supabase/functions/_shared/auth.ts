// API key helpers. Uses only Web Crypto, which exists in Deno and Node 20+.

export const API_KEY_PREFIX = "bai_live_";

/** Extracts the API key from "Authorization: Bearer <key>" or "x-api-key: <key>". */
export function readApiKey(headers: { get(name: string): string | null }): string | null {
  const auth = headers.get("authorization");
  if (auth) {
    const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (match) return match[1];
  }
  const direct = headers.get("x-api-key");
  return direct ? direct.trim() : null;
}

export function looksLikeApiKey(key: string): boolean {
  return key.startsWith(API_KEY_PREFIX) && key.length >= API_KEY_PREFIX.length + 24 && key.length <= 128;
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
