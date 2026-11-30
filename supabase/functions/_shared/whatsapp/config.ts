// Tunable numbers for the WhatsApp channel (Phase 6). Defaults live here; each can be overridden with a
// function secret named WHATSAPP_* so nothing needs a code change when Meta changes its rules.
//
// Check these against Meta's official pricing page before launch (docs/phases/PHASE-6.md, "Meta rules").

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
