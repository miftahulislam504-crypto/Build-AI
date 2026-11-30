// Encryption of Page tokens and checks of Meta's signatures. Web Crypto only, so the same code runs
// in Deno (Edge Functions) and Node (tests).

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function fromBase64(text: string) {
  return fromBase64Url(text.trim().replace(/\+/g, "-").replace(/\//g, "_"));
}

/** Imports the 32-byte master key (given as base64). Throws a clear error when it has the wrong size. */
export async function importTokenKey(base64Key: string): Promise<CryptoKey> {
  let raw: ReturnType<typeof fromBase64>;
  try {
    raw = fromBase64(base64Key);
  } catch {
    throw new Error("TOKEN_ENCRYPTION_KEY is not valid base64.");
  }
  if (raw.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 random bytes in base64 (openssl rand -base64 32).");
  return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

const VERSION = "v1";

/** AES-256-GCM with a fresh random 12-byte IV. Output: "v1.<iv>.<ciphertext>" (base64url). */
export async function encryptText(key: CryptoKey, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plain)));
  return `${VERSION}.${toBase64Url(iv)}.${toBase64Url(cipher)}`;
}

export async function decryptText(key: CryptoKey, stored: string): Promise<string> {
  const parts = stored.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) throw new Error("Unknown token format.");
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(parts[1]) },
      key,
      fromBase64Url(parts[2]),
    );
    return decoder.decode(plain);
  } catch {
    // Wrong key or damaged data. Never include the data in the message.
    throw new Error("Could not decrypt the stored token (wrong TOKEN_ENCRYPTION_KEY?).");
  }
}

async function hmacSha256(secret: string, data: BufferSource): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two strings without stopping at the first difference. */
export function safeEqual(a: string, b: string): boolean {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  let diff = ab.length ^ bb.length;
  const length = Math.max(ab.length, bb.length);
  for (let i = 0; i < length; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/**
 * Checks Meta's X-Hub-Signature-256 header ("sha256=<hex>") against the raw request body.
 * It must be the exact bytes Meta sent, so read the body as text before parsing it.
 */
export async function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header || !appSecret) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = toHex(await hmacSha256(appSecret, encoder.encode(rawBody)));
  return safeEqual(expected, match[1].toLowerCase());
}

/** Signs a body the way Meta does. Used by tests to build valid webhook calls. */
export async function signMetaBody(rawBody: string, appSecret: string): Promise<string> {
  return `sha256=${toHex(await hmacSha256(appSecret, encoder.encode(rawBody)))}`;
}

/**
 * Reads Meta's "signed_request" (data deletion and deauthorize callbacks): "<signature>.<payload>",
 * both base64url, signed with HMAC-SHA256 using the app secret. Returns the payload or null.
 */
export async function parseSignedRequest(
  signedRequest: string,
  appSecret: string,
): Promise<Record<string, unknown> | null> {
  const parts = signedRequest.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try {
    const signature = fromBase64Url(parts[0]);
    const expected = await hmacSha256(appSecret, encoder.encode(parts[1]));
    if (!safeEqual(toBase64Url(signature), toBase64Url(expected))) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(parts[1])));
    return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function signRequestForTest(payload: Record<string, unknown>, appSecret: string): Promise<string> {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = toBase64Url(await hmacSha256(appSecret, encoder.encode(body)));
  return `${signature}.${body}`;
}

/** Random unguessable value, hex. Used for the Facebook login "state". */
export function randomHex(bytes = 32): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}
