// The five couriers: what the app shows for each, how a login is checked, and how an adapter is made.
import { baseUrlFor, type CourierConfig } from "./config.ts";
import { createCarrybeeAdapter } from "./carrybee.ts";
import { createPaperflyAdapter } from "./paperfly.ts";
import { createPathaoAdapter } from "./pathao.ts";
import { createRedxAdapter } from "./redx.ts";
import { createSteadfastAdapter } from "./steadfast.ts";
import {
  type CourierAdapter,
  type CourierProvider,
  type HttpFetch,
  type PathaoRefreshGate,
  type PathaoTokens,
  type ProviderInfo,
} from "./types.ts";

const INFO: Record<CourierProvider, Omit<ProviderInfo, "hasSandbox">> = {
  steadfast: {
    provider: "steadfast",
    name: "Steadfast",
    fields: [
      { key: "api_key", label: "API key", secret: true },
      { key: "secret_key", label: "Secret key", secret: true },
    ],
    needsStore: false,
    areas: "none",
    canCancel: false,
    note: "Steadfast has no test server and cannot cancel a parcel through its API. A parcel stays Booked until Steadfast reports it delivered or cancelled.",
  },
  pathao: {
    provider: "pathao",
    name: "Pathao",
    fields: [
      { key: "client_id", label: "Client ID", secret: true },
      { key: "client_secret", label: "Client secret", secret: true },
      { key: "username", label: "Merchant panel email", secret: true },
      { key: "password", label: "Merchant panel password", secret: true },
    ],
    needsStore: true,
    areas: "optional",
    canCancel: false,
    note: "A new Pathao store needs about an hour of approval before it can ship. Pathao cannot cancel a parcel through its API; cancel in the Pathao panel.",
  },
  redx: {
    provider: "redx",
    name: "RedX",
    fields: [{ key: "access_token", label: "Access token", secret: true }],
    needsStore: true,
    areas: "required",
    canCancel: true,
    note: "RedX needs the delivery area for every parcel. A cancellation is applied by RedX a little later.",
  },
  paperfly: {
    provider: "paperfly",
    name: "Paperfly",
    fields: [
      { key: "username", label: "Merchant panel username", secret: true },
      { key: "password", label: "Merchant panel password", secret: true },
      { key: "api_key", label: "paperflykey (API Docs page)", secret: true },
      { key: "store_name", label: "Store name", secret: false },
    ],
    needsStore: false,
    areas: "none",
    canCancel: true,
    note: "Paperfly cannot test a login, so it is checked at the first booking. Its cancel call may not work; cancel in the Paperfly panel if it fails.",
  },
  carrybee: {
    provider: "carrybee",
    name: "CarryBee",
    fields: [
      { key: "client_id", label: "Client ID", secret: true },
      { key: "client_secret", label: "Client secret", secret: true },
      { key: "client_context", label: "Client context", secret: true },
    ],
    needsStore: true,
    areas: "none",
    canCancel: true,
    note: "CarryBee needs an address of at least 10 characters and takes up to Tk 100,000 cash on delivery.",
  },
};

export function providerInfo(provider: CourierProvider, config: CourierConfig): ProviderInfo {
  return { ...INFO[provider], hasSandbox: config.baseUrls[provider].sandbox !== null };
}

export function allProviderInfo(config: CourierConfig): ProviderInfo[] {
  return (Object.keys(INFO) as CourierProvider[]).map((p) => providerInfo(p, config));
}

export type CredentialCheck =
  | { ok: true; secret: Record<string, string>; storeName: string | null }
  | { ok: false; error: string };

/**
 * Reads the login fields the owner typed: every field of the courier must be there, short, and free of
 * line breaks. Secret fields go into the encrypted login; the only open field is Paperfly's store name.
 */
export function checkCredentials(provider: CourierProvider, input: unknown): CredentialCheck {
  const info = INFO[provider];
  const given = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const secret: Record<string, string> = {};
  let storeName: string | null = null;
  for (const field of info.fields) {
    const value = typeof given[field.key] === "string" ? (given[field.key] as string).trim() : "";
    if (value === "") return { ok: false, error: `Enter the ${field.label.toLowerCase().replace(/ \(.*\)$/, "")} for ${info.name}.` };
    if (value.length > 400 || /[\u0000-\u001f\u007f]/.test(value)) {
      return { ok: false, error: `The ${field.label.toLowerCase().replace(/ \(.*\)$/, "")} does not look right. Copy it again.` };
    }
    if (field.secret) secret[field.key] = value;
    else storeName = value;
  }
  return { ok: true, secret, storeName };
}

export interface AdapterDeps {
  config: CourierConfig;
  fetch: HttpFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface PathaoHooks {
  tokens?: PathaoTokens | null;
  onTokens?: (tokens: PathaoTokens) => Promise<void> | void;
  refreshGate?: PathaoRefreshGate;
}

export function createAdapter(
  provider: CourierProvider,
  sandbox: boolean,
  credentials: Record<string, string>,
  deps: AdapterDeps,
  pathao: PathaoHooks = {},
): CourierAdapter {
  const options = {
    baseUrl: baseUrlFor(deps.config, provider, sandbox),
    fetch: deps.fetch,
    credentials,
    now: deps.now,
    sleep: deps.sleep,
  };
  switch (provider) {
    case "steadfast":
      return createSteadfastAdapter(options);
    case "pathao":
      return createPathaoAdapter({ ...options, tokens: pathao.tokens ?? null, onTokens: pathao.onTokens, refreshGate: pathao.refreshGate });
    case "redx":
      return createRedxAdapter(options);
    case "paperfly":
      return createPaperflyAdapter(options);
    case "carrybee":
      return createCarrybeeAdapter(options);
  }
}
