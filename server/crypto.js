const crypto = require("crypto");
const { db } = require("./db");

const PREFIX = "enc:v1:";
const SETTING_KEY = "chat_encryption_key";

function deriveKey(secret) {
  const trimmed = String(secret || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

function readSetting(key) {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key);
  return row ? row.value : null;
}

function writeSetting(key, value) {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

function loadEncryptionKey() {
  const fromEnv = process.env.CHAT_ENCRYPTION_KEY;
  if (fromEnv && String(fromEnv).trim()) {
    return deriveKey(fromEnv);
  }
  let stored = readSetting(SETTING_KEY);
  if (!stored) {
    stored = crypto.randomBytes(32).toString("hex");
    writeSetting(SETTING_KEY, stored);
  }
  return deriveKey(stored);
}

const KEY = loadEncryptionKey();

function isEncrypted(value) {
  return String(value || "").startsWith(PREFIX);
}

function encryptBody(plain) {
  if (plain == null) return "";
  const text = String(plain);
  if (!text) return "";
  if (isEncrypted(text)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptBody(stored) {
  const value = String(stored ?? "");
  if (!value) return "";
  if (!isEncrypted(value)) return value;
  try {
    const parts = value.split(":");
    const iv = Buffer.from(parts[2] || "", "base64");
    const tag = Buffer.from(parts[3] || "", "base64");
    const data = Buffer.from(parts.slice(4).join(":"), "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

function hydrateMessage(row) {
  if (!row) return row;
  return { ...row, body: decryptBody(row.body) };
}

module.exports = {
  encryptBody,
  decryptBody,
  hydrateMessage,
  isEncrypted,
};
