import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  parsePlate,
  parsePhone,
  formatPlate,
  formatPhone,
  compactPlate,
  nationalMobileDigits,
  deviceMatchesQuery,
} = require("../server/normalize.js");

test("Turkish plate normalization", () => {
  assert.equal(formatPlate("34 abc 123"), "34 ABC 123");
  assert.equal(compactPlate("34 abc 123"), "34ABC123");
  assert.equal(parsePlate("34ABC123").formatted, "34 ABC 123");
  assert.equal(parsePlate("34 KT 001").compact, "34KT001");
  assert.equal(parsePlate("06 a 1234").formatted, "06 A 1234");
});

test("Turkish mobile normalization", () => {
  const variants = ["0532 123 45 67", "+90 532 123 45 67", "5321234567", "905321234567"];
  for (const value of variants) {
    const parsed = parsePhone(value);
    assert.equal(parsed.formatted, "0532 123 45 67");
    assert.equal(parsed.national, "5321234567");
    assert.equal(parsed.e164, "905321234567");
  }
  assert.equal(formatPhone("05321234567"), "0532 123 45 67");
  assert.equal(nationalMobileDigits("+90 532 123 45 67"), "5321234567");
  assert.ok(parsePhone("0212 123 45 67").error);
});

test("lookup matches formatted and compact identifiers", () => {
  const vehicle = {
    name: "Aile Arabası",
    plate_number: "34 ABC 123",
    plate_normalized: "34ABC123",
  };
  const phone = {
    name: "Ayşe Telefon",
    phone_number: "0532 123 45 67",
    phone_normalized: "5321234567",
  };
  assert.equal(deviceMatchesQuery(vehicle, "34 abc 123"), true);
  assert.equal(deviceMatchesQuery(vehicle, "34ABC123"), true);
  assert.equal(deviceMatchesQuery(phone, "0532 123 45 67"), true);
  assert.equal(deviceMatchesQuery(phone, "+90 532 123 45 67"), true);
  assert.equal(deviceMatchesQuery(phone, "5321234567"), true);
  assert.equal(deviceMatchesQuery(vehicle, "Aile"), true);
});
