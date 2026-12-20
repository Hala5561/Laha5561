"use strict";

const crypto = require("crypto");
const path = require("path");
const express = require("express");
const db = require("./db");
const auth = require("./auth");
const geo = require("./geo");
const { parseIngest, validCoord, toNumber } = require("./ingest");
const {
  parsePlate,
  parsePhone,
  compactPlate,
  looksLikePlate,
  devicePlateCompact,
} = require("./normalize");

const ROOT = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const SPEED_ALERT_COOLDOWN_MS = 5 * 60 * 1000;

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use(express.urlencoded({ extended: false, limit: "16kb" }));

const rateBuckets = new Map();
let sessionSecret = null;

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown")
    .split(",")[0]
    .trim();
}

function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const key = `${req.method}:${req.path}:${clientIp(req)}`;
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
  if (error.code === "USERNAME_TAKEN" || error.code === "PLATE_TAKEN" || error.code === "PHONE_TAKEN") {
    return res.status(409).json({ error: error.message });
  }
  console.error(error);
  return res.status(500).json({ error: fallback });
}

function publicDevice(device) {
  const status = geo.deviceStatus(device.last_seen);
  const lat = device.last_lat;
  const lng = device.last_lng;
  return {
    id: device.id,
    name: device.name,
    type: device.type,
    plate: device.plate_number || device.plate || null,
    plate_number: device.plate_number || device.plate || null,
    phone_number: device.phone_number || null,
    speed_limit: device.speed_limit,
    share_token: device.share_token,
    last_lat: lat,
    last_lng: lng,
    last_speed: device.last_speed,
    last_battery: device.last_battery,
    last_accuracy: device.last_accuracy,
    last_heading: device.last_heading,
    last_seen: device.last_seen,
    created_at: device.created_at,
    status,
    status_label: geo.statusLabel(status),
    maps_url:
      lat != null && lng != null ? `https://www.google.com/maps?q=${lat},${lng}` : null,
    share_path: `/paylas/${device.share_token}`,
    share_url: `/paylas/${device.share_token}`,
  };
}

function publicShareDevice(device) {
  return {
    name: device.name,
    type: device.type,
    plate: device.plate_number || device.plate || null,
    plate_number: device.plate_number || device.plate || null,
  };
}

async function ensureSessionSecret() {
  const fromEnv = String(process.env.SESSION_SECRET || "").trim();
  if (fromEnv) {
    sessionSecret = fromEnv;
    return sessionSecret;
  }
  const stored = await db.getMeta("session_secret");
  if (stored) {
    sessionSecret = stored;
    return sessionSecret;
  }
  sessionSecret = crypto.randomBytes(48).toString("hex");
  await db.setMeta("session_secret", sessionSecret);
  return sessionSecret;
}

async function currentUser(req) {
  const cookies = auth.parseCookies(req.headers.cookie);
  const session = auth.readSession(cookies[auth.COOKIE_NAME], sessionSecret);
  if (!session) return null;
  return db.findUserById(session.userId);
}

async function requireUser(req, res, next) {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: "Oturum gerekli." });
    req.user = user;
    next();
  } catch (error) {
    sendError(res, error, "Oturum doğrulanamadı.");
  }
}

function parseDeviceInput(body, { partial = false } = {}) {
  const input = {};
  if (!partial || body.name != null) {
    const name = String(body.name || "").trim();
    if (name.length < 2 || name.length > 60) {
      return { error: "Cihaz adı 2-60 karakter olmalıdır." };
    }
    input.name = name;
  }
  if (!partial || body.type != null) {
    const type = String(body.type || "").trim();
    if (type !== "vehicle" && type !== "phone") {
      return { error: "Cihaz türü araç veya telefon olmalıdır." };
    }
    input.type = type;
  }
  if (body.plate_number !== undefined || body.plate !== undefined) {
    const parsedPlate = parsePlate(body.plate_number !== undefined ? body.plate_number : body.plate);
    if (parsedPlate.error) return { error: parsedPlate.error };
    input.plate_number = parsedPlate.formatted;
    input.plate = parsedPlate.formatted;
  }
  if (body.phone_number !== undefined) {
    const parsedPhone = parsePhone(body.phone_number);
    if (parsedPhone.error) return { error: parsedPhone.error };
    input.phone_number = parsedPhone.formatted;
  }
  if (body.speed_limit !== undefined) {
    if (body.speed_limit === null || body.speed_limit === "") {
      input.speed_limit = null;
    } else {
      const limit = Number(body.speed_limit);
      if (!Number.isFinite(limit) || limit < 5 || limit > 240) {
        return { error: "Hız limiti 5-240 km/s arasında olmalıdır." };
      }
      input.speed_limit = limit;
    }
  }
  return { input };
}

