// Connecting and disconnecting a Facebook Page. The steps:
//   1. The app asks for a login (startFacebookLogin) and opens the returned Facebook URL.
//   2. Facebook sends the browser to the facebook-callback function (handleFacebookCallback), which
//      exchanges the code on the server and keeps the Pages and their tokens, encrypted.
//   3. The app polls (getLoginStatus), shows the Pages, and the owner picks one (connectPage).
// Page tokens never reach the app. All of it lives behind small interfaces so it can be tested.
import { randomHex } from "./crypto.ts";
import {
  buildLoginUrl,
  exchangeLoginCode,
  MetaApiError,
  subscribePage,
  unsubscribePage,
} from "./messenger.ts";
import type { MetaConfig } from "./config.ts";
import type { ChannelDb, ChannelRecord, HttpFetch } from "./types.ts";
import { PageAlreadyConnectedError } from "./types.ts";

export const LOGIN_TTL_MS = 15 * 60_000;

export interface ConnectDeps {
  channels: ChannelDb;
  meta: MetaConfig;
  fetchFn: HttpFetch;
  encrypt(plain: string): Promise<string>;
  decrypt(stored: string): Promise<string>;
  getToken(channelId: string): Promise<string | null>;
  now: () => Date;
  /** The exact address registered in Facebook Login as a valid OAuth redirect (the facebook-callback function). */
  redirectUri: string;
  /** For server logs. Never receives tokens or codes. */
  log?: (message: string) => void;
}

export type Failure = { ok: false; error: string };

export async function startFacebookLogin(
  deps: ConnectDeps,
  shopId: string,
): Promise<{ ok: true; stateId: string; loginUrl: string; expiresInSeconds: number } | Failure> {
  const nonce = randomHex(32);
  const expiresAt = new Date(deps.now().getTime() + LOGIN_TTL_MS).toISOString();
  const record = await deps.channels.createOAuthState({ shopId, nonce, expiresAt });
  const loginUrl = buildLoginUrl({
    appId: deps.meta.appId,
    redirectUri: deps.redirectUri,
    state: nonce,
    graphVersion: deps.meta.graphVersion,
    loginConfigId: deps.meta.loginConfigId,
  });
  return { ok: true, stateId: record.id, loginUrl, expiresInSeconds: LOGIN_TTL_MS / 1000 };
}

/** Where the browser is sent after Facebook calls back. The static page explains each outcome. */
export type CallbackOutcome = "ok" | "cancelled" | "no_pages" | "expired" | "failed";

export async function handleFacebookCallback(
  deps: ConnectDeps,
  params: { state: string | null; code: string | null; error: string | null },
): Promise<CallbackOutcome> {
  if (!params.state) return "expired";
  const record = await deps.channels.getOAuthStateByNonce(params.state);
  if (!record || record.kind === "whatsapp" || record.status !== "waiting" || new Date(record.expiresAt).getTime() < deps.now().getTime()) {
    return "expired";
  }

  if (params.error) {
    await deps.channels.updateOAuthState(record.id, { status: "error", error: "Facebook login was cancelled." });
    return "cancelled";
  }
  if (!params.code) {
    await deps.channels.updateOAuthState(record.id, { status: "error", error: "Facebook did not send a login code. Try again." });
    return "failed";
  }

  try {
    const { fbUserId, pages } = await exchangeLoginCode(deps.fetchFn, deps.meta, params.code, deps.redirectUri);
    if (pages.length === 0) {
      await deps.channels.updateOAuthState(record.id, {
        status: "error",
        error: "Facebook did not share any Page. Start again and select the Page you want to connect.",
      });
      return "no_pages";
    }
    const pagesCiphertext = await deps.encrypt(JSON.stringify(pages.map((p) => ({ id: p.id, name: p.name, access_token: p.accessToken }))));
    await deps.channels.updateOAuthState(record.id, { status: "ready", fbUserId, pagesCiphertext, error: null });
    return "ok";
  } catch (error) {
    // Log what kind of failure it was, never the code or a token.
    deps.log?.(`facebook callback failed: ${error instanceof MetaApiError ? `meta error ${error.code ?? "?"}: ${error.message}` : "unexpected error"}`);
    await deps.channels.updateOAuthState(record.id, { status: "error", error: "Facebook could not complete the login. Try again." });
    return "failed";
  }
}

export interface LoginPage {
  id: string;
  name: string;
  /** Whether the Page is already connected: to this shop, or to a different one. */
  connected: "this_shop" | "other_shop" | null;
}

export type LoginStatus =
  | { status: "waiting" }
  | { status: "expired" }
  | { status: "error"; error: string }
  | { status: "ready"; pages: LoginPage[] };

interface StoredPage {
  id: string;
  name: string;
  access_token: string;
}

