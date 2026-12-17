// Connecting and disconnecting a WhatsApp number with Embedded Signup. The steps:
//   1. The app asks for a signup (startWhatsAppSignup) and opens the returned address (a static page).
//   2. The page runs Meta's Embedded Signup in the browser and sends the result (the code, the business
//      account id and the phone number id) to the whatsapp-connect function (completeWhatsAppSignup).
//      The secret "nonce" in the address is what allows that call: it was handed out to the signed-in owner.
//   3. The server exchanges the code for a token, subscribes the account to the app's webhook, registers the
//      number (a number that also runs in the WhatsApp Business app is not registered again), saves the
//      channel with the encrypted token and tells the app (getWhatsAppSignupStatus).
// The token never reaches the app or the browser page.
import type { MetaConfig } from "../channels/config.ts";
import { randomHex } from "../channels/crypto.ts";
import { type ChannelDb, type ChannelRecord, PageAlreadyConnectedError } from "../channels/types.ts";
import type { SignupConfig } from "./config.ts";
import type { WhatsAppApi, WhatsAppDb } from "./types.ts";

export const SIGNUP_TTL_MS = 30 * 60_000;

export interface WaConnectDeps {
  channels: ChannelDb;
  wa: WhatsAppDb;
  api: WhatsAppApi;
  meta: MetaConfig;
  signup: SignupConfig;
  encrypt(plain: string): Promise<string>;
  getToken(channelId: string): Promise<string | null>;
  now: () => Date;
  /** The address of the static signup page, for example https://app.example.com/wa-connect.html. */
  pageUrl: string;
  /** The address of the whatsapp-connect function, which the page sends its result to. */
  apiUrl: string;
  log?: (message: string) => void;
}

export type Failure = { ok: false; error: string };

export async function startWhatsAppSignup(
  deps: WaConnectDeps,
  shopId: string,
): Promise<{ ok: true; stateId: string; connectUrl: string; expiresInSeconds: number } | Failure> {
  const nonce = randomHex(32);
  const expiresAt = new Date(deps.now().getTime() + SIGNUP_TTL_MS).toISOString();
  const record = await deps.channels.createOAuthState({ shopId, nonce, expiresAt, kind: "whatsapp" });
  return { ok: true, stateId: record.id, connectUrl: `${deps.pageUrl}?n=${nonce}&f=${encodeURIComponent(deps.apiUrl)}`, expiresInSeconds: SIGNUP_TTL_MS / 1000 };
}

/** What the static page needs to start Embedded Signup. Only public values; nothing secret. */
export async function getSignupPageConfig(
  deps: WaConnectDeps,
  nonce: string,
): Promise<{ ok: true; appId: string; configId: string; graphVersion: string; coexistence: boolean } | Failure> {
  const record = await deps.channels.getOAuthStateByNonce(nonce);
  if (!record || record.kind !== "whatsapp" || record.status !== "waiting" || new Date(record.expiresAt).getTime() < deps.now().getTime()) {
    return { ok: false, error: "This link has expired. Go back to the EZ Sales AI app and start again." };
  }
  return { ok: true, appId: deps.signup.appId, configId: deps.signup.configId, graphVersion: deps.signup.graphVersion, coexistence: deps.signup.coexistence };
}

export interface SignupResult {
  /** FINISH (new number), FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING (number from the WhatsApp Business app), CANCEL or ERROR. */
  event: string;
  code: string | null;
  wabaId: string | null;
  phoneNumberId: string | null;
  errorMessage?: string | null;
}

const ID = /^\d{1,40}$/;

