const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const multer = require("multer");
const { Server } = require("socket.io");
const { v4: uuid } = require("uuid");
const { db, now, ROOT, UPLOAD_DIR } = require("./db");
const { seedIfEmpty, DEMO_INVITE_CODE } = require("./seed");
const { encryptBody, hydrateMessage } = require("./crypto");
const { exportUserBackup, exportFamilyBackup, importFamilyBackup } = require("./backup");
const push = require("./push");
const {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  signToken,
  readToken,
  verifyToken,
  setAuthCookie,
  clearAuthCookie,
  publicUser,
} = require("./auth");

seedIfEmpty();

const PORT = Number(process.env.PORT) || 3000;
const AVATAR_COLORS = ["#0f766e", "#1d4ed8", "#b45309", "#7c3aed", "#be123c", "#0e7490", "#3f6212"];
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = MAX_VIDEO_BYTES;
const IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const VIDEO_MIME = new Set(["video/mp4", "video/webm", "video/quicktime", "video/x-m4v", "video/3gpp"]);
const AUDIO_MIME = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/aac",
  "audio/x-m4a",
  "audio/mp3",
]);
const DOC_MIME = new Set([
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp"]);
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".m4v", ".3gp"]);
const AUDIO_EXT = new Set([".webm", ".mp4", ".m4a", ".mp3", ".ogg", ".wav", ".aac", ".opus"]);
const DOC_EXT = new Set([".pdf", ".txt", ".doc", ".docx", ".xls", ".xlsx"]);
const STICKER_IDS = new Set([
  "wave", "heart", "hug", "kiss", "love",
  "laugh", "thumbs-up", "wow", "cry", "ok", "angry",
  "party", "clap", "cake", "family", "gift",
  "tea", "coffee", "morning", "night", "home",
]);
const CALL_RING_MS = Number(process.env.CALL_RING_MS) > 0 ? Number(process.env.CALL_RING_MS) : 45 * 1000;
const DISAPPEARING_OPTIONS = new Set([0, 24 * 60 * 60, 7 * 24 * 60 * 60]);
const DISAPPEARING_CLEANUP_MS = Number(process.env.DISAPPEARING_CLEANUP_MS) > 0
  ? Number(process.env.DISAPPEARING_CLEANUP_MS)
  : 15 * 1000;
const NOT_EXPIRED_SQL = "(expires_at IS NULL OR expires_at > ?)";
const TRANSLATE_LANGS = new Set(["tr", "en", "de", "ar", "fr", "ru", "es", "it", "nl"]);
const translateCache = new Map();

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });

app.disable("x-powered-by");
app.use((req, res, next) => {
  if (req.path === "/api/backup/import") return next();
  express.json({ limit: "2mb" })(req, res, next);
});
app.use(cookieParser());
app.use(express.static(path.join(ROOT, "public"), {
  setHeaders(res, filePath) {
    if (filePath.endsWith(".webmanifest")) {
      res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
    }
    if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith("/sw.js")) {
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Service-Worker-Allowed", "/");
    }
  },
}));

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = safeExt(file.originalname, file.mimetype);
    cb(null, `${uuid()}${ext}`);
  },
});

const avatarUpload = multer({
  storage: diskStorage,
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (classifyUpload(file) !== "image") {
      cb(new Error("Avatar için bir görsel seçin."));
      return;
    }
    cb(null, true);
  },
});

const upload = multer({
  storage: diskStorage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const kind = classifyUpload(file);
    if (!kind) {
      cb(new Error("Bu dosya türü desteklenmiyor. Fotoğraf, video, ses veya belge seçin."));
      return;
    }
    cb(null, true);
  },
});

const stickerUpload = multer({
  storage: diskStorage,
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (classifyUpload(file) !== "image") {
      cb(new Error("Çıkartma için bir görsel seçin."));
      return;
    }
    cb(null, true);
  },
});

const STICKER_SHAPES = new Set(["round", "square", "heart", "star"]);
const STICKER_ANIMS = new Set(["bounce", "pulse", "shake", "spin", "glow", "rainbow"]);
const MAX_CUSTOM_STICKERS = 60;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const online = new Map();
const loginAttempts = new Map();
const calls = new Map();
const userCall = new Map();
const pendingCalls = new Map();

function fileExt(originalName) {
  return path.extname(String(originalName || "")).toLowerCase();
}

function classifyUpload(file) {
  const mime = String(file.mimetype || "").toLowerCase();
  const ext = fileExt(file.originalname);
  const name = String(file.originalname || "").toLowerCase();
  if (IMAGE_MIME.has(mime) || mime.startsWith("image/") || IMAGE_EXT.has(ext)) return "image";
  if (AUDIO_MIME.has(mime) || mime.startsWith("audio/") || [".m4a", ".mp3", ".ogg", ".wav", ".aac", ".opus"].includes(ext)) {
    return "audio";
  }
  if ((ext === ".webm" || ext === ".mp4") && (name.includes("ses") || name.includes("voice") || name.includes("audio"))) {
    return "audio";
  }
  if (VIDEO_MIME.has(mime) || mime.startsWith("video/") || VIDEO_EXT.has(ext)) return "video";
  if (DOC_MIME.has(mime) || DOC_EXT.has(ext)) return "file";
  return null;
}

function safeExt(originalName, mime) {
  const fromName = fileExt(originalName);
  if (IMAGE_EXT.has(fromName) || VIDEO_EXT.has(fromName) || AUDIO_EXT.has(fromName) || DOC_EXT.has(fromName)) {
    return fromName === ".jpeg" ? ".jpg" : fromName;
  }
  const byMime = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "video/x-m4v": ".m4v",
    "video/3gpp": ".3gp",
    "audio/webm": ".webm",
    "audio/mp4": ".m4a",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/aac": ".aac",
    "application/pdf": ".pdf",
    "text/plain": ".txt",
  };
  return byMime[mime] || "";
}

function uploadLimitError(file) {
  const kind = classifyUpload(file);
  if (kind === "image" && file.size > MAX_PHOTO_BYTES) return "Fotoğraf en fazla 10 MB olabilir.";
  if (kind === "video" && file.size > MAX_VIDEO_BYTES) return "Video en fazla 25 MB olabilir.";
  if (kind === "audio" && file.size > MAX_AUDIO_BYTES) return "Sesli mesaj en fazla 10 MB olabilir.";
  if (kind === "file" && file.size > MAX_FILE_BYTES) return "Dosya en fazla 8 MB olabilir.";
  return null;
}