async function readPages(deps: ConnectDeps, ciphertext: string | null): Promise<StoredPage[]> {
  if (!ciphertext) return [];
  try {
    const parsed = JSON.parse(await deps.decrypt(ciphertext));
    return Array.isArray(parsed) ? (parsed as StoredPage[]) : [];
  } catch {
    return [];
  }
}

export async function getLoginStatus(deps: ConnectDeps, shopId: string, stateId: string): Promise<LoginStatus> {
  const record = await deps.channels.getOAuthState(stateId, shopId);
  if (!record || new Date(record.expiresAt).getTime() < deps.now().getTime()) return { status: "expired" };
  if (record.status === "waiting") return { status: "waiting" };
  if (record.status === "error") return { status: "error", error: record.error ?? "Facebook login failed." };

  const stored = await readPages(deps, record.pagesCiphertext);
  const pages: LoginPage[] = [];
  for (const page of stored) {
    const existing = await deps.channels.findChannelByPage(page.id);
    pages.push({
      id: page.id,
      name: page.name,
      connected: existing ? (existing.shopId === shopId ? "this_shop" : "other_shop") : null,
    });
  }
  return { status: "ready", pages };
}

export async function connectPage(
  deps: ConnectDeps,
  shopId: string,
  stateId: string,
  pageId: string,
): Promise<{ ok: true; channelId: string; name: string } | Failure> {
  const record = await deps.channels.getOAuthState(stateId, shopId);
  if (!record || new Date(record.expiresAt).getTime() < deps.now().getTime()) {
    return { ok: false, error: "The Facebook login expired. Start the connection again." };
  }
  if (record.status !== "ready") return { ok: false, error: "The Facebook login is not finished yet." };

  const page = (await readPages(deps, record.pagesCiphertext)).find((p) => p.id === pageId);
  if (!page) return { ok: false, error: "That Page was not shared during the Facebook login." };

  const existing = await deps.channels.findChannelByPage(pageId);
  if (existing && existing.shopId !== shopId) {
    return { ok: false, error: "This Page is already connected to another EZ Sales AI shop." };
  }

  // Renewing a connection that needs reconnecting does not use up another place in the plan.
  if (!existing) {
    const [active, limit] = await Promise.all([deps.channels.countActiveChannels(shopId), deps.channels.getChannelLimit(shopId)]);
    if (active >= limit) {
      return {
        ok: false,
        error: `Your plan allows ${limit} connected ${limit === 1 ? "Page" : "Pages"}. Disconnect one first, or change your plan on the website.`,
      };
    }
  }

  try {
    await subscribePage(deps.fetchFn, deps.meta.graphVersion, page.id, page.access_token);
  } catch (error) {
    const detail = error instanceof MetaApiError ? error.message : "unexpected error";
    deps.log?.(`subscribe failed for a Page: ${detail}`);
    return { ok: false, error: `Facebook did not allow EZ Sales AI to receive messages for this Page (${detail}).` };
  }

  try {
    const reuse = existing ?? (await deps.channels.findReusableChannel(shopId, pageId));
    const channel = await deps.channels.saveConnectedChannel({
      reuseId: reuse ? reuse.id : null,
      shopId,
      pageId: page.id,
      name: page.name,
      fbUserId: record.fbUserId ?? "",
      ciphertext: await deps.encrypt(page.access_token),
    });
    await deps.channels.deleteOAuthState(record.id);
    return { ok: true, channelId: channel.id, name: channel.name };
  } catch (error) {
    if (error instanceof PageAlreadyConnectedError) {
      return { ok: false, error: "This Page is already connected to another EZ Sales AI shop." };
    }
    throw error;
  }
}

/**
 * Stops the AI on a channel at once: waiting messages are dropped unread, the token is deleted and
 * Facebook is told to stop sending (best effort: it is deleted here either way).
 */
export async function disconnectChannelFlow(
  deps: ConnectDeps,
  channel: ChannelRecord,
): Promise<{ unsubscribed: boolean }> {
  let unsubscribed = false;
  if (channel.status !== "disconnected") {
    try {
      const token = await deps.getToken(channel.id);
      if (token) unsubscribed = (await unsubscribePage(deps.fetchFn, deps.meta.graphVersion, channel.externalId, token)).ok;
    } catch {
      // A token that cannot be read or used is deleted below anyway.
    }
  }
  await deps.channels.disconnectChannel(channel.id);
  return { unsubscribed };
}

/** Meta's data deletion (or deauthorize) call for one Facebook user: disconnect everything they connected. */
export async function handleDataDeletion(
  deps: ConnectDeps,
  fbUserId: string,
  kind: "deletion" | "deauthorize",
): Promise<{ code: string; removed: number }> {
  const channels = await deps.channels.listChannelsByFbUser(fbUserId);
  for (const channel of channels) await disconnectChannelFlow(deps, channel);
  const code = randomHex(12);
  await deps.channels.recordDeletionRequest({ code, kind, channelsRemoved: channels.length });
  return { code, removed: channels.length };
}