/** A 6 digit two-step verification PIN for registering a number. Kept (encrypted) so it can be reused. */
function newPin(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

export async function completeWhatsAppSignup(deps: WaConnectDeps, nonce: string, result: SignupResult): Promise<{ ok: true } | Failure> {
  const record = await deps.channels.getOAuthStateByNonce(nonce);
  if (!record || record.kind !== "whatsapp" || record.status !== "waiting" || new Date(record.expiresAt).getTime() < deps.now().getTime()) {
    return { ok: false, error: "This link has expired. Go back to the EZ Sales AI app and start again." };
  }
  const stop = async (error: string): Promise<Failure> => {
    await deps.channels.updateOAuthState(record.id, { status: "error", error });
    return { ok: false, error };
  };

  if (result.event === "CANCEL") return await stop("The WhatsApp signup was cancelled.");
  if (result.event === "ERROR") return await stop("WhatsApp could not finish the signup. Try again.");
  const coexistence = result.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
  if (!result.code || !result.wabaId || !result.phoneNumberId || !ID.test(result.wabaId) || !ID.test(result.phoneNumberId)) {
    return await stop("WhatsApp did not return the business account and number. Start again and finish every step.");
  }

  const exchanged = await deps.api.exchangeCode(result.code);
  if (!exchanged.ok) {
    deps.log?.(`whatsapp code exchange failed: meta error ${exchanged.code ?? "?"}: ${exchanged.error}`);
    return await stop("WhatsApp could not confirm the signup. Start again.");
  }
  const token = exchanged.value;

  const existing = await deps.wa.findChannelByPhone(result.phoneNumberId);
  if (existing && existing.shopId !== record.shopId) return await stop("This number is already connected to another EZ Sales AI shop.");
  if (!existing) {
    const [active, limit] = await Promise.all([deps.channels.countActiveChannels(record.shopId), deps.channels.getChannelLimit(record.shopId)]);
    if (active >= limit) {
      return await stop(`Your plan allows ${limit} connected ${limit === 1 ? "channel" : "channels"}. Disconnect one first, or change your plan on the website.`);
    }
  }

  const subscribed = await deps.api.subscribeWaba(result.wabaId, token);
  if (!subscribed.ok) {
    deps.log?.(`whatsapp subscribe failed: meta error ${subscribed.code ?? "?"}: ${subscribed.error}`);
    return await stop(`WhatsApp did not allow EZ Sales AI to receive messages for this account (${subscribed.error}).`);
  }

  // A number that keeps running in the WhatsApp Business app is already registered. A new number is
  // registered here, with a PIN that is kept (encrypted) for later.
  let pin: string | null = null;
  if (!coexistence) {
    pin = newPin();
    const registered = await deps.api.registerPhone(result.phoneNumberId, token, pin);
    if (!registered.ok) {
      deps.log?.(`whatsapp register failed: meta error ${registered.code ?? "?"}: ${registered.error}`);
      return await stop(`WhatsApp could not register the number (${registered.error}).`);
    }
  }

  const info = await deps.api.getPhoneInfo(result.phoneNumberId, token);
  const phone = info.ok ? info.value : null;
  const name = phone?.verifiedName ?? phone?.displayPhone ?? "WhatsApp number";

  let channel: ChannelRecord;
  try {
    const reuse = existing ?? (await deps.wa.findReusableChannel(record.shopId, result.phoneNumberId));
    channel = await deps.wa.saveWhatsAppChannel({
      reuseId: reuse ? reuse.id : null,
      shopId: record.shopId,
      phoneNumberId: result.phoneNumberId,
      wabaId: result.wabaId,
      displayPhone: phone?.displayPhone ?? null,
      name,
      nameStatus: phone?.nameStatus ?? null,
      coexistence: coexistence || phone?.onBusinessApp === true,
      ciphertext: await deps.encrypt(token),
      pinCiphertext: pin ? await deps.encrypt(pin) : null,
    });
  } catch (error) {
    if (error instanceof PageAlreadyConnectedError) return await stop("This number is already connected to another EZ Sales AI shop.");
    throw error;
  }
  await deps.channels.updateOAuthState(record.id, { status: "ready", error: null, resultChannelId: channel.id });
  return { ok: true };
}

export type SignupStatus =
  | { status: "waiting" }
  | { status: "expired" }
  | { status: "error"; error: string }
  | { status: "ready"; channelId: string; name: string };

export async function getWhatsAppSignupStatus(deps: WaConnectDeps, shopId: string, stateId: string): Promise<SignupStatus> {
  const record = await deps.channels.getOAuthState(stateId, shopId);
  if (!record || record.kind !== "whatsapp" || new Date(record.expiresAt).getTime() < deps.now().getTime()) return { status: "expired" };
  if (record.status === "waiting") return { status: "waiting" };
  if (record.status === "error") return { status: "error", error: record.error ?? "The WhatsApp signup failed." };
  const channel = record.resultChannelId ? await deps.channels.getChannel(record.resultChannelId) : null;
  if (!channel || channel.shopId !== shopId) return { status: "error", error: "The number was connected but could not be found." };
  await deps.channels.deleteOAuthState(record.id);
  return { status: "ready", channelId: channel.id, name: channel.name };
}

/** Reads the number's display name status (and shown number) from Meta again and saves it. */
export async function refreshWhatsAppInfo(
  deps: Pick<WaConnectDeps, "wa" | "api" | "getToken">,
  channel: ChannelRecord,
): Promise<{ ok: true; nameStatus: string | null } | Failure> {
  const token = await deps.getToken(channel.id);
  if (!token) return { ok: false, error: "This number has no saved connection. Connect it again." };
  const info = await deps.api.getPhoneInfo(channel.externalId, token);
  if (!info.ok) return { ok: false, error: `WhatsApp did not answer (${info.error}).` };
  await deps.wa.setPhoneInfo(channel.id, {
    displayPhone: info.value.displayPhone ?? undefined,
    nameStatus: info.value.nameStatus ?? undefined,
    coexistence: info.value.onBusinessApp === true ? true : undefined,
  });
  return { ok: true, nameStatus: info.value.nameStatus };
}

/**
 * Stops the AI on a WhatsApp channel at once. The token is deleted and waiting messages are dropped unread.
 * Meta is told to stop sending only when no other number of the same business account is still connected,
 * because the subscription belongs to the account.
 */
export async function disconnectWhatsAppChannel(
  deps: Pick<WaConnectDeps, "channels" | "wa" | "api" | "getToken">,
  channel: ChannelRecord,
): Promise<{ unsubscribed: boolean }> {
  let unsubscribed = false;
  if (channel.status !== "disconnected" && channel.wabaId) {
    try {
      const others = await deps.wa.countOtherActiveInWaba(channel.wabaId, channel.id);
      const token = await deps.getToken(channel.id);
      if (others === 0 && token) unsubscribed = (await deps.api.unsubscribeWaba(channel.wabaId, token)).ok;
    } catch {
      // A token that cannot be read or used is deleted below anyway.
    }
  }
  await deps.channels.disconnectChannel(channel.id);
  return { unsubscribed };
}
