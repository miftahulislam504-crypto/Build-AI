// A complete in-memory setup for channel tests: shop, channel, AI test database, scripted model,
// fake Messenger and a clock the test controls.
import { DEFAULT_AI_CONFIG } from "../../ai/config.ts";
import { makeDb, TEST_SHOP } from "../../ai/testing/fixtures.ts";
import type { MemoryDb } from "../../ai/testing/memory_db.ts";
import { ScriptedLlm, type ScriptStep } from "../../ai/testing/scripted_llm.ts";
import { type ChannelConfig, DEFAULT_CHANNEL_CONFIG } from "../config.ts";
import { ingestEvents, type IngestDeps } from "../ingest.ts";
import type { ChannelRecord } from "../types.ts";
import type { MessengerEvent } from "../webhook.ts";
import type { WorkerDeps } from "../worker.ts";
import { CHANNEL_ID, CUSTOMER_PSID, FakeMessenger, makeChannel, MemoryChannelDb, OUR_APP_ID, PAGE_ID } from "./memory_channel_db.ts";

export const T0 = new Date("2026-11-18T06:00:00Z"); // 12:00 in Dhaka
export const PAGE_INBOX_APP_ID = "263902037430900";

export function customerEvent(text: string | null, mid: string, over: Partial<MessengerEvent> = {}): MessengerEvent {
  return {
    pageId: PAGE_ID,
    direction: "customer",
    psid: CUSTOMER_PSID,
    externalId: mid,
    kind: text === null ? "attachment" : "text",
    text,
    attachmentTypes: [],
    appId: null,
    timestamp: null,
    ...over,
  };
}

export function echoEvent(text: string | null, mid: string, appId: string | null, over: Partial<MessengerEvent> = {}): MessengerEvent {
  return customerEvent(text, mid, { direction: "echo", appId, ...over });
}

export interface HarnessOptions {
  steps?: ScriptStep[];
  channel?: Partial<ChannelRecord>;
  dbOver?: Parameters<typeof makeDb>[0];
  config?: Partial<ChannelConfig>;
  now?: Date;
}

export function makeHarness(options: HarnessOptions = {}) {
  const clock = { now: options.now ?? T0 };
  const db: MemoryDb = makeDb(options.dbOver);
  db.clock = () => clock.now;
  const channel = makeChannel(TEST_SHOP.id, options.channel);
  const channels = new MemoryChannelDb(db, channel, () => clock.now);
  channels.secrets.set(channel.id, "encrypted-token");
  const messenger = new FakeMessenger();
  const llm = new ScriptedLlm(options.steps ?? []);
  const config: ChannelConfig = { ...DEFAULT_CHANNEL_CONFIG, debounceMs: 0, busyRetryMs: 10, ...(options.config ?? {}) };
  const sleeps: number[] = [];
  const hooks = { owner: [] as string[], limit: 0, broken: [] as string[] };
  let onSleep: (ms: number) => void = () => {};

  const deps: WorkerDeps = {
    turn: {
      db,
      llm,
      embed: async () => null,
      now: () => clock.now,
      config: DEFAULT_AI_CONFIG,
      onOwnerQuestions: async (_shop, questions) => {
        hooks.owner.push(...questions.map((q) => q.question));
      },
      onLimitReached: async () => {
        hooks.limit++;
      },
    },
    channels,
    messenger,
    getToken: async (id) => (channels.secrets.has(id) ? "PAGE_TOKEN" : null),
    config,
    now: () => clock.now,
    sleep: async (ms) => {
      sleeps.push(ms);
      onSleep(ms);
    },
    onChannelBroken: async (c, reason) => {
      hooks.broken.push(`${c.id}:${reason}`);
    },
  };

  const ingestDeps: IngestDeps = { ai: db, channels, config, ourAppId: OUR_APP_ID, now: () => clock.now };

  return {
    clock,
    db,
    channels,
    messenger,
    llm,
    deps,
    config,
    sleeps,
    hooks,
    channelId: CHANNEL_ID,
    ingest: (events: MessengerEvent[]) => ingestEvents(ingestDeps, events),
    /** Runs a callback every time the worker sleeps (to simulate things happening while it waits). */
    onSleep: (fn: (ms: number) => void) => {
      onSleep = fn;
    },
    conversationId: () => [...db.conversations.values()][0]?.id ?? null,
  };
}
