// WhatsApp Cloud API calls (Graph API): signup code exchange, webhook subscription of the business
// account, number registration, number info, sending text and opening customer media. Every function
// takes the fetch functions as arguments, so tests can fake Meta. Tokens go in an Authorization header,
// never in a URL. The one exception is Meta's code-exchange endpoint, which takes GET parameters; its URL
// is never logged.
import type { MetaConfig } from "../channels/config.ts";
import { splitMessage } from "../channels/messenger.ts";
import type { SendOutcome } from "../channels/types.ts";
import { downloadMedia, isMetaMediaUrl, type MediaFetch } from "../media/fetch.ts";
import type { ApiResult, HttpFetch, PhoneInfo, WhatsAppApi } from "./types.ts";

/** Webhook fields the Meta app subscribes to (set once in the app dashboard; see docs/META_SETUP.md). */
export const WHATSAPP_WEBHOOK_FIELDS = ["messages", "smb_message_echoes", "phone_number_name_update", "history", "smb_app_state_sync"] as const;

interface GraphError {
  code: number | null;
  subcode: number | null;
  message: string;
}

// deno-lint-ignore no-explicit-any
function readGraphError(body: any): GraphError {
  const e = body && typeof body === "object" ? body.error : null;
  const detail = typeof e?.error_data?.details === "string" ? ` ${e.error_data.details}` : "";
  return {
    code: typeof e?.code === "number" ? e.code : null,
    subcode: typeof e?.error_subcode === "number" ? e.error_subcode : null,
    message: typeof e?.message === "string" ? `${e.message}${detail}`.slice(0, 300) : "Unknown error from Meta.",
  };
}