function mimeForFile(file) {
  const kind = classifyUpload(file);
  const ext = safeExt(file.originalname, file.mimetype);
  if (kind === "image") {
    if (IMAGE_MIME.has(file.mimetype)) return file.mimetype;
    return { ".jpg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp" }[ext] || "image/jpeg";
  }
  if (kind === "video") {
    if (VIDEO_MIME.has(file.mimetype)) return file.mimetype === "video/x-m4v" ? "video/mp4" : file.mimetype;
    return { ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4", ".3gp": "video/3gpp" }[ext] || "video/mp4";
  }
  if (kind === "audio") {
    if (AUDIO_MIME.has(file.mimetype) || String(file.mimetype || "").startsWith("audio/")) {
      return file.mimetype === "audio/mp3" ? "audio/mpeg" : file.mimetype;
    }
    return {
      ".webm": "audio/webm",
      ".mp4": "audio/mp4",
      ".m4a": "audio/mp4",
      ".mp3": "audio/mpeg",
      ".ogg": "audio/ogg",
      ".wav": "audio/wav",
      ".aac": "audio/aac",
      ".opus": "audio/ogg",
    }[ext] || "audio/webm";
  }
  return file.mimetype || "application/octet-stream";
}

function normalizeLang(value, fallback) {
  const lang = String(value || fallback || "").trim().toLowerCase();
  if (lang === "auto") return "auto";
  return TRANSLATE_LANGS.has(lang) ? lang : null;
}

async function fetchJson(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "SohbetTranslator/1.0" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function translateWithGoogle(text, sourceLang, targetLang) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
  const data = await fetchJson(url);
  const translated = Array.isArray(data?.[0])
    ? data[0].map((part) => part?.[0] || "").join("").trim()
    : "";
  if (!translated) throw new Error("empty google");
  return {
    translatedText: translated,
    detectedSource: data?.[2] || sourceLang,
    provider: "google",
  };
}

async function translateWithMyMemory(text, sourceLang, targetLang) {
  const source = sourceLang === "auto" ? "autodetect" : sourceLang;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${source}|${targetLang}`)}`;
  const data = await fetchJson(url);
  const translated = String(data?.responseData?.translatedText || "").trim();
  if (!translated || data?.responseStatus === 403) throw new Error("empty mymemory");
  return {
    translatedText: translated,
    detectedSource: sourceLang,
    provider: "mymemory",
  };
}

async function translateText(text, sourceLang, targetLang) {
  const key = `${sourceLang}|${targetLang}|${text}`;
  if (translateCache.has(key)) return { ...translateCache.get(key), cached: true };
  let lastError = null;
  for (const provider of [translateWithGoogle, translateWithMyMemory]) {
    try {
      const result = await provider(text, sourceLang, targetLang);
      translateCache.set(key, result);
      if (translateCache.size > 300) {
        const first = translateCache.keys().next().value;
        translateCache.delete(first);
      }
      return { ...result, cached: false };
    } catch (err) {
      lastError = err;
    }
  }
  const offline = lastError?.name === "AbortError" || /fetch|network|ENOTFOUND|EAI_AGAIN/i.test(String(lastError?.message || lastError));
  const error = new Error(offline
    ? "Çeviri servisine ulaşılamadı. İnternet bağlantınızı kontrol edin."
    : "Çeviri şu anda yapılamadı. Lütfen biraz sonra tekrar deneyin.");
  error.status = 503;
  throw error;
}

function sendMediaFile(req, res, filePath, mime, { downloadName } = {}) {
  const stat = fs.statSync(filePath);
  const size = stat.size;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("Content-Type", mime || "application/octet-stream");
  if (downloadName) {
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
    );
  } else {
    res.setHeader("Content-Disposition", "inline");
  }

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (!match) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    let start = match[1] === "" ? null : Number(match[1]);
    let end = match[2] === "" ? null : Number(match[2]);
    if (start == null && end == null) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    if (start == null) {
      const suffix = end;
      start = Math.max(size - suffix, 0);
      end = size - 1;
    } else {
      if (end == null || end >= size) end = size - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader("Content-Length", String(size));
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function normalizeHandle(value) {
  return String(value || "").trim().replace(/\s+/g, "");
}

function isValidHandle(handle) {
  if (/^[a-zA-Z0-9._]{3,24}$/.test(handle)) return true;
  if (/^\+?[0-9]{10,15}$/.test(handle)) return true;
  return false;
}

function normalizePhone(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const plus = raw.startsWith("+") ? "+" : "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return `${plus}${digits}`;
}

function pendingCallKey(callId, userId) {
  return `${callId}:${userId}`;
}

function rememberPendingCall(call) {
  if (!call) return;
  call.pending = true;
  pendingCalls.set(pendingCallKey(call.id, call.calleeId), call);
}

function forgetPendingCall(call) {
  if (!call) return;
  call.pending = false;
  pendingCalls.delete(pendingCallKey(call.id, call.calleeId));
}

function normalizeInvite(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function generateInviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const chunk = () =>
    Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
  return `AILE-${chunk()}-${chunk()}`;
}

function userCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
}

function getUserById(id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

function getUserByHandle(handle) {
  return db.prepare("SELECT * FROM users WHERE lower(handle) = lower(?)").get(handle);
}

function requireAuth(req, _res, next) {
  const payload = verifyToken(readToken(req));
  if (!payload) return next(httpError(401, "Oturum gerekli."));
  const user = getUserById(payload.sub);
  if (!user) return next(httpError(401, "Oturum gerekli."));
  req.user = user;
  next();
}

function requireAdmin(req, _res, next) {
  if (!req.user || req.user.role !== "admin") {
    return next(httpError(403, "Bu işlem için yönetici olmalısınız."));
  }
  next();
}

function rateLimit(key, limit, windowMs) {
  const t = now();
  const row = loginAttempts.get(key) || { count: 0, start: t };
  if (t - row.start > windowMs) {
    row.count = 0;
    row.start = t;
  }
  row.count += 1;
  loginAttempts.set(key, row);
  return row.count <= limit;
}

function isOnline(userId) {
  return online.has(userId) && online.get(userId).size > 0;
}

function memberIds(chatId) {
  return db.prepare("SELECT user_id FROM chat_members WHERE chat_id = ?").all(chatId).map((r) => r.user_id);
}

function membership(chatId, userId) {
  return db.prepare("SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?").get(chatId, userId);
}

function assertMember(chatId, userId) {
  const row = membership(chatId, userId);
  if (!row) throw httpError(403, "Bu sohbete erişiminiz yok.");
  return row;
}

function inviteStatus(row) {
  if (row.revoked_at) return "revoked";
  if (row.max_uses != null && row.use_count >= row.max_uses) return "exhausted";
  return "active";
}

function publicInvite(row) {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    maxUses: row.max_uses,
    useCount: row.use_count,
    status: inviteStatus(row),
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}

function findUsableInvite(code) {
  const normalized = normalizeInvite(code);
  if (!normalized) return null;
  const row = db.prepare("SELECT * FROM invite_codes WHERE code = ?").get(normalized);
  if (!row || inviteStatus(row) !== "active") return null;
  return row;
}

function receiptState(message) {
  if (!message.sender_id) return "sent";
  const others = memberIds(message.chat_id).filter((id) => id !== message.sender_id);
  if (others.length === 0) return "read";
  const rows = db
    .prepare("SELECT user_id, delivered_at, read_at FROM message_receipts WHERE message_id = ?")
    .all(message.id);
  const byUser = new Map(rows.map((r) => [r.user_id, r]));
  const allRead = others.every((id) => byUser.get(id)?.read_at);
  if (allRead) return "read";
  const allDelivered = others.every((id) => byUser.get(id)?.delivered_at);
  if (allDelivered) return "delivered";
  return "sent";
}

function isExpired(row, stamp = now()) {
  return Boolean(row?.expires_at && row.expires_at <= stamp);
}

function replyPreview(replyId) {
  if (!replyId) return null;
  const row = hydrateMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(replyId));
  if (!row || isExpired(row)) return null;
  return {
    id: row.id,
    senderName: row.sender_name || "Ayrılan üye",
    body: row.deleted_at ? "Bu mesaj silindi" : row.body,
    type: row.type,
    deleted: Boolean(row.deleted_at),
  };
}

function publicMessage(input) {
  const row = hydrateMessage(input);
  const deleted = Boolean(row.deleted_at);
  return {
    id: row.id,
    chatId: row.chat_id,
    senderId: row.sender_id,
    senderName: row.sender_name || "Ayrılan üye",
    type: deleted ? "text" : row.type,
    body: deleted ? "" : row.body,
    deleted,
    attachment: deleted || !row.attachment_path
      ? null
      : {
          url: `/api/files/${row.id}`,
          name: row.attachment_name,
          mime: row.attachment_mime,
          size: row.attachment_size,
        },
    replyTo: replyPreview(row.reply_to_id),
    createdAt: row.created_at,
    expiresAt: row.expires_at || null,
    receipt: row.type === "system" || row.type === "call" ? null : receiptState(row),
    stickerId: !deleted && row.type === "sticker" ? row.body : null,
    customSticker: !deleted && row.type === "sticker" ? customStickerFromBody(row.body) : null,
    clientId: row.client_id || null,
  };
}

function publicCustomSticker(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    source: row.source,
    imageUrl: row.image_path ? `/api/stickers/${row.id}/image?v=${encodeURIComponent(row.image_path)}` : null,
    emoji: row.emoji || "",
    bgFrom: row.bg_from,
    bgTo: row.bg_to,
    caption: row.caption || "",
    captionPos: row.caption_pos,
    shape: row.shape,
    animation: row.animation,
    createdAt: row.created_at,
  };
}

function customStickerFromBody(body) {
  const value = String(body || "");
  if (!value.startsWith("custom:")) return null;
  const row = db.prepare("SELECT * FROM custom_stickers WHERE id = ?").get(value.slice(7));
  return publicCustomSticker(row);
}

function isSupportedStickerId(stickerId) {
  if (STICKER_IDS.has(stickerId)) return true;
  if (!String(stickerId || "").startsWith("custom:")) return false;
  const row = db.prepare("SELECT id FROM custom_stickers WHERE id = ?").get(String(stickerId).slice(7));
  return Boolean(row);
}

function normalizeHex(value, fallback) {
  const color = String(value || "").trim();
  return HEX_COLOR.test(color) ? color.toLowerCase() : fallback;
}

function normalizeCaption(value) {
  return String(value || "").trim().slice(0, 40);
}

function isActivelyViewing(userId) {
  const sockets = online.get(userId);
  if (!sockets || sockets.size === 0) return false;
  for (const socketId of sockets) {
    const sock = io.sockets.sockets.get(socketId);
    if (!sock) continue;
    if (sock.appVisible !== false) return true;
  }
  return false;
}

