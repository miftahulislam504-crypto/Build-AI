// Tunable numbers for the AI core. Defaults live here; each can be overridden with an environment
// variable (AI_*). Later phases move the plan-related numbers into the database config table.

export interface AiConfig {
  /** How many times the model may call tools in one turn. */
  maxToolRounds: number;
  /** Older messages sent to the model with each turn. */
  historyMessages: number;
  /** Thinking models spend part of this on thinking, so keep it generous. */
  maxOutputTokens: number;
  /** Negative means: leave it to the model's default (recommended for Gemini 3 models). */
  temperature: number;
  /** Items and knowledge below this search score are ignored. */
  searchMinScore: number;
  searchLimit: number;
  /** Test chat replies per day (safety cap, not part of any plan). */
  playgroundDailyCap: number;
  maxCustomerMessageChars: number;
  /** Same phone and same item within this many minutes counts as a duplicate order. */
  duplicateOrderWindowMinutes: number;
  /** This many orders from one phone within the window sends the order to review. */
  repeatOrderThreshold: number;
  repeatOrderWindowHours: number;
  claimTtlSeconds: number;
  /** At most one owner email per shop in this many minutes (open questions are batched). */
  ownerEmailThrottleMinutes: number;
  /** Channels only let us answer within this many hours of the customer's last message. */
  replyWindowHours: number;
  /** Extra times the model is asked to fix a reply that failed the guard. */
  guardRetries: number;
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  maxToolRounds: 6,
  historyMessages: 24,
  maxOutputTokens: 2048,
  temperature: -1,
  searchMinScore: 0.3,
  searchLimit: 5,
  playgroundDailyCap: 300,
  maxCustomerMessageChars: 1500,
  duplicateOrderWindowMinutes: 30,
  repeatOrderThreshold: 3,
  repeatOrderWindowHours: 24,
  claimTtlSeconds: 120,
  ownerEmailThrottleMinutes: 5,
  replyWindowHours: 24,
  guardRetries: 1,
};

const ENV_NAMES: Record<keyof AiConfig, string> = {
  maxToolRounds: "AI_MAX_TOOL_ROUNDS",
  historyMessages: "AI_HISTORY_MESSAGES",
  maxOutputTokens: "AI_MAX_OUTPUT_TOKENS",
  temperature: "AI_TEMPERATURE",
  searchMinScore: "AI_SEARCH_MIN_SCORE",
  searchLimit: "AI_SEARCH_LIMIT",
  playgroundDailyCap: "AI_PLAYGROUND_DAILY_CAP",
  maxCustomerMessageChars: "AI_MAX_CUSTOMER_MESSAGE_CHARS",
  duplicateOrderWindowMinutes: "AI_DUPLICATE_ORDER_WINDOW_MINUTES",
  repeatOrderThreshold: "AI_REPEAT_ORDER_THRESHOLD",
  repeatOrderWindowHours: "AI_REPEAT_ORDER_WINDOW_HOURS",
  claimTtlSeconds: "AI_CLAIM_TTL_SECONDS",
  ownerEmailThrottleMinutes: "AI_OWNER_EMAIL_THROTTLE_MINUTES",
  replyWindowHours: "AI_REPLY_WINDOW_HOURS",
  guardRetries: "AI_GUARD_RETRIES",
};

export function loadAiConfig(get: (name: string) => string | undefined): AiConfig {
  const config: AiConfig = { ...DEFAULT_AI_CONFIG };
  for (const key of Object.keys(ENV_NAMES) as Array<keyof AiConfig>) {
    const raw = get(ENV_NAMES[key]);
    if (raw === undefined || raw.trim() === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) config[key] = value;
  }
  return config;
}

/** Bangladesh has no daylight saving time, so Asia/Dhaka is always UTC+6. */
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

/** The calendar day in Asia/Dhaka as YYYY-MM-DD. */
export function dhakaDay(now: Date): string {
  return new Date(now.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Local date and time text for the prompt, for example "Wednesday 2026-11-18, 14:05". */
export function dhakaDateTimeLabel(now: Date): string {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const iso = local.toISOString();
  return `${days[local.getUTCDay()]} ${iso.slice(0, 10)}, ${iso.slice(11, 16)}`;
}