async function readJson(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Sorts a failed WhatsApp send into a kind the worker knows how to handle. */
export function classifyWhatsAppFailure(status: number, error: GraphError): Extract<SendOutcome, { ok: false }> {
  const base = { code: error.code, message: error.message };
  // 131047: more than 24 hours since the customer's last message (free-form text is not allowed any more).
  if (error.code === 131047 || error.code === 131049) return { ok: false, kind: "window_closed", retryable: false, ...base };
  // 131026: the message could not be delivered (not on WhatsApp, old app version, blocked the business ...).
  if (error.code === 131026) return { ok: false, kind: "user_unavailable", retryable: false, ...base };
  if (error.code === 190 || error.code === 102) return { ok: false, kind: "token_invalid", retryable: false, ...base };
  // 131031: account locked, 133010: number not registered, 200-299: missing permission.
  if (error.code === 131031 || error.code === 133010 || (error.code !== null && error.code >= 200 && error.code <= 299)) {
    return { ok: false, kind: "permission", retryable: false, ...base };
  }
  // 130429: too many messages per second, 131056: too many to the same customer, 80007: account rate limit, 4/17/613 Graph limits.
  if (error.code !== null && [130429, 131056, 80007, 4, 17, 32, 613].includes(error.code)) {
    return { ok: false, kind: "rate_limited", retryable: true, ...base };
  }
  if (status >= 500 || error.code === 131000 || error.code === 131016 || error.code === 1 || error.code === 2) {
    return { ok: false, kind: "transient", retryable: true, ...base };
  }
  return { ok: false, kind: "rejected", retryable: false, ...base };
}

export function createWhatsAppApi(
  fetchFn: HttpFetch,
  mediaFetch: MediaFetch,
  meta: MetaConfig,
  sleep: (ms: number) => Promise<void>,
  maxChars = 1900,
): WhatsAppApi {
  const base = `https://graph.facebook.com/${meta.graphVersion}`;
  const authHeaders = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

  async function post(path: string, token: string, body: unknown): Promise<{ ok: boolean; status: number; json: unknown }> {
    const response = await fetchFn(`${base}/${path}`, { method: "POST", headers: authHeaders(token), body: JSON.stringify(body) });
    return { ok: response.ok, status: response.status, json: await readJson(response) };
  }

  function failure(json: unknown): { ok: false; error: string; code: number | null } {
    const e = readGraphError(json);
    return { ok: false, error: e.message, code: e.code };
  }

  async function sendOne(phoneNumberId: string, token: string, to: string, text: string): Promise<SendOutcome> {
    let last: SendOutcome = { ok: false, kind: "transient", retryable: true, code: null, message: "No attempt made." };
    for (const wait of [0, 600, 2000]) {
      if (wait > 0) await sleep(wait);
      try {
        const r = await post(`${encodeURIComponent(phoneNumberId)}/messages`, token, {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { preview_url: false, body: text },
        });
        if (r.ok) {
          // deno-lint-ignore no-explicit-any
          const id = (r.json as any)?.messages?.[0]?.id;
          return { ok: true, messageId: typeof id === "string" ? id : null };
        }
        last = classifyWhatsAppFailure(r.status, readGraphError(r.json));
      } catch (error) {
        last = {
          ok: false,
          kind: "transient",
          retryable: true,
          code: null,
          message: error instanceof Error ? error.message.slice(0, 200) : "Network error.",
        };
      }
      if (!last.ok && !last.retryable) return last;
    }
    return last;
  }

  return {
    async sendText({ phoneNumberId, token, to, text }) {
      const parts = splitMessage(text, maxChars);
      if (parts.length === 0) return { ok: true, messageId: null };
      let messageId: string | null = null;
      for (const part of parts) {
        const outcome = await sendOne(phoneNumberId, token, to, part);
        if (!outcome.ok) return outcome;
        messageId = outcome.messageId;
      }
      return { ok: true, messageId };
    },

    async exchangeCode(code) {
      const params = new URLSearchParams({ client_id: meta.appId, client_secret: meta.appSecret, code });
      try {
        const response = await fetchFn(`${base}/oauth/access_token?${params.toString()}`, { method: "GET" });
        const json = (await readJson(response)) as { access_token?: unknown } | null;
        if (!response.ok) return failure(json);
        if (typeof json?.access_token !== "string" || json.access_token === "") {
          return { ok: false, error: "Meta did not return an access token.", code: null };
        }
        return { ok: true, value: json.access_token };
      } catch {
        return { ok: false, error: "Could not reach Meta.", code: null };
      }
    },

    async subscribeWaba(wabaId, token) {
      try {
        const r = await post(`${encodeURIComponent(wabaId)}/subscribed_apps`, token, {});
        return r.ok ? { ok: true, value: true } : failure(r.json);
      } catch {
        return { ok: false, error: "Could not reach Meta.", code: null };
      }
    },

    async unsubscribeWaba(wabaId, token) {
      try {
        const response = await fetchFn(`${base}/${encodeURIComponent(wabaId)}/subscribed_apps`, { method: "DELETE", headers: authHeaders(token) });
        return response.ok ? { ok: true, value: true } : failure(await readJson(response));
      } catch {
        return { ok: false, error: "Could not reach Meta.", code: null };
      }
    },

    async registerPhone(phoneNumberId, token, pin) {
      try {
        const r = await post(`${encodeURIComponent(phoneNumberId)}/register`, token, { messaging_product: "whatsapp", pin });
        return r.ok ? { ok: true, value: true } : failure(r.json);
      } catch {
        return { ok: false, error: "Could not reach Meta.", code: null };
      }
    },

    async getPhoneInfo(phoneNumberId, token): Promise<ApiResult<PhoneInfo>> {
      try {
        const fields = "display_phone_number,verified_name,name_status,is_on_biz_app";
        const response = await fetchFn(`${base}/${encodeURIComponent(phoneNumberId)}?fields=${fields}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = (await readJson(response)) as Record<string, unknown> | null;
        if (!response.ok) return failure(json);
        const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null);
        return {
          ok: true,
          value: {
            displayPhone: text(json?.display_phone_number, 40),
            verifiedName: text(json?.verified_name, 200),
            nameStatus: text(json?.name_status, 40),
            onBusinessApp: typeof json?.is_on_biz_app === "boolean" ? json.is_on_biz_app : null,
          },
        };
      } catch {
        return { ok: false, error: "Could not reach Meta.", code: null };
      }
    },

    async downloadMedia({ token, mediaId, maxBytes, timeoutMs }) {
      // Step 1: ask Meta for the short-lived link (valid about 5 minutes).
      let url: string;
      try {
        const response = await fetchFn(`${base}/${encodeURIComponent(mediaId)}`, { method: "GET", headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) return { ok: false, reason: "http_error" };
        const json = (await readJson(response)) as { url?: unknown; file_size?: unknown } | null;
        if (typeof json?.url !== "string" || !isMetaMediaUrl(json.url)) return { ok: false, reason: "bad_url" };
        if (typeof json.file_size === "number" && json.file_size > maxBytes) return { ok: false, reason: "too_large" };
        url = json.url;
      } catch {
        return { ok: false, reason: "network" };
      }
      // Step 2: download the file. WhatsApp links need the token; they are only ever sent to Meta's hosts.
      return await downloadMedia(mediaFetch, url, maxBytes, timeoutMs, { Authorization: `Bearer ${token}` });
    },
  };
}
