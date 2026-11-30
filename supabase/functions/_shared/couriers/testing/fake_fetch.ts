// A scripted stand-in for a courier's server. Routes are matched by method and a word in the address;
// every call is recorded so tests can check what was sent (and that nothing was sent).
import type { HttpFetch } from "../types.ts";

export interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface Reply {
  status?: number;
  body?: unknown;
  /** Throw instead of answering: the server cannot be reached. */
  throws?: boolean;
}

export interface Route {
  method?: string;
  /** Matched against the full address. */
  match: string | RegExp;
  /** One reply, or a list used one by one (the last one repeats). */
  reply: Reply | Reply[] | ((call: Recorded) => Reply);
}

export function fakeFetch(routes: Route[]): { fetch: HttpFetch; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const used = new Map<Route, number>();
  const fetch: HttpFetch = async (url, init) => {
    const call: Recorded = {
      method: init?.method ?? "GET",
      url,
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes.find((r) =>
      (r.method === undefined || r.method === call.method) &&
      (typeof r.match === "string" ? url.includes(r.match) : r.match.test(url))
    );
    let reply: Reply = { status: 404, body: { message: "not found" } };
    if (route) {
      if (typeof route.reply === "function") reply = route.reply(call);
      else if (Array.isArray(route.reply)) {
        const index = Math.min(used.get(route) ?? 0, route.reply.length - 1);
        used.set(route, (used.get(route) ?? 0) + 1);
        reply = route.reply[index];
      } else reply = route.reply;
    }
    if (reply.throws) throw new Error("network down");
    const status = reply.status ?? 200;
    const text = reply.body === undefined ? "" : JSON.stringify(reply.body);
    return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
  };
  return { fetch, calls };
}
