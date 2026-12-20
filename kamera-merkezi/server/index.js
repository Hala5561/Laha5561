"use strict";

const crypto = require("crypto");
const http = require("http");
const path = require("path");
const express = require("express");
const { WebSocketServer } = require("ws");
const db = require("./db");
const auth = require("./auth");
const publicCameras = require("./public-cameras");

const ROOT = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const HLS_DIST = path.join(ROOT, "node_modules", "hls.js", "dist");

const CAMERA_TYPES = new Set(["webrtc", "hls", "mjpeg", "demo", "youtube", "iframe"]);
const MAX_CAMERAS = 24;
const MAX_THUMB_BYTES = 150 * 1024;

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "300kb" }));
app.use(express.urlencoded({ extended: false, limit: "32kb" }));

const rateBuckets = new Map();
const rooms = new Map();

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown")
    .split(",")[0]
    .trim();
}

function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const key = `${req.path}:${clientIp(req)}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || [];
    const recent = bucket.filter((ts) => now - ts < windowMs);
    if (recent.length >= limit) {
      return res.status(429).json({ error: "Çok fazla istek. Lütfen biraz bekleyin." });
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    next();
  };
}

function sendError(res, error, fallback = "İstek işlenemedi.") {
  if (error.code === "USERNAME_TAKEN") {
    return res.status(409).json({ error: error.message });
  }
  console.error(error);
  return res.status(500).json({ error: fallback });
}

function normalizeUsername(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function validUsername(username) {
  return /^[a-z0-9_]{3,32}$/.test(username);
}

function validPassword(password) {
  return typeof password === "string" && password.length >= 6 && password.length <= 128;
}

function validHttpUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeSourceUrl(type, value) {
  const raw = String(value || "").trim();
  if (type === "youtube") {
    const watch = publicCameras.youtubeWatchUrl(raw);
    return watch;
  }
  if (!validHttpUrl(raw)) return null;
  return raw;
}

function needsSourceUrl(type) {
  return type === "hls" || type === "mjpeg" || type === "youtube" || type === "iframe";
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function thumbnailBytes(dataUrl) {
  const comma = String(dataUrl || "").indexOf(",");
  if (comma === -1) return Infinity;
  const b64 = dataUrl.slice(comma + 1);
  return Math.floor((b64.length * 3) / 4);
}

function validThumbnail(value) {
  if (value == null || value === "") return true;
  if (typeof value !== "string") return false;
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(value)) return false;
  return thumbnailBytes(value) <= MAX_THUMB_BYTES;
}

function newToken() {
  return crypto.randomBytes(24).toString("hex");
}

async function requireUser(req, res, next) {
  try {
    const userId = auth.sessionUserId(req);
    if (!userId) {
      return res.status(401).json({ error: "Oturum gerekli." });
    }
    const user = await db.findUserById(userId);
    if (!user) {
      auth.clearSessionCookie(req, res);
      return res.status(401).json({ error: "Oturum gerekli." });
    }
    req.user = user;
    next();
  } catch (error) {
    sendError(res, error, "Oturum doğrulanamadı.");
  }
}

function roomFor(cameraId) {
  let room = rooms.get(cameraId);
  if (!room) {
    room = { publisher: null, viewers: new Map() };
    rooms.set(cameraId, room);
  }
  return room;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function dropPublisher(cameraId, ws) {
  const room = rooms.get(cameraId);
  if (!room || room.publisher !== ws) return;
  room.publisher = null;
  for (const viewer of room.viewers.values()) {
    sendJson(viewer, { type: "publisher-offline" });
  }
}

function dropViewer(cameraId, viewerId, ws) {
  const room = rooms.get(cameraId);
  if (!room) return;
  if (room.viewers.get(viewerId) === ws) {
    room.viewers.delete(viewerId);
    sendJson(room.publisher, { type: "viewer-left", viewerId });
  }
}

app.get("/api/public-cameras", (_req, res) => {
  res.json({
    title: "Herkese Açık Dünya & Türkiye HD Kameraları",
    notice:
      "Yalnızca yasal olarak herkese açık şehir, manzara, sahil, liman ve uzay yayınları listelenir. Özel, izinsiz veya kapalı devre kameralar yer almaz.",
    categories: publicCameras.CATEGORIES,
    cameras: publicCameras.listPublicCameras(),
  });
});

function resolveUrl(base, maybeRelative) {
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return null;
  }
}

function allowedHlsTarget(target) {
  try {
    const parsed = new URL(target);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (publicCameras.catalogHlsUrls().has(target)) return true;
    return publicCameras.catalogHlsHosts().has(host);
  } catch {
    return false;
  }
}

function rewritePlaylist(body, playlistUrl) {
  return String(body)
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri) => {
          const absolute = resolveUrl(playlistUrl, uri);
          if (!absolute || !allowedHlsTarget(absolute)) return `URI="${uri}"`;
          return `URI="/api/public-hls?u=${encodeURIComponent(absolute)}"`;
        });
      }
      const absolute = resolveUrl(playlistUrl, trimmed);
      if (!absolute || !allowedHlsTarget(absolute)) return line;
      return `/api/public-hls?u=${encodeURIComponent(absolute)}`;
    })
    .join("\n");
}

app.get("/api/public-hls", async (req, res) => {
  const target = String(req.query.u || "").trim();
  if (!allowedHlsTarget(target)) {
    return res.status(400).json({ error: "Bu HLS adresi katalogda yok." });
  }
  try {
    const upstream = await fetch(target, {
      redirect: "follow",
      headers: { "User-Agent": "KameraMerkeziPublicHls/1.0", Accept: "*/*" },
      signal: AbortSignal.timeout(12000),
    });
    if (!upstream.ok) {
      return res.status(502).json({ error: "Uzak yayın şu anda çevrimdışı." });
    }
    const contentType = String(upstream.headers.get("content-type") || "");
    const buffer = Buffer.from(await upstream.arrayBuffer());
    const looksLikePlaylist =
      /mpegurl|m3u8/i.test(contentType) || target.includes(".m3u8") || buffer.slice(0, 7).toString() === "#EXTM3U";
    res.setHeader("Cache-Control", "no-store");
    if (looksLikePlaylist) {
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      return res.send(rewritePlaylist(buffer.toString("utf8"), target));
    }
    res.setHeader("Content-Type", contentType || "application/octet-stream");
    return res.send(buffer);
  } catch {
    return res.status(502).json({ error: "Uzak yayın şu anda çevrimdışı." });
  }
});

app.get("/api/health", async (_req, res) => {
  try {
    await db.init();
    const info = db.storageInfo();
    res.json({
      ok: true,
      name: "KameraMerkezi",
      storage: info.storage,
      persistent: info.persistent,
    });
  } catch (error) {
    sendError(res, error, "Sağlık denetimi başarısız.");
  }
});

app.post("/api/auth/register", rateLimit(20, 60_000), async (req, res) => {
  try {
    const username = normalizeUsername(req.body?.username);
    const password = String(req.body?.password || "");
    if (!validUsername(username)) {
      return res.status(400).json({
        error: "Kullanıcı adı 3-32 karakter olmalı; harf, rakam ve alt çizgi kullanılabilir.",
      });
    }
    if (!validPassword(password)) {
      return res.status(400).json({ error: "Şifre en az 6 karakter olmalıdır." });
    }
    const user = await db.createUser({
      id: crypto.randomUUID(),
      username,
      passwordHash: auth.hashPassword(password),
    });
    auth.setSessionCookie(req, res, user.id);
    res.status(201).json({ user });
  } catch (error) {
    sendError(res, error, "Kayıt tamamlanamadı.");
  }
});

app.post("/api/auth/login", rateLimit(30, 60_000), async (req, res) => {
  try {
    const username = normalizeUsername(req.body?.username);
    const password = String(req.body?.password || "");
    const row = await db.findUserByUsername(username);
    if (!row || !auth.verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: "Kullanıcı adı veya şifre hatalı." });
    }
    const user = { id: row.id, username: row.username, createdAt: row.created_at };
    auth.setSessionCookie(req, res, user.id);
    res.json({ user });
  } catch (error) {
    sendError(res, error, "Giriş yapılamadı.");
  }
});

app.get("/api/auth/me", async (req, res) => {
  try {
    const userId = auth.sessionUserId(req);
    if (!userId) return res.status(401).json({ error: "Oturum gerekli." });
    const user = await db.findUserById(userId);
    if (!user) return res.status(401).json({ error: "Oturum gerekli." });
    res.json({ user });
  } catch (error) {
    sendError(res, error, "Oturum okunamadı.");
  }
});

app.post("/api/auth/logout", (req, res) => {
  auth.clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get("/api/cameras", requireUser, async (req, res) => {
  try {
    const cameras = await db.listCameras(req.user.id);
    res.json({ cameras });
  } catch (error) {
    sendError(res, error, "Kameralar alınamadı.");
  }
});

app.post("/api/cameras", requireUser, async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const type = String(req.body?.type || "").trim();
    if (!name || name.length > 60) {
      return res.status(400).json({ error: "Kamera adı 1-60 karakter olmalıdır." });
    }
    if (!CAMERA_TYPES.has(type)) {
      return res.status(400).json({ error: "Geçersiz kamera türü." });
    }
    if ((await db.countCameras(req.user.id)) >= MAX_CAMERAS) {
      return res.status(400).json({ error: "En fazla 24 kamera ekleyebilirsiniz." });
    }
    let sourceUrl = null;
    if (needsSourceUrl(type)) {
      sourceUrl = normalizeSourceUrl(type, req.body?.sourceUrl);
      if (!sourceUrl) {
        return res.status(400).json({
          error:
            type === "youtube"
              ? "Geçerli bir YouTube canlı yayın adresi veya video kimliği girin."
              : "Geçerli bir http(s) yayın adresi girin.",
        });
      }
    }
    const camera = await db.createCamera({
      id: crypto.randomUUID(),
      userId: req.user.id,
      name,
      type,
      sourceUrl,
      streamToken: type === "webrtc" ? newToken() : null,
      motionEnabled: Boolean(req.body?.motionEnabled),
      motionSensitivity: clampInt(req.body?.motionSensitivity, 5, 90, 35),
      refreshInterval: clampInt(req.body?.refreshInterval, 1, 10, 3),
    });
    res.status(201).json({ camera });
  } catch (error) {
    sendError(res, error, "Kamera eklenemedi.");
  }
});

app.patch("/api/cameras/:id", requireUser, async (req, res) => {
  try {
    const current = await db.getCameraForUser(req.user.id, req.params.id);
    if (!current) return res.status(404).json({ error: "Kamera bulunamadı." });
    const patch = {};
    if (req.body?.name != null) {
      const name = String(req.body.name).trim();
      if (!name || name.length > 60) {
        return res.status(400).json({ error: "Kamera adı 1-60 karakter olmalıdır." });
      }
      patch.name = name;
    }
    if (req.body?.sourceUrl != null && needsSourceUrl(current.type)) {
      const sourceUrl = normalizeSourceUrl(current.type, req.body.sourceUrl);
      if (!sourceUrl) {
        return res.status(400).json({
          error:
            current.type === "youtube"
              ? "Geçerli bir YouTube canlı yayın adresi veya video kimliği girin."
              : "Geçerli bir http(s) yayın adresi girin.",
        });
      }
      patch.sourceUrl = sourceUrl;
    }
    if (req.body?.motionEnabled != null) patch.motionEnabled = Boolean(req.body.motionEnabled);
    if (req.body?.motionSensitivity != null) {
      patch.motionSensitivity = clampInt(req.body.motionSensitivity, 5, 90, current.motionSensitivity);
    }
    if (req.body?.refreshInterval != null) {
      patch.refreshInterval = clampInt(req.body.refreshInterval, 1, 10, current.refreshInterval);
    }
    const camera = await db.updateCamera(req.user.id, current.id, patch);
    res.json({ camera });
  } catch (error) {
    sendError(res, error, "Kamera güncellenemedi.");
  }
});

app.delete("/api/cameras/:id", requireUser, async (req, res) => {
  try {
    const current = await db.getCameraForUser(req.user.id, req.params.id);
    if (!current) return res.status(404).json({ error: "Kamera bulunamadı." });
    const room = rooms.get(current.id);
    if (room?.publisher) {
      sendJson(room.publisher, { type: "stopped", reason: "Kamera silindi." });
      room.publisher.close();
    }
    await db.deleteCamera(req.user.id, current.id);
    rooms.delete(current.id);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Kamera silinemedi.");
  }
});

app.post("/api/cameras/:id/rotate-token", requireUser, async (req, res) => {
  try {
    const current = await db.getCameraForUser(req.user.id, req.params.id);
    if (!current) return res.status(404).json({ error: "Kamera bulunamadı." });
    if (current.type !== "webrtc") {
      return res.status(400).json({ error: "Yalnızca WebRTC kameraların yayın jetonu yenilenebilir." });
    }
    const camera = await db.updateCamera(req.user.id, current.id, { streamToken: newToken() });
    const room = rooms.get(current.id);
    if (room?.publisher) {
      sendJson(room.publisher, { type: "stopped", reason: "Yayın jetonu yenilendi." });
      room.publisher.close();
      dropPublisher(current.id, room.publisher);
    }
    res.json({ camera });
  } catch (error) {
    sendError(res, error, "Jeton yenilenemedi.");
  }
});

app.get("/api/events", requireUser, async (req, res) => {
  try {
    const events = await db.listEvents(req.user.id, req.query.limit);
    res.json({ events });
  } catch (error) {
    sendError(res, error, "Olaylar alınamadı.");
  }
});

app.post("/api/events", requireUser, async (req, res) => {
  try {
    const cameraId = String(req.body?.cameraId || "");
    const type = String(req.body?.type || "");
    const camera = await db.getCameraForUser(req.user.id, cameraId);
    if (!camera) return res.status(404).json({ error: "Kamera bulunamadı." });
    if (type !== "snapshot" && type !== "motion") {
      return res.status(400).json({ error: "Geçersiz olay türü." });
    }
    const thumbnail = req.body?.thumbnail || null;
    if (!validThumbnail(thumbnail)) {
      return res.status(400).json({ error: "Küçük resim JPEG/PNG olmalı ve 150 KB sınırını aşmamalıdır." });
    }
    const title =
      type === "motion"
        ? "Hareket Algılandı"
        : String(req.body?.title || "Anlık Fotoğraf").slice(0, 80);
    const event = await db.createEvent({
      id: crypto.randomUUID(),
      userId: req.user.id,
      cameraId: camera.id,
      type,
      title,
      thumbnail,
    });
    res.status(201).json({ event });
  } catch (error) {
    sendError(res, error, "Olay kaydedilemedi.");
  }
});

app.get("/api/yayin/:token", async (req, res) => {
  try {
    const row = await db.getCameraByToken(req.params.token);
    if (!row || row.type !== "webrtc") {
      return res.status(404).json({ error: "Yayın bağlantısı geçersiz veya yenilenmiş." });
    }
    res.json({
      camera: {
        name: row.name,
        type: "webrtc",
      },
    });
  } catch (error) {
    sendError(res, error, "Yayın bilgisi alınamadı.");
  }
});

app.get("/vendor/hls.min.js", (_req, res) => {
  res.sendFile(path.join(HLS_DIST, "hls.min.js"));
});

app.get("/yayin/:token", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "yayin.html"));
});

app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));

app.get("/{*path}", (req, res, next) => {
  if (req.path.startsWith("/api/") || req.path.startsWith("/ws")) return next();
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

function attachSignaling(server) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws, req) => {
    ws.meta = { role: null, cameraId: null, viewerId: null };

    ws.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        sendJson(ws, { type: "error", error: "Geçersiz sinyal." });
        return;
      }
      try {
        if (message.type === "join") {
          await handleJoin(ws, req, message);
          return;
        }
        if (!ws.meta.cameraId) {
          sendJson(ws, { type: "error", error: "Önce odaya katılın." });
          return;
        }
        relaySignal(ws, message);
      } catch (error) {
        console.error(error);
        sendJson(ws, { type: "error", error: "Sinyal işlenemedi." });
      }
    });

    ws.on("close", () => {
      if (ws.meta.role === "publisher" && ws.meta.cameraId) {
        dropPublisher(ws.meta.cameraId, ws);
      }
      if (ws.meta.role === "viewer" && ws.meta.cameraId && ws.meta.viewerId) {
        dropViewer(ws.meta.cameraId, ws.meta.viewerId, ws);
      }
    });
  });

  return wss;
}

async function handleJoin(ws, req, message) {
  const role = message.role === "publisher" ? "publisher" : message.role === "viewer" ? "viewer" : null;
  if (!role) {
    sendJson(ws, { type: "error", error: "Geçersiz rol." });
    return;
  }

  if (role === "publisher") {
    const token = String(message.token || "");
    const row = await db.getCameraByToken(token);
    if (!row || row.type !== "webrtc") {
      sendJson(ws, { type: "error", error: "Yayın jetonu geçersiz." });
      ws.close();
      return;
    }
    const room = roomFor(row.id);
    if (room.publisher && room.publisher !== ws) {
      sendJson(room.publisher, { type: "stopped", reason: "Yeni bir yayıncı bağlandı." });
      room.publisher.close();
    }
    room.publisher = ws;
    ws.meta = { role, cameraId: row.id, viewerId: null };
    sendJson(ws, { type: "joined", role, cameraId: row.id, name: row.name });
    for (const viewerId of room.viewers.keys()) {
      sendJson(ws, { type: "viewer-joined", viewerId });
    }
    return;
  }

  const userId = auth.sessionUserId({ headers: { cookie: req.headers.cookie } });
  if (!userId) {
    sendJson(ws, { type: "error", error: "Oturum gerekli." });
    ws.close();
    return;
  }
  const camera = await db.getCameraForUser(userId, String(message.cameraId || ""));
  if (!camera || camera.type !== "webrtc") {
    sendJson(ws, { type: "error", error: "Kamera bulunamadı." });
    ws.close();
    return;
  }
  const room = roomFor(camera.id);
  const viewerId = crypto.randomUUID();
  room.viewers.set(viewerId, ws);
  ws.meta = { role, cameraId: camera.id, viewerId };
  sendJson(ws, {
    type: "joined",
    role,
    cameraId: camera.id,
    viewerId,
    publisherOnline: Boolean(room.publisher),
  });
  if (room.publisher) {
    sendJson(room.publisher, { type: "viewer-joined", viewerId });
  } else {
    sendJson(ws, { type: "waiting" });
  }
}

function relaySignal(ws, message) {
  const room = rooms.get(ws.meta.cameraId);
  if (!room) return;
  if (ws.meta.role === "publisher") {
    const viewer = room.viewers.get(String(message.viewerId || ""));
    if (!viewer) return;
    if (message.type === "offer" || message.type === "ice") {
      sendJson(viewer, {
        type: message.type,
        sdp: message.sdp,
        candidate: message.candidate,
      });
    }
    return;
  }
  if (ws.meta.role === "viewer" && room.publisher) {
    if (message.type === "answer" || message.type === "ice") {
      sendJson(room.publisher, {
        type: message.type,
        viewerId: ws.meta.viewerId,
        sdp: message.sdp,
        candidate: message.candidate,
      });
    }
  }
}

async function start() {
  await db.init();
  const secret = await db.ensureSessionSecret();
  auth.setSessionSecret(secret);
  const port = Number(process.env.PORT) || 3000;
  const host = "0.0.0.0";
  const server = http.createServer(app);
  attachSignaling(server);
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      console.log(`KameraMerkezi http://${host}:${actualPort}`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { app, start, publicCameras };
