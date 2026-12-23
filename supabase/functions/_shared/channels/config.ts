// Tunable numbers for the Messenger channel. Defaults live here; each can be overridden with a
// function secret named CHANNEL_* (plain numbers) so nothing needs a code change.

export interface ChannelConfig {
  /** Wait this long after the first message so quick follow-ups are answered together. */
  debounceMs: number;
  /** When the conversation is busy (another worker or an owner answer), wait and try again. */
  busyRetryMs: number;
  busyRetries: number;
  /** How many batches one worker may drain in a row. */
  maxRounds: number;
  /** A waiting event older than this with no worker is picked up by the sweep. */
  stuckAfterSeconds: number;
  /** An event claimed longer ago than this is treated as abandoned by a dead worker. */
  staleClaimSeconds: number;
  /** Messenger rejects text longer than 2000 characters; stay below it. */
  maxSendChars: number;
  /** A waiting message is tried this many times at most; then it becomes a dead letter and the owner is told (C3). */
  maxAttempts: number;
  /** After a passing failure the wait before the next try is retryBaseSeconds, then doubles, up to retryMaxSeconds (C3). */
  retryBaseSeconds: number;
  retryMaxSeconds: number;
  /** A customer message that has waited longer than this is not answered any more: the owner is told instead (C3). */
  eventExpireMinutes: number;
  /** Reminders are never sent from nightStartHour until nightEndHour (Asia/Dhaka). Hard rule. */
  nightStartHour: number;
  nightEndHour: number;
  /** Reminders stop this many minutes before the 24 hour window closes. */
  reminderWindowMarginMinutes: number;
  /** Done events are kept this long (for dedupe of Meta's retries), then deleted. */
  keepDoneEventsHours: number;
  /** Failed events are kept this many days, so a problem found late can still be read and the message answered (R-11). */
  keepFailedEventsDays: number;
  /** A reply Meta did not take (rate limit, outage) is sent again this many times at most (R-04). */
  replyRetryMax: number;
  /** First wait before sending a refused reply again; it doubles each time (with a little jitter). */
  replyRetryBaseSeconds: number;
  /** After this many minutes an unsent reply is dropped: an old answer to a new situation does harm. */
  replyRetryExpireMinutes: number;
  /** One call to Meta (send, name lookup, webhook subscription) is cut off after this many milliseconds (R-07). */
  metaTimeoutMs: number;
}

export const DEFAULT_CHANNEL_CONFIG: ChannelConfig = {
  debounceMs: 3500,
  busyRetryMs: 2500,
  busyRetries: 6,
  maxRounds: 5,
  stuckAfterSeconds: 20,
  staleClaimSeconds: 120,
  maxSendChars: 1900,
  // Six tries with waits of 30 s, 1, 2, 4 and 8 minutes cover a model outage of about a quarter of an hour. Three tries in
  // as many minutes (the old setting) gave up before a short outage was over.
  maxAttempts: 6,
  retryBaseSeconds: 30,
  retryMaxSeconds: 600,
  eventExpireMinutes: 60,
  nightStartHour: 22,
  nightEndHour: 8,
  reminderWindowMarginMinutes: 30,
  keepDoneEventsHours: 48,
  keepFailedEventsDays: 30,
  replyRetryMax: 5,
  replyRetryBaseSeconds: 60,
  replyRetryExpireMinutes: 60,
  metaTimeoutMs: 10_000,
};

