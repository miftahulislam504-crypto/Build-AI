// Tunable numbers for the WhatsApp channel (Phase 6). Defaults live here; each can be overridden with a
// function secret named WHATSAPP_* so nothing needs a code change when Meta changes its rules.
//
// Check these against Meta's official pricing page before launch and at least every quarter (META_POLICY below records
// when that was last done).

export interface WhatsAppConfig {
  /** Service messages per business phone number and month that Meta does not charge for. */
  freeServiceMessages: number;
  /** The direct-chat mode switches itself off this many messages before the free allowance is used up. */
  freeBuffer: number;
  /** The owner is warned when this share (0 to 1) of the usable allowance has been used. */
  nearRatio: number;
  /** How long Meta's free entry point window lasts after an ad chat starts (72 hours; some sources say up to 7 days). */
  fepWindowHours: number;
  /** The first reply must go out within this many hours of the ad message, or Meta never opens the free window. */
  firstReplyHours: number;
}

export const DEFAULT_WHATSAPP_CONFIG: WhatsAppConfig = {
  freeServiceMessages: 1000,
  freeBuffer: 100,
  nearRatio: 0.8,
  fepWindowHours: 72,
  firstReplyHours: 24,
};

/**
 * Which version of Meta's WhatsApp pricing rules the numbers above were last checked against (S3, C4). The defaults
 * are not guesses: they were compared with Meta's own pricing page on the date below. Meta has changed its prices at
 * the start of a quarter before (1 July 2025, 1 October 2026), so the check is repeated at least every quarter; see
 * docs/runbooks/meta-policy-review.md. The ops-health answer shows this record and says when a review is due.
 */
export const META_POLICY = {
  version: "pricing-2026-10-01",
  verifiedOn: "2026-12-19",
  source: "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/",
  /** What was found on that date, next to the default that uses it. */
  checked: {
    freeServiceMessages: { meta: "1,000 service messages per business phone number and month are free", default: "freeServiceMessages = 1000" },
    freeEntryPointWindow: { meta: "the free entry point window may stay open for up to 7 days", default: "fepWindowHours = 72 (shorter than Meta allows, so it costs nothing to be wrong)" },
    monthlyReset: { meta: "the monthly count starts at 12:00 am in the time zone of the messaging account", default: "usage is counted per UTC month; the buffer of freeBuffer messages absorbs the difference of a few hours" },
  },
} as const;

/** The first day (UTC) of the calendar quarter that `now` is in, as YYYY-MM-DD. */
export function quarterStart(now: Date): string {
  const month = Math.floor(now.getUTCMonth() / 3) * 3;
  return new Date(Date.UTC(now.getUTCFullYear(), month, 1)).toISOString().slice(0, 10);
}

/** True when the rules were last checked before the current quarter began: time to compare them with Meta's page again. */
export function metaPolicyReviewDue(now: Date, verifiedOn: string = META_POLICY.verifiedOn): boolean {
  return verifiedOn < quarterStart(now);
}

const ENV_NAMES: Record<keyof WhatsAppConfig, string> = {
  freeServiceMessages: "WHATSAPP_FREE_SERVICE_MESSAGES",
  freeBuffer: "WHATSAPP_FREE_BUFFER",
  nearRatio: "WHATSAPP_NEAR_RATIO",
  fepWindowHours: "WHATSAPP_FEP_WINDOW_HOURS",
  firstReplyHours: "WHATSAPP_FIRST_REPLY_HOURS",
};

export function loadWhatsAppConfig(get: (name: string) => string | undefined): WhatsAppConfig {
  const config: WhatsAppConfig = { ...DEFAULT_WHATSAPP_CONFIG };
  for (const key of Object.keys(ENV_NAMES) as Array<keyof WhatsAppConfig>) {
    const raw = get(ENV_NAMES[key]);
    if (raw === undefined || raw.trim() === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) config[key] = value;
  }
  // Keep the numbers sensible: the buffer must leave room, the ratio is a share.
  if (config.freeBuffer >= config.freeServiceMessages) config.freeBuffer = DEFAULT_WHATSAPP_CONFIG.freeBuffer;
  if (config.nearRatio > 1) config.nearRatio = DEFAULT_WHATSAPP_CONFIG.nearRatio;
  config.fepWindowHours = Math.min(config.fepWindowHours, 24 * 7);
  config.firstReplyHours = Math.min(config.firstReplyHours, 24);
  return config;
}

/** The Embedded Signup settings the connect page needs. Null when the configuration id is missing. */
export interface SignupConfig {
  appId: string;
  /** The Embedded Signup configuration id from the Meta app (Facebook Login for Business). */
  configId: string;
  graphVersion: string;
  /** Adds the WhatsApp Business app (coexistence) option to the signup. */
  coexistence: boolean;
}

export function signupConfigFromEnv(get: (name: string) => string | undefined, appId: string, graphVersion: string): SignupConfig | null {
  const configId = get("META_WA_CONFIG_ID")?.trim();
  if (!configId) return null;
  const coexistence = get("META_WA_COEXISTENCE")?.trim().toLowerCase();
  return { appId, configId, graphVersion, coexistence: coexistence !== "0" && coexistence !== "false" && coexistence !== "off" };
}
