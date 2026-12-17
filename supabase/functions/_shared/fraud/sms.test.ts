import assert from "node:assert/strict";
import { test } from "node:test";
import { createSmsSender, fillTemplate, smsConfigFromEnv } from "./sms.ts";

function env(values: Record<string, string>): (name: string) => string | undefined {
  return (name) => values[name];
}

const GOOD = {
  SMS_GATEWAY_URL: "https://sms.example.com/send",
  SMS_GATEWAY_BODY: JSON.stringify({ api_key: "secret", to: "{to_intl}", text: "{message}", sender: "EZSalesAI" }),
};

test("the gateway is not set up without an https address and a body that carries the message", () => {
  assert.equal(smsConfigFromEnv(env({})), null);
  assert.equal(smsConfigFromEnv(env({ ...GOOD, SMS_GATEWAY_URL: "http://sms.example.com/send" })), null);
  assert.equal(smsConfigFromEnv(env({ ...GOOD, SMS_GATEWAY_BODY: "not json" })), null);
  assert.equal(smsConfigFromEnv(env({ ...GOOD, SMS_GATEWAY_BODY: JSON.stringify({ to: "{to}" }) })), null);
  const config = smsConfigFromEnv(env(GOOD));
  assert.equal(config?.method, "POST");
  assert.equal(config?.format, "json");
  assert.equal(config?.okText, null);
});

test("placeholders give the number in three styles and the message", () => {
  const vars = { phone: "+8801712345678", text: "Hi there" };
  assert.equal(fillTemplate("{to}", vars), "+8801712345678");
  assert.equal(fillTemplate("{to_intl}", vars), "8801712345678");
  assert.equal(fillTemplate("{to_local}", vars), "01712345678");
  assert.equal(fillTemplate("{message}!", vars), "Hi there!");
});

test("a JSON gateway gets a JSON body with the number and message filled in", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const config = smsConfigFromEnv(env(GOOD));
  assert.ok(config);
  const sms = createSmsSender(config, async (url, init) => {
    seen.push({ url, init });
    return new Response("ok", { status: 200 });
  });
  assert.equal(await sms.send("+8801712345678", 'Code "1" & more'), true);
  assert.equal(seen[0]?.url, "https://sms.example.com/send");
  assert.deepEqual(JSON.parse(String(seen[0]?.init.body)), { api_key: "secret", to: "8801712345678", text: 'Code "1" & more', sender: "EZSalesAI" });
  assert.equal((seen[0]?.init.headers as Record<string, string>)["Content-Type"], "application/json");
});

test("a form gateway and a GET gateway put the same values in the right place", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response("OK 1", { status: 200 });
  };
  const form = smsConfigFromEnv(env({ ...GOOD, SMS_GATEWAY_FORMAT: "form" }));
  const get = smsConfigFromEnv(env({ ...GOOD, SMS_GATEWAY_METHOD: "GET", SMS_GATEWAY_URL: "https://sms.example.com/api?v=2" }));
  assert.ok(form && get);
  await createSmsSender(form, fetchFn).send("+8801712345678", "a b");
  await createSmsSender(get, fetchFn).send("+8801712345678", "a b");
  assert.equal(new URLSearchParams(String(seen[0]?.init.body)).get("to"), "8801712345678");
  assert.equal((seen[0]?.init.headers as Record<string, string>)["Content-Type"], "application/x-www-form-urlencoded");
  assert.match(seen[1]?.url ?? "", /^https:\/\/sms\.example\.com\/api\?v=2&api_key=secret&to=8801712345678&text=a\+b/);
  assert.equal(seen[1]?.init.body, undefined);
});

test("a refusal, a missing confirmation text or a network failure is a failed send, and nothing secret is logged", async () => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.join(" "));
  try {
    const config = smsConfigFromEnv(env({ ...GOOD, SMS_GATEWAY_OK_TEXT: "SUCCESS" }));
    assert.ok(config);
    assert.equal(await createSmsSender(config, async () => new Response("no", { status: 500 })).send("+8801712345678", "Code 123456"), false);
    assert.equal(await createSmsSender(config, async () => new Response("ERROR 12", { status: 200 })).send("+8801712345678", "Code 123456"), false);
    assert.equal(await createSmsSender(config, async () => new Response("SUCCESS", { status: 200 })).send("+8801712345678", "Code 123456"), true);
    assert.equal(
      await createSmsSender(config, async () => {
        throw new Error("connect failed for 01712345678 code 123456");
      }).send("+8801712345678", "Code 123456"),
      false,
    );
  } finally {
    console.error = original;
  }
  const text = logged.join("\n");
  assert.equal(text.includes("123456"), false);
  assert.equal(text.includes("1712345678"), false);
});
