// Counts a refused request (wrong signature, wrong key, not an admin) for the watchdog. Only the kind and the function
// name are stored. It never throws and never changes the answer: the request is refused either way.
import { safeError } from "../log.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

export type SecurityKind = "bad_signature" | "access_denied";

export function noteSecurityEvent(
  // deno-lint-ignore no-explicit-any
  sb: any,
  kind: SecurityKind,
  source: string,
  log: (message: string, detail: string) => void = console.error,
): Promise<void> {
  const work = (async () => {
    try {
      const { error } = await sb.rpc("note_security_event", { p_kind: kind, p_source: source });
      if (error) log("security event not counted:", safeError(error));
    } catch (error) {
      log("security event not counted:", safeError(error));
    }
  })();
  // The refusal is sent at once; the count is written after it.
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
  return work;
}
