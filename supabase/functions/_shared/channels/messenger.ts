// Messenger Platform calls (Graph API): login code exchange, Page list, webhook subscription, the
// Send API and the customer's name. Every function takes the fetch function as an argument, so tests
// can fake Meta. Page tokens go in the request body or an Authorization header. The one exception is
// Meta's own code-exchange endpoint, which takes GET parameters; those URLs are never logged.
import { withJitter } from "../timeouts.ts";
import type { HttpFetch, MessengerApi, SendOutcome } from "./types.ts";

export const SUBSCRIBED_FIELDS = ["messages", "messaging_postbacks", "message_echoes"] as const;

/** Permissions asked at login: Page list, sending and receiving, and the webhook subscription. */
export const LOGIN_SCOPES = ["pages_show_list", "pages_messaging", "pages_manage_metadata"] as const;

export interface GraphErrorInfo {
  code: number | null;
  subcode: number | null;
  message: string;
}

function graphBase(version: string): string {
  return `https://graph.facebook.com/${version}`;
}

// deno-lint-ignore no-explicit-any
function readGraphError(body: any): GraphErrorInfo {
  const e = body && typeof body === "object" ? body.error : null;
  return {
    code: typeof e?.code === "number" ? e.code : null,
    subcode: typeof e?.error_subcode === "number" ? e.error_subcode : null,
    message: typeof e?.message === "string" ? e.message.slice(0, 300) : "Unknown error from Meta.",
  };
}

