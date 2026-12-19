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
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });

app.disable("x-powered-by");
app.use(express.json({ limit: "200kb" }));
app.use(cookieParser());
app.use(express.static(path.join(ROOT, "public")));

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = safeExt(file.originalname, file.mimetype);
      cb(null, `${uuid()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      cb(new Error("Bu dosya türü desteklenmiyor."));
      return;
    }
    cb(null, true);
  },
});

const online = new Map();
const loginAttempts = new Map();

function safeExt(originalName, mime) {
  const fromName = path.extname(String(originalName || "")).toLowerCase();
  const allowedExt = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".pdf", ".txt", ".doc", ".docx", ".xls", ".xlsx"]);
  if (allowedExt.has(fromName)) return fromName === ".jpeg" ? ".jpg" : fromName;
  const byMime = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
    "text/plain": ".txt",
  };
  return byMime[mime] || "";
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

function replyPreview(replyId) {
  if (!replyId) return null;
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(replyId);
  if (!row) return null;
  return {
    id: row.id,
    senderName: row.sender_name || "Ayrılan üye",
    body: row.deleted_at ? "Bu mesaj silindi" : row.body,
    type: row.type,
    deleted: Boolean(row.deleted_at),
  };
}

function publicMessage(row) {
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
    receipt: row.type === "system" ? null : receiptState(row),
  };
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
  return db
    .prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(chatId);
}

function unreadCount(chatId, userId, lastReadAt) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages
       WHERE chat_id = ? AND sender_id != ? AND type != 'system'
         AND deleted_at IS NULL AND created_at > ?`
    )
    .get(chatId, userId, lastReadAt || 0).n;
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
    const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
    if (!message) continue;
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
         AND (r.read_at IS NULL OR r.message_id IS NULL)`
    )
    .all(userId, chatId, userId);
  const upsert = db.prepare(
    `INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(message_id, user_id) DO UPDATE SET
       delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
       read_at = COALESCE(message_receipts.read_at, excluded.read_at)`
  );
  for (const row of unread) {
    upsert.run(row.id, userId, stamp, stamp);
    const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(row.id);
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
  ).run(id, chatId, actor.id, actor.display_name, body, now());
  return db.prepare("SELECT * FROM messages WHERE id = ?").get(id);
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

app.patch("/api/me", requireAuth, (req, res, next) => {
  try {
    const displayName = req.body.displayName != null ? String(req.body.displayName).trim() : req.user.display_name;
    const bio = req.body.bio != null ? String(req.body.bio).trim() : req.user.bio;
    if (displayName.length < 2 || displayName.length > 40) {
      throw httpError(400, "Görünen ad 2-40 karakter olmalı.");
    }
    if (bio.length > 140) throw httpError(400, "Hakkımda en fazla 140 karakter olabilir.");
    db.prepare("UPDATE users SET display_name = ?, bio = ? WHERE id = ?").run(displayName, bio, req.user.id);
    const user = getUserById(req.user.id);
    res.json({ user: publicUser(user, { online: true }) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/me/avatar", requireAuth, (req, res, next) => {
  upload.single("avatar")(req, res, (err) => {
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
    let rows;
    if (q) {
      rows = db
        .prepare(
          `SELECT * FROM messages
           WHERE chat_id = ? AND deleted_at IS NULL AND body LIKE ?
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(req.params.id, `%${q.replace(/[%_]/g, "")}%`, limit);
      rows.reverse();
    } else if (before) {
      rows = db
        .prepare(
          `SELECT * FROM messages WHERE chat_id = ? AND created_at < ?
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(req.params.id, before, limit);
      rows.reverse();
    } else {
      rows = db
        .prepare(
          `SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?`
        )
        .all(req.params.id, limit);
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
    if (err) return next(httpError(400, err.message || "Dosya yüklenemedi."));
    try {
      assertMember(req.params.id, req.user.id);
      const body = String(req.body.body || "").trim();
      const replyToId = req.body.replyToId ? String(req.body.replyToId) : null;
      if (!body && !req.file) throw httpError(400, "Mesaj veya dosya gerekli.");
      if (body.length > 4000) throw httpError(400, "Mesaj en fazla 4000 karakter olabilir.");
      if (replyToId) {
        const reply = db.prepare("SELECT * FROM messages WHERE id = ? AND chat_id = ?").get(replyToId, req.params.id);
        if (!reply) throw httpError(400, "Yanıtlanan mesaj bulunamadı.");
      }

      let type = "text";
      if (req.file) type = req.file.mimetype.startsWith("image/") ? "image" : "file";

      const id = uuid();
      const createdAt = now();
      db.prepare(
        `INSERT INTO messages (
           id, chat_id, sender_id, sender_name, type, body,
           attachment_path, attachment_name, attachment_mime, attachment_size,
           reply_to_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.params.id,
        req.user.id,
        req.user.display_name,
        type,
        body,
        req.file ? req.file.filename : null,
        req.file ? path.basename(req.file.originalname).slice(0, 120) : null,
        req.file ? req.file.mimetype : null,
        req.file ? req.file.size : null,
        replyToId,
        createdAt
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
      res.status(201).json({ message });
    } catch (error) {
      if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
      next(error);
    }
  });
});

app.delete("/api/messages/:id", requireAuth, (req, res, next) => {
  try {
    const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(req.params.id);
    if (!message) throw httpError(404, "Mesaj bulunamadı.");
    assertMember(message.chat_id, req.user.id);
    if (message.sender_id !== req.user.id) throw httpError(403, "Yalnızca kendi mesajınızı silebilirsiniz.");
    if (message.type === "system") throw httpError(400, "Sistem mesajı silinemez.");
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

app.get("/api/files/:messageId", requireAuth, (req, res, next) => {
  try {
    const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(req.params.messageId);
    if (!message || !message.attachment_path || message.deleted_at) throw httpError(404, "Dosya bulunamadı.");
    assertMember(message.chat_id, req.user.id);
    const filePath = path.join(UPLOAD_DIR, path.basename(message.attachment_path));
    if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) throw httpError(404, "Dosya bulunamadı.");
    if (message.attachment_mime) res.type(message.attachment_mime);
    if (message.type === "file") {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(message.attachment_name || "dosya")}`
      );
    }
    res.sendFile(filePath);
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

  socket.on("typing", (payload = {}) => {
    const chatId = String(payload.chatId || "");
    if (!chatId || !membership(chatId, userId)) return;
    socket.to(`chat:${chatId}`).emit("typing", {
      chatId,
      userId,
      displayName: socket.user.display_name,
      isTyping: Boolean(payload.isTyping),
    });
  });

  socket.on("chat:read", (payload = {}) => {
    const chatId = String(payload.chatId || "");
    if (!chatId || !membership(chatId, userId)) return;
    markChatRead(chatId, userId);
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
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Sohbet hazır: http://127.0.0.1:${PORT}`);
  if (process.env.SEED_DEMO !== "0") {
    console.log(`Demo yönetici: ayse / demo123`);
    console.log(`Demo davet kodu: ${DEMO_INVITE_CODE}`);
  }
});