const ENV_NAMES: Record<keyof ChannelConfig, string> = {
  debounceMs: "CHANNEL_DEBOUNCE_MS",
  busyRetryMs: "CHANNEL_BUSY_RETRY_MS",
  busyRetries: "CHANNEL_BUSY_RETRIES",
  maxRounds: "CHANNEL_MAX_ROUNDS",
  stuckAfterSeconds: "CHANNEL_STUCK_AFTER_SECONDS",
  staleClaimSeconds: "CHANNEL_STALE_CLAIM_SECONDS",
  maxSendChars: "CHANNEL_MAX_SEND_CHARS",
  maxAttempts: "CHANNEL_MAX_ATTEMPTS",
  retryBaseSeconds: "CHANNEL_RETRY_BASE_SECONDS",
  retryMaxSeconds: "CHANNEL_RETRY_MAX_SECONDS",
  eventExpireMinutes: "CHANNEL_EVENT_EXPIRE_MINUTES",
  nightStartHour: "CHANNEL_NIGHT_START_HOUR",
  nightEndHour: "CHANNEL_NIGHT_END_HOUR",
  reminderWindowMarginMinutes: "CHANNEL_REMINDER_WINDOW_MARGIN_MINUTES",
  keepDoneEventsHours: "CHANNEL_KEEP_DONE_EVENTS_HOURS",
  keepFailedEventsDays: "CHANNEL_KEEP_FAILED_EVENTS_DAYS",
  replyRetryMax: "CHANNEL_REPLY_RETRY_MAX",
  replyRetryBaseSeconds: "CHANNEL_REPLY_RETRY_BASE_SECONDS",
  replyRetryExpireMinutes: "CHANNEL_REPLY_RETRY_EXPIRE_MINUTES",
  metaTimeoutMs: "CHANNEL_META_TIMEOUT_MS",
};

export function loadChannelConfig(get: (name: string) => string | undefined): ChannelConfig {
  const config: ChannelConfig = { ...DEFAULT_CHANNEL_CONFIG };
  for (const key of Object.keys(ENV_NAMES) as Array<keyof ChannelConfig>) {
    const raw = get(ENV_NAMES[key]);
    if (raw === undefined || raw.trim() === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) config[key] = value;
  }
  // At least one try, and a wait that can grow.
  if (config.maxAttempts < 1) config.maxAttempts = DEFAULT_CHANNEL_CONFIG.maxAttempts;
  if (config.retryBaseSeconds < 1) config.retryBaseSeconds = DEFAULT_CHANNEL_CONFIG.retryBaseSeconds;
  if (config.retryMaxSeconds < config.retryBaseSeconds) config.retryMaxSeconds = config.retryBaseSeconds;
  if (config.eventExpireMinutes < 5) config.eventExpireMinutes = DEFAULT_CHANNEL_CONFIG.eventExpireMinutes;
  // Messenger text limit is 2000; never let a setting go above a safe size.
  if (config.maxSendChars > 1950 || config.maxSendChars < 200) config.maxSendChars = DEFAULT_CHANNEL_CONFIG.maxSendChars;
  return config;
}

/** Settings for talking to Meta, read from function secrets. */
export interface MetaConfig {
  appId: string;
  appSecret: string;
  verifyToken: string;
  /** Key for encrypting Page tokens: 32 random bytes, base64. */
  tokenKey: string;
  graphVersion: string;
  /** Only for "Facebook Login for Business". Empty means the classic scope-based login. */
  loginConfigId: string | null;
}

export function metaConfigFromEnv(get: (name: string) => string | undefined): MetaConfig | null {
  const appId = get("META_APP_ID")?.trim();
  const appSecret = get("META_APP_SECRET")?.trim();
  const verifyToken = get("META_VERIFY_TOKEN")?.trim();
  const tokenKey = get("TOKEN_ENCRYPTION_KEY")?.trim();
  if (!appId || !appSecret || !verifyToken || !tokenKey) return null;
  const version = (get("META_GRAPH_VERSION")?.trim() || "v26.0").replace(/^(?!v)/, "v");
  return {
    appId,
    appSecret,
    verifyToken,
    tokenKey,
    graphVersion: version,
    loginConfigId: get("META_LOGIN_CONFIG_ID")?.trim() || null,
  };
}

/** Names of the settings that are missing, for a clear message in logs and in the app. */
export function missingMetaSettings(get: (name: string) => string | undefined): string[] {
  return ["META_APP_ID", "META_APP_SECRET", "META_VERIFY_TOKEN", "TOKEN_ENCRYPTION_KEY"].filter(
    (name) => !get(name)?.trim(),
  );
}
