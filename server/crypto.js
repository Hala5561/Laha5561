const crypto = require("crypto");
const { getSetting, setSetting, getMeta, setMeta } = require("./db");

const PREFIX = "enc:v1:";
const SETTING_KEY = "chat_encryption_key";
const META_KEY = "message_encryption_key";

function deriveKey(secret) {
  const trimmed = String(secret || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

function persistEncryptionKey(stored) {
  setSetting(SETTING_KEY, stored);
  setMeta(SETTING_KEY, stored);
  setMeta(META_KEY, stored);
}

function loadEncryptionKey() {
  const fromEnv = process.env.MESSAGE_ENCRYPTION_KEY || process.env.CHAT_ENCRYPTION_KEY;
  if (fromEnv && String(fromEnv).trim()) {
    return deriveKey(fromEnv);
  }
  let stored = getSetting(SETTING_KEY) || getMeta(META_KEY) || getMeta(SETTING_KEY);
  if (!stored) {
    stored = crypto.randomBytes(32).toString("hex");
  }
  persistEncryptionKey(stored);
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
