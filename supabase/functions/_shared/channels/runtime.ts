// Wires the channel layer to real services from environment settings. Used by the Edge Functions;
// the pieces it joins are tested separately.
import { withTimeout } from "../timeouts.ts";
import { createRuntime, type AiRuntime } from "../ai/runtime.ts";
import {
  notifyOwnerAboutOrders,
  notifyOwnerAboutQuestions,
  notifyOwnerChannelBroken,
  notifyOwnerLimitReached,
  notifyOwnerWhatsAppLimit,
} from "../ai/notify.ts";
import type { SupabaseLike } from "../ai/db.ts";
import { loadMediaConfig } from "../media/config.ts";
import { createSupabaseMediaDb } from "../media/db.ts";
import { createMediaResolver } from "../media/process.ts";
import { createWhatsAppApi } from "../whatsapp/api.ts";
import { loadWhatsAppConfig, signupConfigFromEnv, type SignupConfig, type WhatsAppConfig } from "../whatsapp/config.ts";
import { createSupabaseWhatsAppDb } from "../whatsapp/db.ts";
import type { WhatsAppApi, WhatsAppDb } from "../whatsapp/types.ts";
import { type ChannelConfig, loadChannelConfig, type MetaConfig, metaConfigFromEnv } from "./config.ts";
import { decryptText, encryptText, importTokenKey } from "./crypto.ts";
import { createSupabaseChannelDb } from "./db.ts";
import { createMessengerApi } from "./messenger.ts";
import type { ChannelDb, HttpFetch, MessengerApi } from "./types.ts";
import type { WhatsAppWorkerDeps, WorkerDeps } from "./worker.ts";

export interface ChannelRuntime {
  ai: AiRuntime;
  channels: ChannelDb;
  /** Null when the Meta settings (app id, secret, verify token, encryption key) are not all set. */
  meta: MetaConfig | null;
  config: ChannelConfig;
  messenger: MessengerApi | null;
  /** WhatsApp (Phase 6): null when the Meta settings are missing, like messenger. */
  whatsapp: WhatsAppApi | null;
  wa: WhatsAppDb;
  waConfig: WhatsAppConfig;
  /** Null when META_WA_CONFIG_ID is not set (the signup page cannot start). */
  signup: SignupConfig | null;
  /** Emails the owner about the WhatsApp free allowance (warning and switch-off). */
  waNotify: NonNullable<WhatsAppWorkerDeps["notify"]>;
  fetchFn: HttpFetch;
  encrypt(plain: string): Promise<string>;
  decrypt(stored: string): Promise<string>;
  getToken(channelId: string): Promise<string | null>;
  /** Everything the worker needs, or null when the AI key or the Meta settings are missing. */
  workerDeps(): WorkerDeps | null;
}

export function createChannelRuntime(
  env: (name: string) => string | undefined,
  sb: SupabaseLike,
  fetchFn: HttpFetch,
): ChannelRuntime {
  const ai = createRuntime(env, sb, fetchFn);
  const channels = createSupabaseChannelDb(sb);
  const meta = metaConfigFromEnv(env);
  const config = loadChannelConfig(env);
  const mediaConfig = loadMediaConfig(env);
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  // R-07: a call to Meta that hangs is cut off, so a worker is never held until its lock runs out.
  const metaFetch = withTimeout(fetchFn, config.metaTimeoutMs);
  const messenger = meta ? createMessengerApi(metaFetch, meta.graphVersion, sleep, config.maxSendChars) : null;
  const wa = createSupabaseWhatsAppDb(sb);
  const waConfig = loadWhatsAppConfig(env);
  const whatsapp = meta ? createWhatsAppApi(metaFetch, (url, init) => fetch(url, init), meta, sleep, config.maxSendChars) : null;
  const signup = meta ? signupConfigFromEnv(env, meta.appId, meta.graphVersion) : null;
  // The owner is told once when the free allowance runs low, and once when direct chats stop.
  const waNotify: NonNullable<WhatsAppWorkerDeps["notify"]> = async (channel, kind, usage) => {
    const shop = await ai.db.getShop(channel.shopId);
    if (shop) await notifyOwnerWhatsAppLimit(ai.notifyDeps, shop, channel.name, kind, usage.serviceSent);
  };

  let keyPromise: Promise<CryptoKey> | null = null;
  const key = () => {
    if (!meta) throw new Error("TOKEN_ENCRYPTION_KEY is not set.");
    keyPromise ??= importTokenKey(meta.tokenKey);
    return keyPromise;
  };

  const runtime: ChannelRuntime = {
    ai,
    channels,
    meta,
    config,
    messenger,
    whatsapp,
    wa,
    waConfig,
    signup,
    waNotify,
    fetchFn,
    async encrypt(plain) {
      return encryptText(await key(), plain);
    },
    async decrypt(stored) {
      return decryptText(await key(), stored);
    },
    async getToken(channelId) {
      const stored = await channels.getChannelSecret(channelId);
      return stored ? await runtime.decrypt(stored) : null;
    },
    workerDeps() {
      if (!meta || !messenger || !ai.llm) return null;
      return {
        turn: {
          db: ai.db,
          llm: ai.llm,
          embed: ai.embed,
          embedImage: ai.embedImage,
          now: () => new Date(),
          config: ai.config,
          onOwnerQuestions: (shop, questions) => notifyOwnerAboutQuestions(ai.notifyDeps, shop, questions).then(() => {}),
          onLimitReached: (shop) => notifyOwnerLimitReached(ai.notifyDeps, shop).then(() => {}),
          onOrderPlaced: (shop, order) => notifyOwnerAboutOrders(ai.notifyDeps, shop, [order]).then(() => {}),
        },
        channels,
        messenger,
        getToken: runtime.getToken,
        whatsapp: whatsapp
          ? {
            api: whatsapp,
            db: wa,
            config: waConfig,
            notify: waNotify,
          }
          : undefined,
        config,
        now: () => new Date(),
        sleep,
        onChannelBroken: async (channel) => {
          const shop = await ai.db.getShop(channel.shopId);
          if (shop) await notifyOwnerChannelBroken(ai.notifyDeps, shop, channel.name);
        },
        // Pictures and voice messages (Phase 5). The model and the embedding provider are the same
        // ones the chat uses; downloads use the platform fetch (the HttpFetch above reads text only).
        media: createMediaResolver({
          llm: ai.llm,
          ai: ai.db,
          mediaDb: createSupabaseMediaDb(sb),
          embed: ai.embed,
          embedImage: ai.embedImage,
          fetchFn: (url, init) => fetch(url, init),
          config: mediaConfig,
          searchMinScore: ai.config.searchMinScore,
          log: (line) => console.error(`media: ${line}`),
        }),
      };
    },
  };
  return runtime;
}
