const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { DATA_DIR, usesPostgres, getMeta, setMeta } = require("./db");

const SECRET_PATH = path.join(DATA_DIR, ".jwt-secret");
const COOKIE_NAME = "sohbet_token";
const TOKEN_TTL = "30d";

function loadSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) {
    return process.env.JWT_SECRET.trim();
  }
  if (usesPostgres) {
    const stored = getMeta("jwt_secret");
    if (stored) return stored;
    const secret = crypto.randomBytes(48).toString("hex");
    setMeta("jwt_secret", secret);
    return secret;
  }
  try {
    const existing = fs.readFileSync(SECRET_PATH, "utf8").trim();
    if (existing) return existing;
  } catch {
    // first run
  }
  const secret = crypto.randomBytes(48).toString("hex");
  fs.writeFileSync(SECRET_PATH, secret, { mode: 0o600 });
  return secret;
}

const JWT_SECRET = loadSecret();

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function verifyPassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

function signToken(user) {
  return jwt.sign({ sub: user.id, handle: user.handle }, JWT_SECRET, {
    expiresIn: TOKEN_TTL,
  });
}

function readToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();
  if (req.cookies && req.cookies[COOKIE_NAME]) return req.cookies[COOKIE_NAME];
  return null;
}

function verifyToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}

function publicUser(row, extras = {}) {
  if (!row) return null;
  return {
    id: row.id,
    handle: row.handle,
    displayName: row.display_name,
    bio: row.bio || "",
    phone: row.phone || "",
    avatarUrl: row.avatar_path ? `/api/avatars/${row.id}?v=${row.avatar_path}` : null,
    avatarColor: row.avatar_color,
    role: row.role || "member",
    isAdmin: (row.role || "member") === "admin",
    lastSeen: row.last_seen,
    ...extras,
  };
}

module.exports = {
  COOKIE_NAME,
  JWT_SECRET,
  hashPassword,
  verifyPassword,
  signToken,
  readToken,
  verifyToken,
  setAuthCookie,
  clearAuthCookie,
  publicUser,
};