function notifyLater(task) {
  Promise.resolve()
    .then(task)
    .catch((err) => console.error("Bildirim görevi başarısız:", err.message || err));
}

function notifyChatMessage(message, sender) {
  if (!message || !sender) return;
  if (!["text", "image", "video", "audio", "sticker", "file"].includes(message.type)) return;
  const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(message.chatId);
  if (!chat) return;
  const preview = push.previewForMessage(message);
  const title = chat.type === "group"
    ? `${chat.name || "Grup"} · ${sender.display_name}`
    : sender.display_name;
  notifyLater(async () => {
    for (const userId of memberIds(message.chatId)) {
      if (userId === sender.id) continue;
      if (isOnline(userId) && isActivelyViewing(userId)) continue;
      await push.sendToUser(userId, {
        title,
        body: preview,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: `chat-${message.chatId}`,
        vibrate: [80, 40, 80],
        data: {
          type: "message",
          conversationId: message.chatId,
          url: `/?chat=${encodeURIComponent(message.chatId)}`,
        },
      });
    }
  });
}

function notifyIncomingCall(call, caller) {
  if (!call || !caller) return;
  const label = callLabel(call.kind);
  notifyLater(async () => {
    if (isOnline(call.calleeId) && isActivelyViewing(call.calleeId)) return;
    await push.sendToUser(
      call.calleeId,
      {
        title: caller.display_name,
        body: label,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: `call-${call.id}`,
        vibrate: [400, 180, 400, 180, 400],
        requireInteraction: true,
        data: {
          type: "call",
          conversationId: call.chatId,
          callId: call.id,
          callKind: call.kind,
          url: `/?chat=${encodeURIComponent(call.chatId)}&call=${encodeURIComponent(call.id)}`,
        },
      },
      { TTL: 45, urgency: "high" }
    );
  });
}

function ringingPayload(call, extras = {}) {
  return {
    callId: call.id,
    chatId: call.chatId,
    kind: call.kind,
    peerId: call.calleeId,
    offline: Boolean(call.pending) || !isOnline(call.calleeId),
    ...extras,
  };
}

function deliverRingingCall(socket, userId) {
  const callId = userCall.get(userId);
  const pending = pendingCalls.get(pendingCallKey(callId, userId));
  const call = pending || calls.get(callId);
  if (!call || call.closed || call.status !== "ringing" || call.calleeId !== userId) return;
  forgetPendingCall(call);
  socket.emit("call:incoming", {
    callId: call.id,
    chatId: call.chatId,
    kind: call.kind,
    from: publicUser(getUserById(call.callerId), { online: true }),
  });
  emitCall(call.callerId, "call:ringing", ringingPayload(call, { offline: false }));
}

function chatTitle(chat, viewerId) {
  if (chat.type === "group") return chat.name || "Grup";
  const other = db
    .prepare(
      `SELECT u.* FROM chat_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.chat_id = ? AND m.user_id != ?`
    )
    .get(chat.id, viewerId);
  return other ? other.display_name : "Sohbet";
}

function chatPeer(chat, viewerId) {
  if (chat.type !== "direct") return null;
  const other = db
    .prepare(
      `SELECT u.* FROM chat_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.chat_id = ? AND m.user_id != ?`
    )
    .get(chat.id, viewerId);
  if (!other) return null;
  return publicUser(other, { online: isOnline(other.id) });
}

function lastMessage(chatId) {
  return hydrateMessage(
    db
      .prepare(
        `SELECT * FROM messages WHERE chat_id = ? AND ${NOT_EXPIRED_SQL}
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(chatId, now())
  );
}

function unreadCount(chatId, userId, lastReadAt) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages
       WHERE chat_id = ? AND sender_id != ? AND type != 'system'
         AND deleted_at IS NULL AND created_at > ? AND ${NOT_EXPIRED_SQL}`
    )
    .get(chatId, userId, lastReadAt || 0, now()).n;
}

function disappearingLabel(seconds) {
  if (seconds === 24 * 60 * 60) return "24 saat";
  if (seconds === 7 * 24 * 60 * 60) return "7 gün";
  return "Kapalı";
}

function expiresAtForChat(chat, createdAt, type) {
  if (!chat || type === "system" || type === "call") return null;
  const seconds = Number(chat.disappearing_seconds) || 0;
  if (!seconds) return null;
  return createdAt + seconds * 1000;
}

function publicChat(chat, viewerId) {
  const member = membership(chat.id, viewerId);
  const last = lastMessage(chat.id);
  const peer = chatPeer(chat, viewerId);
  const members = db
    .prepare(
      `SELECT u.*, m.role AS member_role FROM chat_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.chat_id = ?
       ORDER BY u.display_name COLLATE NOCASE`
    )
    .all(chat.id)
    .map((row) => publicUser(row, { online: isOnline(row.id), memberRole: row.member_role }));

  return {
    id: chat.id,
    type: chat.type,
    name: chatTitle(chat, viewerId),
    groupName: chat.name,
    createdBy: chat.created_by,
    createdAt: chat.created_at,
    disappearingSeconds: Number(chat.disappearing_seconds) || 0,
    myRole: member?.role || "member",
    unread: member ? unreadCount(chat.id, viewerId, member.last_read_at) : 0,
    peer,
    members,
    lastMessage: last
      ? {
          id: last.id,
          body: last.deleted_at
            ? "Bu mesaj silindi"
            : last.type === "image"
              ? "Fotoğraf"
              : last.type === "video"
                ? "Video"
                : last.type === "audio"
                  ? "🎤 Sesli mesaj"
                  : last.type === "sticker"
                  ? "Sticker"
                  : last.type === "call"
                    ? last.body || "Arama"
                    : last.type === "file"
                      ? last.attachment_name || "Dosya"
                      : last.body,
          senderName: last.sender_name,
          senderId: last.sender_id,
          createdAt: last.created_at,
          type: last.type,
        }
      : null,
  };
}

function listChats(userId) {
  const chats = db
    .prepare(
      `SELECT c.* FROM chats c
       JOIN chat_members m ON m.chat_id = c.id
       WHERE m.user_id = ?`
    )
    .all(userId);
  return chats
    .map((chat) => publicChat(chat, userId))
    .sort((a, b) => (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt));
}

function emitToChat(chatId, event, payload) {
  io.to(`chat:${chatId}`).emit(event, payload);
}

function emitChatRefresh(chatId) {
  for (const userId of memberIds(chatId)) {
    const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId);
    if (!chat) continue;
    io.to(`user:${userId}`).emit("chat:upsert", publicChat(chat, userId));
  }
}

