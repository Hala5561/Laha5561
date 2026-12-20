"use strict";

const TR_PLATE_RE = /^(\d{2})([A-Z]{1,3})(\d{2,5})$/;

function compactPlate(value) {
  return String(value || "")
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I")
    .replace(/İ/g, "I")
    .replace(/ı/g, "I")
    .replace(/[^A-Z0-9]/g, "");
}

function formatPlate(value) {
  const compact = compactPlate(value);
  if (!compact) return null;
  const match = compact.match(TR_PLATE_RE);
  if (match) return `${match[1]} ${match[2]} ${match[3]}`;
  return compact;
}

function parsePlate(value) {
  const raw = String(value || "").trim();
  if (!raw) return { empty: true, formatted: null, compact: null };
  const compact = compactPlate(raw);
  if (compact.length < 4 || compact.length > 12) {
    return { error: "Plaka 4-16 karakter olmalıdır." };
  }
  return {
    empty: false,
    formatted: formatPlate(raw),
    compact,
  };
}

function digitsOnly(value) {
  return String(value || "").replace(/\D/g, "");
}

function nationalMobileDigits(value) {
  let digits = digitsOnly(value);
  if (!digits) return "";
  if (digits.startsWith("0090")) digits = digits.slice(4);
  else if (digits.startsWith("90") && digits.length >= 12) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

function isTurkishMobile(national) {
  return national.length === 10 && national.startsWith("5");
}

function formatPhone(value) {
  const national = nationalMobileDigits(value);
  if (!isTurkishMobile(national)) return null;
  return `0${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6, 8)} ${national.slice(8, 10)}`;
}

function parsePhone(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return { empty: true, formatted: null, national: null, e164: null, plus: null };
  }
  const national = nationalMobileDigits(raw);
  if (!isTurkishMobile(national)) {
    return { error: "Geçerli bir Türkiye cep telefonu girin (ör. 0532 123 45 67)." };
  }
  return {
    empty: false,
    formatted: formatPhone(raw),
    national,
    e164: `90${national}`,
    plus: `+90${national}`,
  };
}

function looksLikePhone(value) {
  return isTurkishMobile(nationalMobileDigits(value));
}

function looksLikePlate(value) {
  return TR_PLATE_RE.test(compactPlate(value));
}

function searchKeys(query) {
  const raw = String(query || "").trim();
  return {
    raw,
    lower: raw.toLocaleLowerCase("tr-TR"),
    plate: compactPlate(raw),
    phone: nationalMobileDigits(raw),
  };
}

function devicePlateCompact(device) {
  return (
    device.plate_normalized ||
    compactPlate(device.plate_number || device.plate || "")
  );
}

function devicePhoneNational(device) {
  return device.phone_normalized || nationalMobileDigits(device.phone_number || "");
}

function deviceMatchesQuery(device, query) {
  const keys = typeof query === "string" ? searchKeys(query) : query;
  if (!keys.raw) return false;
  const name = String(device.name || "").toLocaleLowerCase("tr-TR");
  if (name.includes(keys.lower)) return true;
  const plate = devicePlateCompact(device);
  if (keys.plate && plate && (plate === keys.plate || plate.includes(keys.plate) || keys.plate.includes(plate))) {
    return true;
  }
  const phone = devicePhoneNational(device);
  if (keys.phone && phone && (phone === keys.phone || phone.includes(keys.phone) || keys.phone.includes(phone))) {
    return true;
  }
  return false;
}

function hydrateDeviceIdentifiers(device) {
  if (!device) return device;
  const plateSource = device.plate_number || device.plate || "";
  const plate = parsePlate(plateSource);
  const phone = parsePhone(device.phone_number || "");
  device.plate_number = plate.empty || plate.error ? device.plate_number || device.plate || null : plate.formatted;
  device.plate = device.plate_number;
  device.plate_normalized = plate.empty || plate.error ? null : plate.compact;
  device.phone_number = phone.empty || phone.error ? device.phone_number || null : phone.formatted;
  device.phone_normalized = phone.empty || phone.error ? null : phone.national;
  return device;
}

module.exports = {
  compactPlate,
  formatPlate,
  parsePlate,
  digitsOnly,
  nationalMobileDigits,
  formatPhone,
  parsePhone,
  looksLikePhone,
  looksLikePlate,
  searchKeys,
  devicePlateCompact,
  devicePhoneNational,
  deviceMatchesQuery,
  hydrateDeviceIdentifiers,
};
