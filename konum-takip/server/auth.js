"use strict";

const crypto = require("crypto");

const COOKIE_NAME = "konumtakip_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SCRYPT_KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const actual = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hash, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function dummyVerify(password) {
  crypto.scryptSync(String(password || "x"), "00".repeat(16), SCRYPT_KEYLEN);
}

function signSession(userId, secret, issuedAt = Date.now()) {
  const payload = `${userId}.${issuedAt}`;
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function readSession(token, secret) {
  const raw = String(token || "");
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [userId, issuedAt, sig] = parts;
  if (!userId || !issuedAt || !sig) return null;
  const payload = `${userId}.${issuedAt}`;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const ts = Number(issuedAt);
  if (!Number.isFinite(ts) || Date.now() - ts > SESSION_TTL_MS) return null;
  return { userId, issuedAt: ts };
}

function parseCookies(header) {
  const out = {};
  String(header || "")
    .split(";")
    .forEach((part) => {
      const idx = part.indexOf("=");
      if (idx === -1) return;
      const key = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (!key) return;
      try {
        out[key] = decodeURIComponent(value);
      } catch {
        out[key] = value;
      }
    });
  return out;
}

function cookieHeader(token, { clear = false } = {}) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  if (clear) {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    created_at: user.created_at,
  };
}

function normalizeUsername(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function validateCredentials(username, password) {
  const name = normalizeUsername(username);
  if (!/^[a-z0-9_]{3,32}$/.test(name)) {
    return "Kullanıcı adı 3-32 karakter olmalı; harf, rakam ve alt çizgi kullanılabilir.";
  }
  if (String(password || "").length < 6) {
    return "Şifre en az 6 karakter olmalıdır.";
  }
  if (String(password).length > 128) {
    return "Şifre çok uzun.";
  }
  return null;
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  dummyVerify,
  signSession,
  readSession,
  parseCookies,
  cookieHeader,
  publicUser,
  normalizeUsername,
  validateCredentials,
};