function parseGeofenceInput(body, { partial = false } = {}) {
  const input = {};
  if (!partial || body.name != null) {
    const name = String(body.name || "").trim();
    if (name.length < 2 || name.length > 60) {
      return { error: "Bölge adı 2-60 karakter olmalıdır." };
    }
    input.name = name;
  }
  if (!partial || body.lat != null) {
    const lat = toNumber(body.lat);
    if (lat == null || lat < -90 || lat > 90) return { error: "Geçerli bir enlem girin." };
    input.lat = lat;
  }
  if (!partial || body.lng != null) {
    const lng = toNumber(body.lng ?? body.lon);
    if (lng == null || lng < -180 || lng > 180) return { error: "Geçerli bir boylam girin." };
    input.lng = lng;
  }
  if (!partial || body.radius_m != null) {
    const radius = toNumber(body.radius_m ?? body.radius);
    if (radius == null || radius < 30 || radius > 50000) {
      return { error: "Yarıçap 30-50000 metre arasında olmalıdır." };
    }
    input.radius_m = radius;
  }
  if (body.device_id !== undefined) {
    input.device_id = body.device_id ? String(body.device_id) : null;
  }
  return { input };
}

async function evaluateAlerts(device, previous, point) {
  const fences = (await db.listGeofences(device.user_id)).filter(
    (fence) => !fence.device_id || fence.device_id === device.id
  );
  for (const fence of fences) {
    const nowInside = geo.isInsideGeofence(point.lat, point.lng, fence);
    const wasInside = previous ? geo.isInsideGeofence(previous.lat, previous.lng, fence) : false;
    if (!wasInside && nowInside) {
      await db.createAlert({
        user_id: device.user_id,
        device_id: device.id,
        geofence_id: fence.id,
        type: "geofence_enter",
        message: `${device.name}, "${fence.name}" güvenli bölgesine girdi.`,
        lat: point.lat,
        lng: point.lng,
        speed: point.speed,
      });
    } else if (wasInside && !nowInside) {
      await db.createAlert({
        user_id: device.user_id,
        device_id: device.id,
        geofence_id: fence.id,
        type: "geofence_exit",
        message: `${device.name}, "${fence.name}" güvenli bölgesinden çıktı.`,
        lat: point.lat,
        lng: point.lng,
        speed: point.speed,
      });
    }
  }

  const limit = Number(device.speed_limit);
  const speed = Number(point.speed);
  if (Number.isFinite(limit) && Number.isFinite(speed) && speed > limit) {
    const recent = await db.recentSpeedAlert(device.id, SPEED_ALERT_COOLDOWN_MS);
    if (!recent) {
      await db.createAlert({
        user_id: device.user_id,
        device_id: device.id,
        type: "speed",
        message: `${device.name} hız limiti aşıldı: ${Math.round(speed)} km/s (limit ${Math.round(limit)} km/s).`,
        lat: point.lat,
        lng: point.lng,
        speed,
      });
    }
  }
}

async function recordPoints(device, points) {
  const saved = [];
  for (const point of points) {
    if (!validCoord(point.lat, point.lng)) continue;
    const previous = await db.lastLocation(device.id);
    const location = await db.addLocation(device, point);
    const fresh = (await db.findDeviceByToken(device.share_token)) || device;
    await evaluateAlerts(fresh, previous, location);
    saved.push(location);
  }
  return saved;
}

