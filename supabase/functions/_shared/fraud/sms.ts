// Sends the one SMS the customer appeal needs: a six-digit code to the customer's own number.
//
// The SMS provider is not chosen yet (a decision for the owner, see docs/phases/PHASE-8.md), so this
// is a generic HTTP gateway driven by function secrets: the address, the headers and a body template
// with the placeholders {to}, {to_intl}, {to_local} and {message}. Without SMS_GATEWAY_URL and
// SMS_GATEWAY_BODY the customer appeal page says it is not available and nothing is sent.
//
// The number and the message (which holds the code) are never logged, and neither is the provider's
// answer: only the HTTP status.

export interface SmsSender {
  /** true when the gateway accepted the message. */
  send(phone: string, text: string): Promise<boolean>;
}

export interface SmsConfig {
  url: string;
  method: "POST" | "GET";
  format: "json" | "form";
  headers: Record<string, string>;
  /** Flat template; every string value may hold {to}, {to_intl}, {to_local} and {message}. */
  body: Record<string, string | number | boolean>;
  /** If set, the provider's answer must contain this text to count as sent. */
  okText: string | null;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function asObject(text: string | undefined): Record<string, unknown> | null {
  if (!text || text.trim() === "") return null;
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Reads the gateway settings from the environment. null means "not set up". */
export function smsConfigFromEnv(get: (name: string) => string | undefined): SmsConfig | null {
  const url = (get("SMS_GATEWAY_URL") ?? "").trim();
  if (!/^https:\/\//i.test(url)) return null;
  const body = asObject(get("SMS_GATEWAY_BODY"));
  if (!body) return null;

  const flat: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") flat[key] = value;
  }
  if (!Object.values(flat).some((v) => typeof v === "string" && v.includes("{message}"))) return null;

  const rawHeaders = asObject(get("SMS_GATEWAY_HEADERS")) ?? {};
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) if (typeof value === "string") headers[key] = value;

  const method = (get("SMS_GATEWAY_METHOD") ?? "POST").trim().toUpperCase() === "GET" ? "GET" : "POST";
  const format = (get("SMS_GATEWAY_FORMAT") ?? "json").trim().toLowerCase() === "form" ? "form" : "json";
  const okText = (get("SMS_GATEWAY_OK_TEXT") ?? "").trim();
  return { url, method, format, headers, body: flat, okText: okText === "" ? null : okText };
}

/** Fills {to}, {to_intl}, {to_local} and {message} in a template value. */
export function fillTemplate(value: string, vars: { phone: string; text: string }): string {
  const digits = vars.phone.replace(/\D/g, ""); // 8801XXXXXXXXX
  const local = digits.startsWith("880") ? `0${digits.slice(3)}` : digits;
  return value
    .split("{to_intl}").join(digits)
    .split("{to_local}").join(local)
    .split("{to}").join(vars.phone)
    .split("{message}").join(vars.text);
}

export function createSmsSender(config: SmsConfig, fetchFn: FetchLike = (url, init) => fetch(url, init)): SmsSender {
  return {
    async send(phone: string, text: string): Promise<boolean> {
      const filled: Record<string, string | number | boolean> = {};
      for (const [key, value] of Object.entries(config.body)) {
        filled[key] = typeof value === "string" ? fillTemplate(value, { phone, text }) : value;
      }

      let url = config.url;
      const init: RequestInit = { method: config.method, headers: { ...config.headers }, signal: AbortSignal.timeout(8000) };
      if (config.method === "GET") {
        const query = new URLSearchParams(Object.entries(filled).map(([k, v]) => [k, String(v)]));
        url += (url.includes("?") ? "&" : "?") + query.toString();
      } else if (config.format === "form") {
        init.body = new URLSearchParams(Object.entries(filled).map(([k, v]) => [k, String(v)])).toString();
        (init.headers as Record<string, string>)["Content-Type"] = "application/x-www-form-urlencoded";
      } else {
        init.body = JSON.stringify(filled);
        (init.headers as Record<string, string>)["Content-Type"] = "application/json";
      }

      try {
        const response = await fetchFn(url, init);
        if (!response.ok) {
          console.error("fraud sms: the gateway answered", response.status);
          return false;
        }
        if (config.okText !== null) {
          const answer = await response.text();
          if (!answer.includes(config.okText)) {
            console.error("fraud sms: the gateway did not confirm the message");
            return false;
          }
        }
        return true;
      } catch {
        console.error("fraud sms: the gateway could not be reached");
        return false;
      }
    },
  };
}