async function readJson(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Sorts a failed Send API call into a kind the worker knows how to handle. */
export function classifySendFailure(status: number, error: GraphErrorInfo): Extract<SendOutcome, { ok: false }> {
  const base = { code: error.code, message: error.message };
  if (error.code === 190) return { ok: false, kind: "token_invalid", retryable: false, ...base };
  if (error.code === 10 && error.subcode === 2018278) return { ok: false, kind: "window_closed", retryable: false, ...base };
  if (error.code === 551 || (error.code === 100 && error.subcode === 2018001)) {
    return { ok: false, kind: "user_unavailable", retryable: false, ...base };
  }
  if (error.code === 10 || (error.code !== null && error.code >= 200 && error.code <= 299)) {
    return { ok: false, kind: "permission", retryable: false, ...base };
  }
  if (error.code !== null && [4, 17, 32, 613, 80006].includes(error.code)) {
    return { ok: false, kind: "rate_limited", retryable: true, ...base };
  }
  if (status >= 500 || error.code === 1 || error.code === 2) return { ok: false, kind: "transient", retryable: true, ...base };
  return { ok: false, kind: "rejected", retryable: false, ...base };
}

/** Splits a long reply at paragraph, line or sentence ends so each part fits one Messenger message. */
export function splitMessage(text: string, maxChars: number): string[] {
  const clean = text.trim();
  if (clean === "") return [];
  if (clean.length <= maxChars) return [clean];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    let cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"));
    if (cut < maxChars * 0.4) {
      cut = Math.max(window.lastIndexOf("। "), window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
      if (cut >= 0) cut += 1;
    }
    if (cut < maxChars * 0.4) cut = window.lastIndexOf(" ");
    if (cut < maxChars * 0.4) cut = maxChars;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest !== "") parts.push(rest);
  return parts.filter((p) => p !== "");
}

export function createMessengerApi(
  fetchFn: HttpFetch,
  graphVersion: string,
  sleep: (ms: number) => Promise<void>,
  maxChars = 1900,
): MessengerApi {
  const base = graphBase(graphVersion);

  async function sendOne(pageId: string, token: string, psid: string, text: string): Promise<SendOutcome> {
    let last: SendOutcome = { ok: false, kind: "transient", retryable: true, code: null, message: "No attempt made." };
    const waits = [0, 600, 2000];
    for (const wait of waits) {
      if (wait > 0) await sleep(withJitter(wait));
      try {
        const response = await fetchFn(`${base}/${encodeURIComponent(pageId)}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient: { id: psid },
            messaging_type: "RESPONSE",
            message: { text },
            access_token: token,
          }),
        });
        const body = (await readJson(response)) as { message_id?: string } | null;
        if (response.ok) return { ok: true, messageId: typeof body?.message_id === "string" ? body.message_id : null };
        last = classifySendFailure(response.status, readGraphError(body));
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
    async sendText({ pageId, token, psid, text }) {
      const parts = splitMessage(text, maxChars);
      if (parts.length === 0) return { ok: true, messageId: null };
      let messageId: string | null = null;
      for (const part of parts) {
        const outcome = await sendOne(pageId, token, psid, part);
        if (!outcome.ok) return outcome;
        messageId = outcome.messageId;
      }
      return { ok: true, messageId };
    },

    async fetchName({ token, psid }) {
      try {
        const response = await fetchFn(`${base}/${encodeURIComponent(psid)}?fields=name`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return null;
        const body = (await readJson(response)) as { name?: unknown } | null;
        const name = typeof body?.name === "string" ? body.name.trim() : "";
        return name !== "" ? name.slice(0, 120) : null;
      } catch {
        return null;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Facebook login (server side). Used by the facebook-callback and channels functions.
// ---------------------------------------------------------------------------

export interface PageGrant {
  id: string;
  name: string;
  accessToken: string;
}

export function buildLoginUrl(args: {
  appId: string;
  redirectUri: string;
  state: string;
  graphVersion: string;
  loginConfigId: string | null;
}): string {
  const params = new URLSearchParams({ client_id: args.appId, redirect_uri: args.redirectUri, state: args.state, response_type: "code" });
  if (args.loginConfigId) params.set("config_id", args.loginConfigId);
  else params.set("scope", LOGIN_SCOPES.join(","));
  return `https://www.facebook.com/${args.graphVersion}/dialog/oauth?${params.toString()}`;
}

export class MetaApiError extends Error {
  // Declared as a field, not a constructor parameter property: Node's strip-types mode (used by the
  // tests) does not support parameter properties.
  readonly code: number | null;

  constructor(message: string, code: number | null) {
    super(message);
    this.name = "MetaApiError";
    this.code = code;
  }
}

async function graphGet(fetchFn: HttpFetch, url: string, token?: string): Promise<Record<string, unknown>> {
  const response = await fetchFn(url, { method: "GET", headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const body = (await readJson(response)) as Record<string, unknown> | null;
  if (!response.ok || !body) {
    const info = readGraphError(body);
    throw new MetaApiError(info.message, info.code);
  }
  return body;
}

/** Turns the code Facebook sent to the callback into a long-lived user token, then lists the Pages. */
export async function exchangeLoginCode(
  fetchFn: HttpFetch,
  meta: { appId: string; appSecret: string; graphVersion: string },
  code: string,
  redirectUri: string,
): Promise<{ fbUserId: string; pages: PageGrant[] }> {
  const base = graphBase(meta.graphVersion);

  const short = await graphGet(
    fetchFn,
    `${base}/oauth/access_token?${new URLSearchParams({ client_id: meta.appId, client_secret: meta.appSecret, redirect_uri: redirectUri, code })}`,
  );
  const shortToken = typeof short.access_token === "string" ? short.access_token : "";
  if (!shortToken) throw new MetaApiError("Facebook did not return an access token.", null);

  // A long-lived user token makes the Page tokens that come from it long-lived too.
  const long = await graphGet(
    fetchFn,
    `${base}/oauth/access_token?${new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: meta.appId,
      client_secret: meta.appSecret,
      fb_exchange_token: shortToken,
    })}`,
  );
  const userToken = typeof long.access_token === "string" && long.access_token ? long.access_token : shortToken;

  const me = await graphGet(fetchFn, `${base}/me?fields=id`, userToken);
  const fbUserId = typeof me.id === "string" ? me.id : "";
  if (!fbUserId) throw new MetaApiError("Facebook did not return the user id.", null);

  const pages: PageGrant[] = [];
  let next: string | null = `${base}/me/accounts?${new URLSearchParams({ fields: "id,name,access_token", limit: "100" })}`;
  for (let guard = 0; next && guard < 5; guard++) {
    const page = await graphGet(fetchFn, next, userToken);
    const data = Array.isArray(page.data) ? page.data : [];
    for (const row of data as Array<Record<string, unknown>>) {
      if (typeof row.id === "string" && typeof row.name === "string" && typeof row.access_token === "string") {
        pages.push({ id: row.id, name: row.name, accessToken: row.access_token });
      }
    }
    const paging = page.paging as { next?: unknown } | undefined;
    next = typeof paging?.next === "string" && paging.next.startsWith("https://graph.facebook.com/") ? paging.next : null;
  }
  return { fbUserId, pages };
}

/** Subscribes our app to the Page's messages. Needs a Page token. */
export async function subscribePage(
  fetchFn: HttpFetch,
  graphVersion: string,
  pageId: string,
  pageToken: string,
): Promise<void> {
  const response = await fetchFn(`${graphBase(graphVersion)}/${encodeURIComponent(pageId)}/subscribed_apps`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscribed_fields: SUBSCRIBED_FIELDS.join(","), access_token: pageToken }),
  });
  const body = await readJson(response);
  if (!response.ok) {
    const info = readGraphError(body);
    throw new MetaApiError(info.message, info.code);
  }
}

/** Takes our app off the Page. Failure is returned, not thrown: disconnecting must always finish locally. */
export async function unsubscribePage(
  fetchFn: HttpFetch,
  graphVersion: string,
  pageId: string,
  pageToken: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetchFn(`${graphBase(graphVersion)}/${encodeURIComponent(pageId)}/subscribed_apps`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: pageToken }),
    });
    if (response.ok) return { ok: true };
    return { ok: false, error: readGraphError(await readJson(response)).message };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 200) : "Request failed." };
  }
}