app.get("/api/health", async (_req, res) => {
  try {
    await db.init();
    const info = db.storageInfo();
    res.json({
      ok: true,
      name: "KonumTakip",
      storage: info.storage,
      persistent: info.persistent,
    });
  } catch (error) {
    sendError(res, error, "Sağlık denetimi başarısız.");
  }
});

app.post("/api/auth/register", rateLimit(12, 60_000), async (req, res) => {
  try {
    const username = auth.normalizeUsername(req.body?.username);
    const password = String(req.body?.password || "");
    const invalid = auth.validateCredentials(username, password);
    if (invalid) return res.status(400).json({ error: invalid });
    const user = await db.createUser({
      username,
      password_hash: auth.hashPassword(password),
    });
    const token = auth.signSession(user.id, sessionSecret);
    res.setHeader("Set-Cookie", auth.cookieHeader(token));
    res.status(201).json({ user: auth.publicUser(user) });
  } catch (error) {
    sendError(res, error, "Kayıt tamamlanamadı.");
  }
});

app.post("/api/auth/login", rateLimit(20, 60_000), async (req, res) => {
  try {
    const username = auth.normalizeUsername(req.body?.username);
    const password = String(req.body?.password || "");
    const user = await db.findUserByUsername(username);
    if (!user) {
      auth.dummyVerify(password);
      return res.status(401).json({ error: "Kullanıcı adı veya şifre hatalı." });
    }
    if (!auth.verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: "Kullanıcı adı veya şifre hatalı." });
    }
    const token = auth.signSession(user.id, sessionSecret);
    res.setHeader("Set-Cookie", auth.cookieHeader(token));
    res.json({ user: auth.publicUser(user) });
  } catch (error) {
    sendError(res, error, "Giriş yapılamadı.");
  }
});

app.get("/api/auth/me", async (req, res) => {
  try {
    const user = await currentUser(req);
    res.json({ user: user ? auth.publicUser(user) : null });
  } catch (error) {
    sendError(res, error, "Oturum okunamadı.");
  }
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", auth.cookieHeader("", { clear: true }));
  res.json({ ok: true });
});

app.get("/api/devices", requireUser, async (req, res) => {
  try {
    const devices = await db.listDevices(req.user.id);
    res.json({ devices: devices.map(publicDevice) });
  } catch (error) {
    sendError(res, error, "Cihazlar alınamadı.");
  }
});

app.get("/api/devices/lookup", requireUser, async (req, res) => {
  try {
    const query = String(req.query.q || "").trim();
    if (!query) {
      return res.status(400).json({ error: "Arama için plaka, telefon numarası veya cihaz adı girin." });
    }
    const devices = await db.lookupDevices(req.user.id, query);
    res.json({
      query,
      found: devices.length > 0,
      devices: devices.map(publicDevice),
    });
  } catch (error) {
    sendError(res, error, "Cihaz araması yapılamadı.");
  }
});

