// Turns the rows of public.ai_usage_spikes() into the same problem shape the watchdog already reads from ops_health.
// The answer holds a short shop reference and token counts only: no shop name, no customer data.
export interface SpikeRow {
  shop_id: string;
  tokens_24h: number | string;
  daily_average_7d: number | string;
}

export interface OpsProblem {
  code: string;
  severity: "warning" | "critical";
  count: number;
  detail: string;
}

export function spikeProblems(rows: SpikeRow[] | null | undefined): OpsProblem[] {
  if (!rows || rows.length === 0) return [];
  const lines = rows.map((r) => `shop ${String(r.shop_id).slice(0, 8)}: ${Number(r.tokens_24h)} tokens in 24 hours, usually ${Number(r.daily_average_7d)} a day`);
  return [
    {
      code: "ai_usage_spike",
      severity: "warning",
      count: rows.length,
      detail:
        `${rows.length} shop(s) used far more AI than their own normal in the last 24 hours (${lines.join("; ")}). ` +
        "Look at select * from public.ai_usage(now() - interval '1 day', '<shop id>'); a stuck retry loop or a very long chat shows up there.",
    },
  ];
}
