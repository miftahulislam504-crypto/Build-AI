// What may be written to the function logs (Phase 1, log privacy). Logs are kept by the platform and read by
// people who must not see customers' phone numbers, addresses, e-mail addresses or message text, or any key.
// Error messages from the database or from a provider can carry such text, so they pass through safeError.

const RULES: Array<[RegExp, string]> = [
  [/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[hidden]"],
  [/((?:access_token|refresh_token|api[_-]?key|apikey|secret|password|token|signature)["']?\s*[:=]\s*["']?)[^&\s"',;]+/gi, "$1[hidden]"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]"],
  [/\+?\d[\d\s().-]{7,}\d/g, "[number]"],
  [/[A-Za-z0-9_-]{32,}/g, "[hidden]"],
];

/** A short, masked text for an error: safe to write to the logs. */
export function safeError(error: unknown, max = 200): string {
  const message = typeof error === "object" && error !== null && typeof (error as { message?: unknown }).message === "string"
    ? (error as { message: string }).message
    : null;
  let text = message ?? (typeof error === "string" ? error : "unknown error");
  for (const [pattern, replacement] of RULES) text = text.replace(pattern, replacement);
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