function ensureReceiptRows(messageId, chatId, senderId) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at, read_at)
     VALUES (?, ?, NULL, NULL)`
  );
  for (const userId of memberIds(chatId)) {
    if (userId === senderId) continue;
    insert.run(messageId, userId);
  }
}

function markDeliveredForUser(userId) {
  const pending = db
    .prepare(
      `SELECT r.message_id, m.chat_id, m.sender_id
       FROM message_receipts r
       JOIN messages m ON m.id = r.message_id
       WHERE r.user_id = ? AND r.delivered_at IS NULL`
    )
    .all(userId);
  const stamp = now();
  const update = db.prepare(
    "UPDATE message_receipts SET delivered_at = ? WHERE message_id = ? AND user_id = ? AND delivered_at IS NULL"
  );
  const touched = new Set();
  for (const row of pending) {
    update.run(stamp, row.message_id, userId);
    touched.add(row.message_id);
  }
  for (const messageId of touched) {
    const message = hydrateMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId));
    if (!message || isExpired(message)) continue;
    emitToChat(message.chat_id, "receipt", {
      messageId,
      chatId: message.chat_id,
      receipt: receiptState(message),
    });
  }
}

function markChatRead(chatId, userId) {
  const stamp = now();
  db.prepare("UPDATE chat_members SET last_read_at = ? WHERE chat_id = ? AND user_id = ?").run(
    stamp,
    chatId,
    userId
  );
  const unread = db
    .prepare(
      `SELECT m.id FROM messages m
       LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id = ?
       WHERE m.chat_id = ? AND m.sender_id != ? AND m.type != 'system'
         AND (r.read_at IS NULL OR r.message_id IS NULL)
         AND (m.expires_at IS NULL OR m.expires_at > ?)`
    )
    .all(userId, chatId, userId, stamp);
  const upsert = db.prepare(
    `INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(message_id, user_id) DO UPDATE SET
       delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
       read_at = COALESCE(message_receipts.read_at, excluded.read_at)`
  );
  for (const row of unread) {
    upsert.run(row.id, userId, stamp, stamp);
    const message = hydrateMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(row.id));
    if (!message) continue;
    emitToChat(chatId, "receipt", {
      messageId: row.id,
      chatId,
      receipt: receiptState(message),
    });
  }
  emitChatRefresh(chatId);
}

function findDirectChat(a, b) {
  return db
    .prepare(
      `SELECT c.* FROM chats c
       WHERE c.type = 'direct'
         AND EXISTS (SELECT 1 FROM chat_members m WHERE m.chat_id = c.id AND m.user_id = ?)
         AND EXISTS (SELECT 1 FROM chat_members m WHERE m.chat_id = c.id AND m.user_id = ?)
         AND (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id = c.id) = 2`
    )
    .get(a, b);
}

function createSystemMessage(chatId, actor, body) {
  const id = uuid();
  db.prepare(
    `INSERT INTO messages (id, chat_id, sender_id, sender_name, type, body, created_at)
     VALUES (?, ?, ?, ?, 'system', ?, ?)`
  ).run(id, chatId, actor.id, actor.display_name, encryptBody(body), now());
  return hydrateMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(id));
}

function createCallMessage(chatId, actor, body) {
  const id = uuid();
  db.prepare(
    `INSERT INTO messages (id, chat_id, sender_id, sender_name, type, body, created_at)
     VALUES (?, ?, ?, ?, 'call', ?, ?)`
  ).run(id, chatId, actor.id, actor.display_name, encryptBody(body), now());
  const message = hydrateMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(id));
  emitToChat(chatId, "message:new", publicMessage(message));
  emitChatRefresh(chatId);
  return message;
}

function cleanupExpiredMessages() {
  const stamp = now();
  const expired = db
    .prepare("SELECT id, chat_id, attachment_path FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?")
    .all(stamp);
  if (!expired.length) return 0;
  const touched = new Set();
  const tx = db.transaction(() => {
    const del = db.prepare("DELETE FROM messages WHERE id = ?");
    for (const row of expired) {
      del.run(row.id);
      touched.add(row.chat_id);
    }
  });
  tx();
  for (const row of expired) {
    if (row.attachment_path) {
      fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(row.attachment_path))).catch(() => {});
    }
  }
  for (const chatId of touched) {
    emitToChat(chatId, "messages:expired", { chatId, messageIds: expired.filter((row) => row.chat_id === chatId).map((row) => row.id) });
    emitChatRefresh(chatId);
  }
  return expired.length;
}

function formatCallDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function callLabel(kind) {
  return kind === "video" ? "Görüntülü arama" : "Sesli arama";
}

function emitCall(userId, event, payload) {
  io.to(`user:${userId}`).emit(event, payload);
}

function clearCallTimer(call) {
  if (call?.timer) {
    clearTimeout(call.timer);
    call.timer = null;
  }
}

function finishCall(call, { status, actor, notify = true } = {}) {
  if (!call || call.closed) return;
  call.closed = true;
  clearCallTimer(call);
  forgetPendingCall(call);
  calls.delete(call.id);
  if (userCall.get(call.callerId) === call.id) userCall.delete(call.callerId);
  if (userCall.get(call.calleeId) === call.id) userCall.delete(call.calleeId);

  const durationMs = call.answeredAt ? now() - call.answeredAt : 0;
  let body = callLabel(call.kind);
  if (status === "ended") body = `${callLabel(call.kind)} · ${formatCallDuration(durationMs)}`;
  else if (status === "declined") body = `Reddedilen ${call.kind === "video" ? "görüntülü" : "sesli"} arama`;
  else if (status === "missed") body = `Cevapsız ${call.kind === "video" ? "görüntülü" : "sesli"} arama`;
  else if (status === "busy") body = `Meşgul · ${callLabel(call.kind)}`;
  else if (status === "unavailable") body = `Ulaşılamayan ${call.kind === "video" ? "görüntülü" : "sesli"} arama`;
  else body = `${callLabel(call.kind)} sonlandı`;

  const author = actor || getUserById(call.callerId);
  if (author) createCallMessage(call.chatId, author, body);

  if (!notify) return;
  const payload = { callId: call.id, chatId: call.chatId, status, durationMs, body };
  const callerPayload = status === "missed" ? { ...payload, reason: "Yanıt verilmedi" } : payload;
  const calleePayload = status === "missed" ? { ...payload, reason: "Cevapsız arama." } : payload;
  emitCall(call.callerId, "call:ended", callerPayload);
  emitCall(call.calleeId, "call:ended", calleePayload);
}

function getCallForUser(userId, callId) {
  const call = calls.get(String(callId || ""));
  if (!call) return null;
  if (call.callerId !== userId && call.calleeId !== userId) return null;
  return call;
}

function joinUserRooms(socket, userId) {
  socket.join(`user:${userId}`);
  const chats = db.prepare("SELECT chat_id FROM chat_members WHERE user_id = ?").all(userId);
  for (const row of chats) socket.join(`chat:${row.chat_id}`);
}

function broadcastPresence(userId) {
  const user = getUserById(userId);
  if (!user) return;
  const payload = {
    userId,
    online: isOnline(userId),
    lastSeen: user.last_seen,
  };
  const peers = db
    .prepare(
      `SELECT DISTINCT m2.user_id AS id
       FROM chat_members m1
       JOIN chat_members m2 ON m2.chat_id = m1.chat_id
       WHERE m1.user_id = ? AND m2.user_id != ?`
    )
    .all(userId, userId);
  for (const peer of peers) io.to(`user:${peer.id}`).emit("presence", payload);
  io.to(`user:${userId}`).emit("presence", payload);
}

function removeUserAccount(targetId) {
  const target = getUserById(targetId);
  if (!target) throw httpError(404, "Üye bulunamadı.");
  if (target.role === "admin") throw httpError(400, "Yönetici hesabı silinemez.");

  const chats = db.prepare("SELECT chat_id FROM chat_members WHERE user_id = ?").all(targetId);
  const tx = db.transaction(() => {
    db.prepare("UPDATE messages SET sender_id = NULL WHERE sender_id = ?").run(targetId);
    db.prepare("DELETE FROM chat_members WHERE user_id = ?").run(targetId);
    db.prepare("DELETE FROM invite_redemptions WHERE user_id = ?").run(targetId);
    db.prepare("DELETE FROM users WHERE id = ?").run(targetId);
    for (const row of chats) {
      const remaining = db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id = ?").get(row.chat_id).n;
      const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(row.chat_id);
      if (!chat) continue;
      if (remaining === 0 || (chat.type === "direct" && remaining < 2)) {
        db.prepare("DELETE FROM chats WHERE id = ?").run(row.chat_id);
      }
    }
  });
  tx();

  if (target.avatar_path) {
    const avatarFile = path.join(UPLOAD_DIR, path.basename(target.avatar_path));
    fs.promises.unlink(avatarFile).catch(() => {});
  }

  const sockets = online.get(targetId);
  if (sockets) {
    for (const socketId of sockets) {
      const sock = io.sockets.sockets.get(socketId);
      if (sock) {
        sock.emit("session:ended", { reason: "Hesabınız aile yöneticisi tarafından kaldırıldı." });
        sock.disconnect(true);
      }
    }
  }
  online.delete(targetId);
  for (const row of chats) emitChatRefresh(row.chat_id);
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, name: "Sohbet" });
});

app.get("/api/auth/status", (_req, res) => {
  res.json({
    needsSetup: userCount() === 0,
    registration: userCount() === 0 ? "open" : "invite",
    demoEnabled: process.env.SEED_DEMO !== "0",
  });
});

app.post("/api/auth/register", (req, res, next) => {
  try {
    const ip = req.ip || "local";
    if (!rateLimit(`reg:${ip}`, 20, 15 * 60 * 1000)) {
      throw httpError(429, "Çok fazla deneme. Lütfen biraz sonra tekrar deneyin.");
    }

    const handle = normalizeHandle(req.body.handle);
    const displayName = String(req.body.displayName || "").trim();
    const password = String(req.body.password || "");
    const inviteCode = normalizeInvite(req.body.inviteCode);
    const firstUser = userCount() === 0;

    if (!isValidHandle(handle)) {
      throw httpError(400, "Kullanıcı adı 3-24 karakter olmalı veya geçerli bir telefon numarası girin.");
    }
    if (displayName.length < 2 || displayName.length > 40) {
      throw httpError(400, "Görünen ad 2-40 karakter olmalı.");
    }
    if (password.length < 6 || password.length > 72) {
      throw httpError(400, "Şifre en az 6 karakter olmalı.");
    }
    if (getUserByHandle(handle)) {
      throw httpError(409, "Bu kullanıcı adı veya telefon zaten kayıtlı.");
    }

    let invite = null;
    if (!firstUser) {
      invite = findUsableInvite(inviteCode);
      if (!invite) throw httpError(400, "Geçersiz davet kodu");
    }

    const id = uuid();
    const createdAt = now();
    const color = AVATAR_COLORS[crypto.randomInt(AVATAR_COLORS.length)];
    const role = firstUser ? "admin" : "member";

    const tx = db.transaction(() => {
      if (invite) {
        const fresh = db.prepare("SELECT * FROM invite_codes WHERE id = ?").get(invite.id);
        if (!fresh || inviteStatus(fresh) !== "active") {
          throw httpError(400, "Geçersiz davet kodu");
        }
        db.prepare("UPDATE invite_codes SET use_count = use_count + 1 WHERE id = ?").run(invite.id);
      }
      db.prepare(
        `INSERT INTO users (id, handle, display_name, password_hash, bio, avatar_color, role, last_seen, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, handle, displayName, hashPassword(password), "Merhaba, Sohbet kullanıyorum.", color, role, createdAt, createdAt);
      if (invite) {
        db.prepare(
          "INSERT INTO invite_redemptions (id, invite_id, user_id, redeemed_at) VALUES (?, ?, ?, ?)"
        ).run(uuid(), invite.id, id, createdAt);
      }
      if (firstUser) {
        db.prepare(
          `INSERT INTO invite_codes (id, code, kind, max_uses, use_count, created_by, created_at)
           VALUES (?, ?, 'multi', NULL, 0, ?, ?)`
        ).run(uuid(), generateInviteCode(), id, createdAt);
      }
    });
    tx();

    const user = getUserById(id);
    const token = signToken(user);
    setAuthCookie(res, token);
    res.status(201).json({ user: publicUser(user, { online: true }), token });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/login", (req, res, next) => {
  try {
    const ip = req.ip || "local";
    if (!rateLimit(`login:${ip}`, 30, 15 * 60 * 1000)) {
      throw httpError(429, "Çok fazla deneme. Lütfen biraz sonra tekrar deneyin.");
    }
    const handle = normalizeHandle(req.body.handle);
    const password = String(req.body.password || "");
    const user = getUserByHandle(handle);
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw httpError(401, "Kullanıcı adı veya şifre hatalı.");
    }
    db.prepare("UPDATE users SET last_seen = ? WHERE id = ?").run(now(), user.id);
    const token = signToken(user);
    setAuthCookie(res, token);
    res.json({ user: publicUser(getUserById(user.id), { online: isOnline(user.id) }), token });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/logout", (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.get("/api/me", requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user, { online: true }) });
});

