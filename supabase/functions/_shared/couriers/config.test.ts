import assert from "node:assert/strict";
import { test } from "node:test";
import { baseUrlFor, DEFAULT_BASE_URLS, loadCourierConfig } from "./config.ts";
import { courierPhone, LIMITS, validateParcel } from "./validate.ts";
import { CourierError, type ParcelRequest } from "./types.ts";

const none = () => undefined;

test("config: defaults, test servers only where the courier has one", () => {
  const config = loadCourierConfig(none);
  assert.equal(config.defaultWeightGrams, 500);
  assert.equal(config.pollMinutes, 30);
  assert.equal(baseUrlFor(config, "redx", true), DEFAULT_BASE_URLS.redx.sandbox);
  assert.equal(baseUrlFor(config, "redx", false), DEFAULT_BASE_URLS.redx.live);
  assert.equal(config.baseUrls.steadfast.sandbox, null);
  assert.equal(baseUrlFor(config, "steadfast", true), DEFAULT_BASE_URLS.steadfast.live);
  assert.equal(config.baseUrls.paperfly.sandbox, null);
});

test("config: addresses and numbers can be changed; bad values fall back", () => {
  const env: Record<string, string> = {
    COURIER_CARRYBEE_SANDBOX_URL: "https://stage-sandbox.carrybee.com/",
    COURIER_PATHAO_URL: "http://insecure.example.com",
    COURIER_REDX_URL: "https://user:pass@evil.example.com",
    COURIER_POLL_MINUTES: "10",
    COURIER_POLL_BATCH: "9999",
    COURIER_DEFAULT_WEIGHT_GRAMS: "abc",
  };
  const config = loadCourierConfig((n) => env[n]);
  assert.equal(config.baseUrls.carrybee.sandbox, "https://stage-sandbox.carrybee.com");
  assert.equal(config.baseUrls.pathao.live, DEFAULT_BASE_URLS.pathao.live);
  assert.equal(config.baseUrls.redx.live, DEFAULT_BASE_URLS.redx.live);
  assert.equal(config.pollMinutes, 10);
  assert.equal(config.pollBatch, 200);
  assert.equal(config.defaultWeightGrams, 500);
});

test("courierPhone: stored +8801 form becomes 01 form; anything else is refused", () => {
  assert.equal(courierPhone("+8801811223344"), "01811223344");
  assert.equal(courierPhone("01811223344"), "01811223344");
  assert.equal(courierPhone("8801811223344"), "01811223344");
  assert.equal(courierPhone("+88 0181-1223344"), "01811223344");
  assert.equal(courierPhone("0211223344"), null);
  assert.equal(courierPhone(null), null);
  assert.equal(courierPhone("01211223344"), null);
});

function parcel(overrides: Partial<ParcelRequest> = {}): ParcelRequest {
  return {
    reference: "BAI-12",
    orderNo: 12,
    recipient: { name: "Karim Rahman", phone: "01811223344", address: "House 5, Road 3, Banani, Dhaka" },
    codAmount: 2500,
    declaredValue: 2400,
    weightGrams: 500,
    itemCount: 2,
    itemDescription: "Cotton Panjabi (M) x2",
    note: null,
    store: { id: "1", name: "Main" },
    area: null,
    ...overrides,
  };
}

test("validateParcel: a good parcel passes for every courier", () => {
  for (const provider of Object.keys(LIMITS) as Array<keyof typeof LIMITS>) validateParcel(provider, parcel());
});

test("validateParcel: says everything that must change, in plain words", () => {
  assert.throws(
    () => validateParcel("carrybee", parcel({ recipient: { name: "K", phone: "123", address: "Banani" }, codAmount: 150000 })),
    (error: unknown) => {
      assert.ok(error instanceof CourierError);
      assert.equal(error.kind, "validation");
      assert.match(error.message, /name is too short/);
      assert.match(error.message, /11 digits/);
      assert.match(error.message, /address is too short/);
      assert.match(error.message, /100000/);
      return true;
    },
  );
});

test("validateParcel: courier specific limits", () => {
  // Pathao wants an address of at least 10 characters and parcels up to 10 kg.
  assert.throws(() => validateParcel("pathao", parcel({ recipient: { name: "Karim", phone: "01811223344", address: "Banani" } })), /address is too short/);
  assert.throws(() => validateParcel("pathao", parcel({ weightGrams: 12000 })), /10 kg/);
  validateParcel("steadfast", parcel({ weightGrams: 12000 }));
  assert.throws(() => validateParcel("steadfast", parcel({ reference: "BAI 12" })), /reference/);
  assert.throws(() => validateParcel("steadfast", parcel({ codAmount: 12.5 })), /whole number/);
});
