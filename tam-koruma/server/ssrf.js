"use strict";

const dns = require("dns").promises;
const net = require("net");
const { URL } = require("url");

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
]);

function ipv4ToInt(ip) {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inCidr(ip, cidr) {
  const [base, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function isPrivateIpv4(ip) {
  const ranges = [
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.0.0.0/24",
    "192.0.2.0/24",
    "192.168.0.0/16",
    "198.18.0.0/15",
    "198.51.100.0/24",
    "203.0.113.0/24",
    "224.0.0.0/4",
    "240.0.0.0/4",
  ];
  return ranges.some((cidr) => inCidr(ip, cidr));
}

function expandIpv6(ip) {
  const raw = ip.toLowerCase().split("%")[0];
  if (raw.includes(".")) {
    const lastColon = raw.lastIndexOf(":");
    const v4 = raw.slice(lastColon + 1);
    if (net.isIP(v4) === 4) {
      const parts = v4.split(".").map(Number);
      const hi = ((parts[0] << 8) + parts[1]).toString(16);
      const lo = ((parts[2] << 8) + parts[3]).toString(16);
      return expandIpv6(`${raw.slice(0, lastColon)}:${hi}:${lo}`);
    }
  }
  const [head, tail] = raw.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail ? tail.split(":") : [];
  const missing = 8 - headParts.length - tailParts.length;
  const mid = raw.includes("::") ? Array(Math.max(missing, 0)).fill("0") : [];
  return [...headParts, ...mid, ...tailParts].map((part) => part.padStart(4, "0"));
}

function isPrivateIpv6(ip) {
  const parts = expandIpv6(ip);
  if (parts.length !== 8) return true;
  const full = parts.join(":");
  if (full === "0000:0000:0000:0000:0000:0000:0000:0000") return true;
  if (full === "0000:0000:0000:0000:0000:0000:0000:0001") return true;
  const first = parseInt(parts[0], 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (parts.slice(0, 5).every((p) => p === "0000") && parts[5] === "ffff") {
    const hi = parseInt(parts[6], 16);
    const lo = parseInt(parts[7], 16);
    const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    return isPrivateIpv4(v4);
  }
  return false;
}

function isPrivateIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true;
}

function hostnameLooksInternal(hostname) {
  const host = String(hostname || "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!host) return true;
  if (BLOCKED_HOSTS.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (net.isIP(host)) return isPrivateIp(host);
  return false;
}

async function resolvePublicAddresses(hostname) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      const err = new Error("Özel, yerel veya bağlantı-yerel IP adreslerine istek engellendi.");
      err.code = "SSRF_BLOCKED";
      throw err;
    }
    return [host];
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    const err = new Error("Alan adı çözümlenemedi.");
    err.code = "DNS_FAILED";
    throw err;
  }
  if (!records.length) {
    const err = new Error("Alan adı çözümlenemedi.");
    err.code = "DNS_FAILED";
    throw err;
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      const err = new Error("Alan adı özel veya yerel bir IP adresine çözümleniyor; istek engellendi.");
      err.code = "SSRF_BLOCKED";
      throw err;
    }
  }
  return records.map((record) => record.address);
}

function parseHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw || "").trim());
  } catch {
    const err = new Error("Geçerli bir URL girin.");
    err.code = "INVALID_URL";
    throw err;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    const err = new Error("Yalnızca http ve https bağlantıları taranabilir.");
    err.code = "INVALID_URL";
    throw err;
  }
  if (parsed.username || parsed.password) {
    // Allowed as a finding later, but still a valid URL. Keep going.
  }
  if (hostnameLooksInternal(parsed.hostname)) {
    const err = new Error("Özel, yerel veya bağlantı-yerel hedeflere istek engellendi.");
    err.code = "SSRF_BLOCKED";
    throw err;
  }
  return parsed;
}

async function assertSafeUrl(raw) {
  const parsed = parseHttpUrl(raw);
  await resolvePublicAddresses(parsed.hostname);
  return parsed;
}

module.exports = {
  isPrivateIp,
  hostnameLooksInternal,
  parseHttpUrl,
  resolvePublicAddresses,
  assertSafeUrl,
};
