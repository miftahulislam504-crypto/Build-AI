// The list of things wrong right now, from the three database checks. Used by ops-health (the watchdog) and by the
// Admin health screen, so both always say the same.
import { safeError } from "../log.ts";
import { type OpsProblem, spikeProblems } from "./usage_alert.ts";

export interface Health {
  ok: boolean;
  checked_at: string;
  problems: OpsProblem[];
}

/** Returns null when the main check cannot run: that is not the same as "nothing is wrong". */
export async function collectHealth(
  // deno-lint-ignore no-explicit-any
  sb: any,
  log: (message: string, detail: string) => void = console.error,
): Promise<Health | null> {
  const { data, error } = await sb.rpc("ops_health");
  if (error || !data) {
    log("ops-health failed", error ? safeError(error) : "no data");
    return null;
  }
  const problems: OpsProblem[] = [...(data.problems ?? [])];

  // A shop far above its own normal use of the model (H4). An addition: if it cannot run, the rest is still given.
  const spikes = await sb.rpc("ai_usage_spikes");
  if (spikes.error) log("ops-health: usage check failed", safeError(spikes.error));
  else problems.push(...spikeProblems(spikes.data));

  // Release 6: broken channels, failing tracking, refused requests and backups. Also an addition.
  const more = await sb.rpc("ops_health_extra");
  if (more.error) log("ops-health: extra checks failed", safeError(more.error));
  else if (Array.isArray(more.data)) problems.push(...more.data);

  return { ...data, ok: data.ok === true && problems.length === 0, problems };
}