app.get("/api/push/public-key", requireAuth, (_req, res) => {
  res.json({ publicKey: push.publicKey() });
});

app.post("/api/push/subscribe", requireAuth, (req, res, next) => {
  try {
    const row = push.saveSubscription(req.user.id, req.body?.subscription || req.body, req.headers["user-agent"]);
    res.status(201).json({ ok: true, id: row.id });
  } catch (err) {
    next(err);
  }
});

app.post("/api/push/unsubscribe", requireAuth, (req, res, next) => {
  try {
    push.deleteSubscription(req.user.id, req.body?.endpoint || req.body?.subscription?.endpoint);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.patch("/api/me", requireAuth, (req, res, next) => {
  try {
    const displayName = req.body.displayName != null ? String(req.body.displayName).trim() : req.user.display_name;
    const bio = req.body.bio != null ? String(req.body.bio).trim() : req.user.bio;
    const phone = req.body.phone != null ? normalizePhone(req.body.phone) : (req.user.phone || "");
    if (displayName.length < 2 || displayName.length > 40) {
      throw httpError(400, "Görünen ad 2-40 karakter olmalı.");
    }
    if (bio.length > 140) throw httpError(400, "Hakkımda en fazla 140 karakter olabilir.");
    if (phone == null) throw httpError(400, "Telefon numarası 10-15 haneli olmalı.");
    db.prepare("UPDATE users SET display_name = ?, bio = ?, phone = ? WHERE id = ?").run(displayName, bio, phone, req.user.id);
    const user = getUserById(req.user.id);
    for (const chatId of db.prepare("SELECT chat_id FROM chat_members WHERE user_id = ?").all(user.id).map((row) => row.chat_id)) {
      emitChatRefresh(chatId);
    }
    res.json({ user: publicUser(user, { online: true }) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/me/avatar", requireAuth, (req, res, next) => {
  avatarUpload.single("avatar")(req, res, (err) => {
    if (err) return next(httpError(400, err.message || "Avatar yüklenemedi."));
    try {
      if (!req.file) throw httpError(400, "Bir görsel seçin.");
      if (!req.file.mimetype.startsWith("image/")) {
        fs.unlinkSync(req.file.path);
        throw httpError(400, "Avatar için bir görsel seçin.");
      }
      if (req.user.avatar_path) {
        fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(req.user.avatar_path))).catch(() => {});
      }
      db.prepare("UPDATE users SET avatar_path = ? WHERE id = ?").run(req.file.filename, req.user.id);
      res.json({ user: publicUser(getUserById(req.user.id), { online: true }) });
    } catch (error) {
      next(error);
    }
  });
});

app.get("/api/avatars/:userId", requireAuth, (req, res, next) => {
  try {
    const user = getUserById(req.params.userId);
    if (!user || !user.avatar_path) throw httpError(404, "Avatar yok.");
    const filePath = path.join(UPLOAD_DIR, path.basename(user.avatar_path));
    if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) throw httpError(404, "Avatar yok.");
    res.sendFile(filePath);
  } catch (err) {
    next(err);
  }
});

app.get("/api/users", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const rows = db
    .prepare("SELECT * FROM users WHERE id != ? ORDER BY display_name COLLATE NOCASE")
    .all(req.user.id);
  const users = rows
    .filter((row) => {
      if (!q) return true;
      return row.display_name.toLowerCase().includes(q) || row.handle.toLowerCase().includes(q);
    })
    .map((row) => publicUser(row, { online: isOnline(row.id) }));
  res.json({ users });
});

app.get("/api/chats", requireAuth, (req, res) => {
  res.json({ chats: listChats(req.user.id) });
});

app.post("/api/chats/direct", requireAuth, (req, res, next) => {
  try {
    const otherId = String(req.body.userId || "");
    if (!otherId || otherId === req.user.id) throw httpError(400, "Geçerli bir kişi seçin.");
    const other = getUserById(otherId);
    if (!other) throw httpError(404, "Kişi bulunamadı.");
    let chat = findDirectChat(req.user.id, otherId);
    if (!chat) {
      const id = uuid();
      const createdAt = now();
      const tx = db.transaction(() => {
        db.prepare(
          "INSERT INTO chats (id, type, name, created_by, created_at) VALUES (?, 'direct', NULL, ?, ?)"
        ).run(id, req.user.id, createdAt);
        const add = db.prepare(
          "INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, 'member', ?, ?)"
        );
        add.run(id, req.user.id, createdAt, createdAt);
        add.run(id, otherId, createdAt, 0);
      });
      tx();
      chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(id);
      for (const userId of [req.user.id, otherId]) {
        io.in(`user:${userId}`).socketsJoin(`chat:${id}`);
      }
      emitChatRefresh(id);
    }
    res.json({ chat: publicChat(chat, req.user.id) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/chats/group", requireAuth, (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    const memberIdsInput = Array.isArray(req.body.memberIds) ? req.body.memberIds.map(String) : [];
    if (name.length < 2 || name.length > 60) throw httpError(400, "Grup adı 2-60 karakter olmalı.");
    const unique = [...new Set(memberIdsInput.filter((id) => id && id !== req.user.id))];
    if (unique.length < 1) throw httpError(400, "Gruba en az bir kişi ekleyin.");
    for (const id of unique) {
      if (!getUserById(id)) throw httpError(400, "Seçilen kişilerden biri bulunamadı.");
    }
    const id = uuid();
    const createdAt = now();
    const members = [req.user.id, ...unique];
    const tx = db.transaction(() => {
      db.prepare(
        "INSERT INTO chats (id, type, name, created_by, created_at) VALUES (?, 'group', ?, ?, ?)"
      ).run(id, name, req.user.id, createdAt);
      const add = db.prepare(
        "INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?)"
      );
      for (const userId of members) {
        add.run(id, userId, userId === req.user.id ? "admin" : "member", createdAt, userId === req.user.id ? createdAt : 0);
      }
      createSystemMessage(id, req.user, `${req.user.display_name} grubu oluşturdu`);
    });
    tx();
    for (const userId of members) io.in(`user:${userId}`).socketsJoin(`chat:${id}`);
    const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(id);
    emitChatRefresh(id);
    const system = lastMessage(id);
    if (system) emitToChat(id, "message:new", publicMessage(system));
    res.status(201).json({ chat: publicChat(chat, req.user.id) });
  } catch (err) {
    next(err);
  }
});

app.get("/api/chats/:id", requireAuth, (req, res, next) => {
  try {
    assertMember(req.params.id, req.user.id);
    const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(req.params.id);
    if (!chat) throw httpError(404, "Sohbet bulunamadı.");
    res.json({ chat: publicChat(chat, req.user.id) });
  } catch (err) {
    next(err);
  }
});

app.patch("/api/chats/:id/disappearing", requireAuth, (req, res, next) => {
  try {
    assertMember(req.params.id, req.user.id);
    const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(req.params.id);
    if (!chat) throw httpError(404, "Sohbet bulunamadı.");
    const seconds = Number(req.body?.seconds);
    if (!DISAPPEARING_OPTIONS.has(seconds)) {
      throw httpError(400, "Kaybolan mesajlar için Kapalı, 24 saat veya 7 gün seçin.");
    }
    const previous = Number(chat.disappearing_seconds) || 0;
    if (previous !== seconds) {
      db.prepare("UPDATE chats SET disappearing_seconds = ? WHERE id = ?").run(seconds, chat.id);
      const label = disappearingLabel(seconds);
      const note = seconds
        ? `⏱️ Kaybolan mesajlar: ${label}`
        : "⏱️ Kaybolan mesajlar kapatıldı";
      const system = createSystemMessage(chat.id, req.user, note);
      emitToChat(chat.id, "message:new", publicMessage(system));
      emitToChat(chat.id, "chat:disappearing", {
        chatId: chat.id,
        disappearingSeconds: seconds,
        label,
      });
      emitChatRefresh(chat.id);
    }
    const updated = db.prepare("SELECT * FROM chats WHERE id = ?").get(chat.id);
    res.json({ chat: publicChat(updated, req.user.id) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/chats/:id/members", requireAuth, (req, res, next) => {
  try {
    const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(req.params.id);
    if (!chat || chat.type !== "group") throw httpError(404, "Grup bulunamadı.");
    const me = assertMember(chat.id, req.user.id);
    if (me.role !== "admin" && req.user.role !== "admin") {
      throw httpError(403, "Üye eklemek için grup yöneticisi olmalısınız.");
    }
    const ids = Array.isArray(req.body.userIds) ? req.body.userIds.map(String) : [];
    const added = [];
    const insert = db.prepare(
      "INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, 'member', ?, 0)"
    );
    for (const userId of ids) {
      const user = getUserById(userId);
      if (!user) continue;
      const result = insert.run(chat.id, userId, now());
      if (result.changes) {
        added.push(user);
        io.in(`user:${userId}`).socketsJoin(`chat:${chat.id}`);
      }
    }
    if (added.length) {
      const names = added.map((u) => u.display_name).join(", ");
      const system = createSystemMessage(chat.id, req.user, `${req.user.display_name}, ${names} kişisini ekledi`);
      emitToChat(chat.id, "message:new", publicMessage(system));
      emitChatRefresh(chat.id);
    }
    res.json({ chat: publicChat(chat, req.user.id) });
  } catch (err) {
    next(err);
  }
});

app.get("/api/chats/:id/messages", requireAuth, (req, res, next) => {
  try {
    assertMember(req.params.id, req.user.id);
    const q = String(req.query.q || "").trim();
    const before = Number(req.query.before) || null;
    const limit = Math.min(Number(req.query.limit) || 80, 120);
    const stamp = now();
    let rows;
    if (q) {
      const needle = q.toLocaleLowerCase("tr-TR");
      rows = db
        .prepare(
          `SELECT * FROM messages
           WHERE chat_id = ? AND deleted_at IS NULL AND ${NOT_EXPIRED_SQL}
           ORDER BY created_at DESC LIMIT 400`
        )
        .all(req.params.id, stamp)
        .map(hydrateMessage)
        .filter((row) => String(row.body || "").toLocaleLowerCase("tr-TR").includes(needle))
        .slice(0, limit);
      rows.reverse();
    } else if (before) {
      rows = db
        .prepare(
          `SELECT * FROM messages WHERE chat_id = ? AND created_at < ? AND ${NOT_EXPIRED_SQL}
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(req.params.id, before, stamp, limit);
      rows.reverse();
    } else {
      rows = db
        .prepare(
          `SELECT * FROM messages WHERE chat_id = ? AND ${NOT_EXPIRED_SQL}
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(req.params.id, stamp, limit);
      rows.reverse();
    }
    res.json({ messages: rows.map(publicMessage) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/chats/:id/read", requireAuth, (req, res, next) => {
  try {
    assertMember(req.params.id, req.user.id);
    markChatRead(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post("/api/chats/:id/messages", requireAuth, (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      return next(httpError(400, tooBig ? "Dosya çok büyük. Fotoğraf ve ses 10 MB, video 25 MB sınırındadır." : (err.message || "Dosya yüklenemedi.")));
    }
    try {
      assertMember(req.params.id, req.user.id);
      const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(req.params.id);
      if (!chat) throw httpError(404, "Sohbet bulunamadı.");
      const stickerId = String(req.body.stickerId || "").trim();
      const body = String(req.body.body || "").trim();
      const replyToId = req.body.replyToId ? String(req.body.replyToId) : null;
      const clientId = String(req.body.clientId || "").trim().slice(0, 80) || null;
      if (clientId) {
        const existing = hydrateMessage(db.prepare("SELECT * FROM messages WHERE sender_id = ? AND client_id = ?").get(req.user.id, clientId));
        if (existing && !isExpired(existing)) {
          res.json({ message: publicMessage(existing) });
          return;
        }
      }
      if (!body && !req.file && !stickerId) throw httpError(400, "Mesaj veya dosya gerekli.");
      if (body.length > 4000) throw httpError(400, "Mesaj en fazla 4000 karakter olabilir.");
      if (stickerId && !isSupportedStickerId(stickerId)) throw httpError(400, "Bu sticker desteklenmiyor.");
      if (replyToId) {
        const reply = db.prepare("SELECT * FROM messages WHERE id = ? AND chat_id = ?").get(replyToId, req.params.id);
        if (!reply || isExpired(reply)) throw httpError(400, "Yanıtlanan mesaj bulunamadı.");
      }
      if (req.file) {
        const limitError = uploadLimitError(req.file);
        if (limitError) {
          fs.promises.unlink(req.file.path).catch(() => {});
          throw httpError(400, limitError);
        }
      }

      let type = "text";
      let storedBody = body;
      if (stickerId) {
        type = "sticker";
        storedBody = stickerId;
      } else if (req.file) {
        type = classifyUpload(req.file) || "file";
      }

      const id = uuid();
      const createdAt = now();
      const expiresAt = expiresAtForChat(chat, createdAt, type);
      db.prepare(
        `INSERT INTO messages (
           id, chat_id, sender_id, sender_name, type, body,
           attachment_path, attachment_name, attachment_mime, attachment_size,
           reply_to_id, created_at, client_id, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.params.id,
        req.user.id,
        req.user.display_name,
        type,
        encryptBody(storedBody),
        req.file ? req.file.filename : null,
        req.file ? path.basename(req.file.originalname).slice(0, 120) : null,
        req.file ? mimeForFile(req.file) : null,
        req.file ? req.file.size : null,
        replyToId,
        createdAt,
        clientId,
        expiresAt
      );
      ensureReceiptRows(id, req.params.id, req.user.id);
      for (const userId of memberIds(req.params.id)) {
        if (userId !== req.user.id && isOnline(userId)) {
          db.prepare(
            "UPDATE message_receipts SET delivered_at = ? WHERE message_id = ? AND user_id = ?"
          ).run(createdAt, id, userId);
        }
      }
      const message = publicMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(id));
      emitToChat(req.params.id, "message:new", message);
      emitChatRefresh(req.params.id);
      notifyChatMessage(message, req.user);
      res.status(201).json({ message });
    } catch (error) {
      if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
      next(error);
    }
  });
});

app.delete("/api/messages/:id", requireAuth, (req, res, next) => {
  try {
    const message = hydrateMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(req.params.id));
    if (!message || isExpired(message)) throw httpError(404, "Mesaj bulunamadı.");
    assertMember(message.chat_id, req.user.id);
    if (message.sender_id !== req.user.id) throw httpError(403, "Yalnızca kendi mesajınızı silebilirsiniz.");
    if (message.type === "system" || message.type === "call") throw httpError(400, "Bu mesaj silinemez.");
    db.prepare("UPDATE messages SET deleted_at = ?, body = '' WHERE id = ?").run(now(), message.id);
    if (message.attachment_path) {
      fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(message.attachment_path))).catch(() => {});
    }
    const updated = publicMessage(db.prepare("SELECT * FROM messages WHERE id = ?").get(message.id));
    emitToChat(message.chat_id, "message:deleted", updated);
    emitChatRefresh(message.chat_id);
    res.json({ message: updated });
  } catch (err) {
    next(err);
  }
});

function serveChatFile(req, res, next) {
  try {
    const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(req.params.messageId);
    if (!message || !message.attachment_path || message.deleted_at || isExpired(message)) throw httpError(404, "Dosya bulunamadı.");
    assertMember(message.chat_id, req.user.id);
    const filePath = path.join(UPLOAD_DIR, path.basename(message.attachment_path));
    if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) throw httpError(404, "Dosya bulunamadı.");
    sendMediaFile(req, res, filePath, message.attachment_mime || "application/octet-stream", {
      downloadName: message.type === "file" ? (message.attachment_name || "dosya") : null,
    });
  } catch (err) {
    next(err);
  }
}

app.get("/api/files/:messageId", requireAuth, serveChatFile);
app.head("/api/files/:messageId", requireAuth, serveChatFile);

app.get("/api/stickers", requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM custom_stickers
       WHERE user_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`
    )
    .all(req.user.id);
  res.json({ stickers: rows.map(publicCustomSticker) });
});

app.get("/api/stickers/:id", requireAuth, (req, res, next) => {
  try {
    const row = db.prepare("SELECT * FROM custom_stickers WHERE id = ?").get(req.params.id);
    if (!row) throw httpError(404, "Çıkartma bulunamadı.");
    res.json({ sticker: publicCustomSticker(row) });
  } catch (err) {
    next(err);
  }
});

app.get("/api/stickers/:id/image", requireAuth, (req, res, next) => {
  try {
    const row = db.prepare("SELECT * FROM custom_stickers WHERE id = ?").get(req.params.id);
    if (!row || !row.image_path) throw httpError(404, "Çıkartma görseli yok.");
    const filePath = path.join(UPLOAD_DIR, path.basename(row.image_path));
    if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) throw httpError(404, "Çıkartma görseli yok.");
    sendMediaFile(req, res, filePath, row.image_mime || "image/png");
  } catch (err) {
    next(err);
  }
});

app.post("/api/stickers", requireAuth, (req, res, next) => {
  stickerUpload.single("image")(req, res, (err) => {
    if (err) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      return next(httpError(400, tooBig ? "Çıkartma görseli en fazla 10 MB olabilir." : (err.message || "Çıkartma yüklenemedi.")));
    }
    try {
      const count = db
        .prepare("SELECT COUNT(*) AS n FROM custom_stickers WHERE user_id = ? AND deleted_at IS NULL")
        .get(req.user.id).n;
      if (count >= MAX_CUSTOM_STICKERS) {
        if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
        throw httpError(400, "En fazla 60 özel çıkartma kaydedebilirsiniz.");
      }
      const source = req.file ? "photo" : "emoji";
      const emoji = String(req.body.emoji || "").trim().slice(0, 8);
      if (source === "emoji" && !emoji) throw httpError(400, "Bir emoji veya fotoğraf seçin.");
      if (req.file) {
        const limitError = uploadLimitError(req.file);
        if (limitError) {
          fs.promises.unlink(req.file.path).catch(() => {});
          throw httpError(400, limitError);
        }
      }
      const shape = STICKER_SHAPES.has(String(req.body.shape || "")) ? String(req.body.shape) : "round";
      const animation = STICKER_ANIMS.has(String(req.body.animation || "")) ? String(req.body.animation) : "bounce";
      const captionPos = String(req.body.captionPos || "") === "top" ? "top" : "bottom";
      const id = uuid();
      db.prepare(
        `INSERT INTO custom_stickers (
           id, user_id, source, image_path, image_mime, emoji, bg_from, bg_to,
           caption, caption_pos, shape, animation, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.user.id,
        source,
        req.file ? req.file.filename : null,
        req.file ? mimeForFile(req.file) : null,
        source === "emoji" ? emoji : "",
        normalizeHex(req.body.bgFrom, "#0f766e"),
        normalizeHex(req.body.bgTo, "#115e59"),
        normalizeCaption(req.body.caption),
        captionPos,
        shape,
        animation,
        now()
      );
      const sticker = publicCustomSticker(db.prepare("SELECT * FROM custom_stickers WHERE id = ?").get(id));
      res.status(201).json({ sticker });
    } catch (error) {
      if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
      next(error);
    }
  });
});

app.delete("/api/stickers/:id", requireAuth, (req, res, next) => {
  try {
    const row = db.prepare("SELECT * FROM custom_stickers WHERE id = ?").get(req.params.id);
    if (!row || row.deleted_at) throw httpError(404, "Çıkartma bulunamadı.");
    if (row.user_id !== req.user.id) throw httpError(403, "Yalnızca kendi çıkartmanızı silebilirsiniz.");
    db.prepare("UPDATE custom_stickers SET deleted_at = ? WHERE id = ?").run(now(), row.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post("/api/translate", requireAuth, async (req, res, next) => {
  try {
    const text = String(req.body?.text || "").trim();
    const targetLang = normalizeLang(req.body?.targetLang, "tr");
    const sourceLang = normalizeLang(req.body?.sourceLang || "auto", "auto");
    if (!text) throw httpError(400, "Çevrilecek metin gerekli.");
    if (text.length > 4000) throw httpError(400, "Metin en fazla 4000 karakter olabilir.");
    if (!targetLang || targetLang === "auto") throw httpError(400, "Geçerli bir hedef dil seçin.");
    if (!sourceLang) throw httpError(400, "Geçerli bir kaynak dil seçin.");
    if (sourceLang !== "auto" && sourceLang === targetLang) {
      res.json({ translatedText: text, targetLang, sourceLang, detectedSource: sourceLang, provider: "same", cached: false });
      return;
    }
    const result = await translateText(text, sourceLang, targetLang);
    res.json({ ...result, targetLang, sourceLang });
  } catch (err) {
    next(err);
  }
});

app.get("/api/search", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const chats = listChats(req.user.id).filter((chat) => {
    if (!q) return true;
    const hay = `${chat.name} ${chat.lastMessage?.body || ""} ${chat.peer?.handle || ""}`.toLowerCase();
    return hay.includes(q);
  });
  const users = db
    .prepare("SELECT * FROM users WHERE id != ? ORDER BY display_name COLLATE NOCASE")
    .all(req.user.id)
    .filter((row) => !q || row.display_name.toLowerCase().includes(q) || row.handle.toLowerCase().includes(q))
    .map((row) => publicUser(row, { online: isOnline(row.id) }));
  res.json({ chats, users });
});

app.get("/api/admin/overview", requireAuth, requireAdmin, (_req, res) => {
  const invites = db.prepare("SELECT * FROM invite_codes ORDER BY created_at DESC").all().map(publicInvite);
  const members = db
    .prepare("SELECT * FROM users ORDER BY created_at ASC")
    .all()
    .map((row) => publicUser(row, { online: isOnline(row.id), createdAt: row.created_at }));
  res.json({
    invites,
    activeInvites: invites.filter((invite) => invite.status === "active"),
    members,
  });
});

app.post("/api/admin/invites", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const kind = req.body.kind === "single" ? "single" : "multi";
    let maxUses = null;
    if (kind === "single") maxUses = 1;
    else if (req.body.maxUses != null && req.body.maxUses !== "") {
      maxUses = Number(req.body.maxUses);
      if (!Number.isInteger(maxUses) || maxUses < 2 || maxUses > 500) {
        throw httpError(400, "Çok kullanımlık kod için kullanım sayısı 2-500 arasında olmalı.");
      }
    }
    let code = generateInviteCode();
    for (let i = 0; i < 5; i += 1) {
      const exists = db.prepare("SELECT id FROM invite_codes WHERE code = ?").get(code);
      if (!exists) break;
      code = generateInviteCode();
    }
    const id = uuid();
    db.prepare(
      `INSERT INTO invite_codes (id, code, kind, max_uses, use_count, created_by, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`
    ).run(id, code, kind, maxUses, req.user.id, now());
    const row = db.prepare("SELECT * FROM invite_codes WHERE id = ?").get(id);
    res.status(201).json({ invite: publicInvite(row) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/admin/invites/:id/revoke", requireAuth, requireAdmin, (req, res, next) => {
  try {
    const row = db.prepare("SELECT * FROM invite_codes WHERE id = ?").get(req.params.id);
    if (!row) throw httpError(404, "Davet kodu bulunamadı.");
    if (!row.revoked_at) {
      db.prepare("UPDATE invite_codes SET revoked_at = ? WHERE id = ?").run(now(), row.id);
    }
    res.json({ invite: publicInvite(db.prepare("SELECT * FROM invite_codes WHERE id = ?").get(row.id)) });
  } catch (err) {
    next(err);
  }
});

app.delete("/api/admin/members/:id", requireAuth, requireAdmin, (req, res, next) => {
  try {
    if (req.params.id === req.user.id) throw httpError(400, "Kendi hesabınızı kaldıramazsınız.");
    removeUserAccount(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get("/api/backup/export", requireAuth, (req, res, next) => {
  try {
    const family = String(req.query.scope || "") === "family";
    if (family && req.user.role !== "admin") {
      throw httpError(403, "Aile yedeği yalnızca yönetici tarafından indirilebilir.");
    }
    const payload = family ? exportFamilyBackup() : exportUserBackup(req.user);
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = family ? `sohbet-aile-yedek-${stamp}.json` : `sohbet-yedek-${stamp}.json`;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

app.post("/api/backup/import", requireAuth, requireAdmin, express.json({ limit: "40mb" }), (req, res, next) => {
  try {
    const stats = importFamilyBackup(req.body || {});
    for (const chat of db.prepare("SELECT id FROM chats").all()) {
      emitChatRefresh(chat.id);
    }
    res.json({
      ok: true,
      message: "Yedek geri yüklendi. Sohbetler ve hesaplar güncellendi.",
      stats,
    });
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || "Bir hata oluştu." });
});

io.use((socket, next) => {
  const token =
    socket.handshake.auth?.token ||
    socket.handshake.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${COOKIE_NAME}=`))
      ?.slice(COOKIE_NAME.length + 1);
  const payload = verifyToken(token ? decodeURIComponent(token) : null);
  if (!payload) return next(new Error("Oturum gerekli."));
  const user = getUserById(payload.sub);
  if (!user) return next(new Error("Oturum gerekli."));
  socket.user = user;
  next();
});

io.on("connection", (socket) => {
  const userId = socket.user.id;
  if (!online.has(userId)) online.set(userId, new Set());
  online.get(userId).add(socket.id);
  joinUserRooms(socket, userId);
  db.prepare("UPDATE users SET last_seen = ? WHERE id = ?").run(now(), userId);
  markDeliveredForUser(userId);
  broadcastPresence(userId);
  deliverRingingCall(socket, userId);

  socket.on("app:state", (payload = {}) => {
    socket.appVisible = payload.visible !== false;
    socket.activeChatId = payload.chatId ? String(payload.chatId) : null;
  });

  socket.on("typing", (payload = {}) => {
    const chatId = String(payload.chatId || "");
    if (!chatId || !membership(chatId, userId)) return;
    const kind = payload.kind === "recording" ? "recording" : "typing";
    socket.to(`chat:${chatId}`).emit("typing", {
      chatId,
      userId,
      displayName: socket.user.display_name,
      isTyping: Boolean(payload.isTyping),
      kind,
    });
  });

  socket.on("chat:read", (payload = {}) => {
    const chatId = String(payload.chatId || "");
    if (!chatId || !membership(chatId, userId)) return;
    markChatRead(chatId, userId);
  });

  socket.on("call:invite", (payload = {}) => {
    const chatId = String(payload.chatId || "");
    const callId = String(payload.callId || uuid());
    const kind = payload.kind === "video" ? "video" : "audio";
    const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId);
    if (!chat || chat.type !== "direct" || !membership(chatId, userId)) {
      socket.emit("call:ended", { callId, status: "failed", reason: "Bu sohbette arama yapılamaz." });
      return;
    }
    const peerId = memberIds(chatId).find((id) => id !== userId);
    if (!peerId) {
      socket.emit("call:ended", { callId, status: "failed", reason: "Kişi bulunamadı." });
      return;
    }
    if (userCall.has(userId)) {
      socket.emit("call:ended", { callId, status: "busy", reason: "Zaten bir aramadasınız." });
      return;
    }
    if (userCall.has(peerId)) {
      socket.emit("call:ended", { callId, chatId, status: "busy", reason: "Kişi şu anda başka bir aramada." });
      emitCall(peerId, "call:busy-notice", { callId, from: publicUser(socket.user) });
      return;
    }
    const calleeOnline = isOnline(peerId);
    const call = {
      id: callId,
      chatId,
      kind,
      callerId: userId,
      calleeId: peerId,
      status: "ringing",
      createdAt: now(),
      answeredAt: null,
      timer: null,
      closed: false,
      pending: false,
    };
    calls.set(callId, call);
    userCall.set(userId, callId);
    userCall.set(peerId, callId);
    if (!calleeOnline) rememberPendingCall(call);
    call.timer = setTimeout(() => finishCall(call, { status: "missed" }), CALL_RING_MS);
    socket.emit("call:ringing", ringingPayload(call, { offline: !calleeOnline }));
    if (calleeOnline) {
      emitCall(peerId, "call:incoming", {
        callId,
        chatId,
        kind,
        from: publicUser(getUserById(userId), { online: true }),
      });
    }
    notifyIncomingCall(call, socket.user);
  });

  socket.on("call:accept", (payload = {}) => {
    const call = getCallForUser(userId, payload.callId);
    if (!call || call.calleeId !== userId || call.status !== "ringing") return;
    call.status = "active";
    call.answeredAt = now();
    clearCallTimer(call);
    emitCall(call.callerId, "call:accepted", { callId: call.id, chatId: call.chatId, kind: call.kind });
    socket.emit("call:accepted", { callId: call.id, chatId: call.chatId, kind: call.kind });
  });

  socket.on("call:decline", (payload = {}) => {
    const call = getCallForUser(userId, payload.callId);
    if (!call || call.status !== "ringing") return;
    finishCall(call, { status: "declined", actor: socket.user });
  });

  socket.on("call:offer", (payload = {}) => {
    const call = getCallForUser(userId, payload.callId);
    if (!call || call.callerId !== userId) return;
    emitCall(call.calleeId, "call:offer", { callId: call.id, sdp: payload.sdp });
  });

  socket.on("call:answer", (payload = {}) => {
    const call = getCallForUser(userId, payload.callId);
    if (!call || call.calleeId !== userId) return;
    emitCall(call.callerId, "call:answer", { callId: call.id, sdp: payload.sdp });
  });

  socket.on("call:ice", (payload = {}) => {
    const call = getCallForUser(userId, payload.callId);
    if (!call) return;
    const target = call.callerId === userId ? call.calleeId : call.callerId;
    emitCall(target, "call:ice", { callId: call.id, candidate: payload.candidate });
  });

  socket.on("call:hangup", (payload = {}) => {
    const call = getCallForUser(userId, payload.callId);
    if (!call) return;
    const status = call.status === "active" ? "ended" : (call.callerId === userId ? "missed" : "declined");
    finishCall(call, { status, actor: socket.user });
  });

  socket.on("disconnect", () => {
    const set = online.get(userId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) online.delete(userId);
    }
    if (!isOnline(userId)) {
      db.prepare("UPDATE users SET last_seen = ? WHERE id = ?").run(now(), userId);
      broadcastPresence(userId);
      const chats = db.prepare("SELECT chat_id FROM chat_members WHERE user_id = ?").all(userId);
      for (const row of chats) {
        socket.to(`chat:${row.chat_id}`).emit("typing", {
          chatId: row.chat_id,
          userId,
          displayName: socket.user.display_name,
          isTyping: false,
          kind: "typing",
        });
      }
      const callId = userCall.get(userId);
      if (callId) {
        const call = calls.get(callId);
        if (!call) return;
        if (call.status === "active") {
          finishCall(call, { status: "ended", actor: socket.user });
          return;
        }
        if (call.callerId === userId) {
          finishCall(call, { status: "missed", actor: socket.user });
          return;
        }
        if (call.calleeId === userId && call.status === "ringing") {
          rememberPendingCall(call);
          emitCall(call.callerId, "call:ringing", ringingPayload(call, { offline: true }));
          notifyIncomingCall(call, getUserById(call.callerId));
        }
      }
    }
  });
});

cleanupExpiredMessages();
setInterval(() => {
  try {
    cleanupExpiredMessages();
  } catch (err) {
    console.error("Kaybolan mesaj temizliği başarısız:", err.message || err);
  }
}, DISAPPEARING_CLEANUP_MS).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Sohbet hazır: http://127.0.0.1:${PORT}`);
  if (process.env.SEED_DEMO !== "0") {
    console.log(`Demo yönetici: ayse / demo123`);
    console.log(`Demo davet kodu: ${DEMO_INVITE_CODE}`);
  }
});