app.post("/api/devices", requireUser, async (req, res) => {
  try {
    const parsed = parseDeviceInput(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const device = await db.createDevice(req.user.id, parsed.input);
    res.status(201).json({ device: publicDevice(device) });
  } catch (error) {
    sendError(res, error, "Cihaz eklenemedi.");
  }
});

app.get("/api/devices/:id", requireUser, async (req, res) => {
  try {
    const device = await db.getDevice(req.user.id, req.params.id);
    if (!device) return res.status(404).json({ error: "Cihaz bulunamadı." });
    res.json({ device: publicDevice(device) });
  } catch (error) {
    sendError(res, error, "Cihaz alınamadı.");
  }
});

async function updateDeviceHandler(req, res) {
  try {
    const parsed = parseDeviceInput(req.body || {}, { partial: true });
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const device = await db.updateDevice(req.user.id, req.params.id, parsed.input);
    if (!device) return res.status(404).json({ error: "Cihaz bulunamadı." });
    res.json({ device: publicDevice(device) });
  } catch (error) {
    sendError(res, error, "Cihaz güncellenemedi.");
  }
}

app.patch("/api/devices/:id", requireUser, updateDeviceHandler);
app.put("/api/devices/:id", requireUser, updateDeviceHandler);

app.delete("/api/devices/:id", requireUser, async (req, res) => {
  try {
    const ok = await db.deleteDevice(req.user.id, req.params.id);
    if (!ok) return res.status(404).json({ error: "Cihaz bulunamadı." });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Cihaz silinemedi.");
  }
});

app.post("/api/devices/:id/rotate-token", requireUser, async (req, res) => {
  try {
    const device = await db.rotateShareToken(req.user.id, req.params.id);
    if (!device) return res.status(404).json({ error: "Cihaz bulunamadı." });
    res.json({ device: publicDevice(device) });
  } catch (error) {
    sendError(res, error, "Paylaşım anahtarı yenilenemedi.");
  }
});

app.get("/api/devices/:id/history", requireUser, async (req, res) => {
  try {
    const device = await db.getDevice(req.user.id, req.params.id);
    if (!device) return res.status(404).json({ error: "Cihaz bulunamadı." });
    let hours = Number(req.query.hours);
    if (!Number.isFinite(hours) || hours <= 0) hours = 24;
    hours = Math.min(168, Math.max(1, hours));
    const points = await db.listHistory(device.id, hours);
    const stats = geo.routeStats(points);
    res.json({
      device: publicDevice(device),
      hours,
      points: points.map((point) => ({
        lat: Number(point.lat),
        lng: Number(point.lng),
        speed: point.speed == null ? null : Number(point.speed),
        battery: point.battery == null ? null : Number(point.battery),
        accuracy: point.accuracy == null ? null : Number(point.accuracy),
        heading: point.heading == null ? null : Number(point.heading),
        recorded_at: point.recorded_at,
        source: point.source,
      })),
      total_km: stats.total_km,
      max_speed: stats.max_speed,
    });
  } catch (error) {
    sendError(res, error, "Rota geçmişi alınamadı.");
  }
});

app.post("/api/devices/:id/test-location", requireUser, async (req, res) => {
  try {
    const device = await db.getDevice(req.user.id, req.params.id);
    if (!device) return res.status(404).json({ error: "Cihaz bulunamadı." });
    const previous = await db.lastLocation(device.id);
    const baseLat = previous ? Number(previous.lat) : 41.0082;
    const baseLng = previous ? Number(previous.lng) : 28.9784;
    const point = {
      lat: Math.round((baseLat + 0.0012) * 1e6) / 1e6,
      lng: Math.round((baseLng + 0.0014) * 1e6) / 1e6,
      speed: device.type === "vehicle" ? 46 : 4,
      battery: 87,
      accuracy: 12,
      heading: 35,
      altitude: 40,
      recorded_at: new Date().toISOString(),
      source: "test",
    };
    const saved = await recordPoints(device, [point]);
    const fresh = await db.getDevice(req.user.id, device.id);
    res.json({ ok: true, location: saved[0], device: publicDevice(fresh) });
  } catch (error) {
    sendError(res, error, "Test konumu gönderilemedi.");
  }
});

app.get("/api/geofences", requireUser, async (req, res) => {
  try {
    res.json({ geofences: await db.listGeofences(req.user.id) });
  } catch (error) {
    sendError(res, error, "Güvenli bölgeler alınamadı.");
  }
});

app.post("/api/geofences", requireUser, async (req, res) => {
  try {
    const parsed = parseGeofenceInput(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    if (parsed.input.device_id) {
      const device = await db.getDevice(req.user.id, parsed.input.device_id);
      if (!device) return res.status(400).json({ error: "Seçilen cihaz bulunamadı." });
    }
    const fence = await db.createGeofence(req.user.id, parsed.input);
    res.status(201).json({ geofence: fence });
  } catch (error) {
    sendError(res, error, "Güvenli bölge eklenemedi.");
  }
});

app.patch("/api/geofences/:id", requireUser, async (req, res) => {
  try {
    const parsed = parseGeofenceInput(req.body || {}, { partial: true });
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    if (parsed.input.device_id) {
      const device = await db.getDevice(req.user.id, parsed.input.device_id);
      if (!device) return res.status(400).json({ error: "Seçilen cihaz bulunamadı." });
    }
    const fence = await db.updateGeofence(req.user.id, req.params.id, parsed.input);
    if (!fence) return res.status(404).json({ error: "Güvenli bölge bulunamadı." });
    res.json({ geofence: fence });
  } catch (error) {
    sendError(res, error, "Güvenli bölge güncellenemedi.");
  }
});

app.delete("/api/geofences/:id", requireUser, async (req, res) => {
  try {
    const ok = await db.deleteGeofence(req.user.id, req.params.id);
    if (!ok) return res.status(404).json({ error: "Güvenli bölge bulunamadı." });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Güvenli bölge silinemedi.");
  }
});

app.get("/api/alerts", requireUser, async (req, res) => {
  try {
    const alerts = await db.listAlerts(req.user.id);
    const unread = await db.unreadAlertCount(req.user.id);
    res.json({ alerts, unread });
  } catch (error) {
    sendError(res, error, "Uyarılar alınamadı.");
  }
});

app.post("/api/alerts/read-all", requireUser, async (req, res) => {
  try {
    await db.markAllAlertsRead(req.user.id);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Uyarılar güncellenemedi.");
  }
});

app.post("/api/alerts/:id/read", requireUser, async (req, res) => {
  try {
    const alert = await db.markAlertRead(req.user.id, req.params.id);
    if (!alert) return res.status(404).json({ error: "Uyarı bulunamadı." });
    res.json({ alert });
  } catch (error) {
    sendError(res, error, "Uyarı güncellenemedi.");
  }
});

app.get("/api/share/:token", async (req, res) => {
  try {
    const device = await db.findDeviceByToken(req.params.token);
    if (!device) return res.status(404).json({ error: "Paylaşım bağlantısı geçersiz." });
    res.json({ device: publicShareDevice(device) });
  } catch (error) {
    sendError(res, error, "Paylaşım bilgisi alınamadı.");
  }
});

function ingestToken(req) {
  return String(
    req.params.token ||
      req.query.token ||
      req.body?.token ||
      req.headers["x-share-token"] ||
      ""
  ).trim();
}

function ingestPlateHint(req) {
  return String(
    req.query.plate ||
      req.query.plate_number ||
      req.body?.plate ||
      req.body?.plate_number ||
      req.query.id ||
      ""
  ).trim();
}

async function resolveIngestDevice(req) {
  const token = ingestToken(req);
  if (!token) return { error: "Paylaşım anahtarı gerekli.", status: 401 };
  const device = await db.findDeviceByToken(token);
  if (!device) return { error: "Paylaşım anahtarı geçersiz.", status: 404 };
  const plateHint = ingestPlateHint(req);
  if (plateHint && looksLikePlate(plateHint)) {
    const expected = devicePlateCompact(device);
    if (!expected || compactPlate(plateHint) !== expected) {
      return { error: "Plaka bu paylaşım anahtarıyla eşleşmiyor.", status: 403 };
    }
  }
  return { device };
}

async function handleIngest(req, res) {
  try {
    const resolved = await resolveIngestDevice(req);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });
    const device = resolved.device;
    const parsed = parseIngest(req);
    if (parsed.ignored) {
      return parsed.owntracks ? res.json([]) : res.json({ ok: true, ignored: true });
    }
    if (!parsed.points.length) {
      return res.status(400).json({ error: "Geçerli konum verisi bulunamadı." });
    }
    const saved = await recordPoints(device, parsed.points);
    if (parsed.owntracks) return res.json([]);
    res.json({ ok: true, accepted: saved.length });
  } catch (error) {
    sendError(res, error, "Konum kaydedilemedi.");
  }
}

app.get("/api/ingest", rateLimit(120, 60_000), handleIngest);
app.post("/api/ingest", rateLimit(120, 60_000), handleIngest);
app.get("/api/ingest/:token", rateLimit(120, 60_000), handleIngest);
app.post("/api/ingest/:token", rateLimit(120, 60_000), handleIngest);

app.get("/paylas/:token", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "paylas.html"));
});

app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

async function start() {
  await db.init();
  await ensureSessionSecret();
  const port = Number(process.env.PORT) || 3000;
  const host = "0.0.0.0";
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      console.log(`KonumTakip http://${host}:${actualPort}`);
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

module.exports = { app, start };
