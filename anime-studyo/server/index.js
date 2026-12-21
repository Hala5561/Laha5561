"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const db = require("./db");
const { zipFiles } = require("./zip");
const convert = require("./convert");
const studio = require("./studio");

const ROOT = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const DESKTOP_DIR = path.join(ROOT, "desktop-converter");
const DESKTOP_FILES = [
  "anime_cevirici.py",
  "requirements.txt",
  "animestudyo_baslat.bat",
  "animestudyo_baslat.sh",
  "BENI_OKU.txt",
];

const STYLES = new Set([
  "3d-sinema",
  "cizgi-sinema",
  "ghibli",
  "shinkai",
  "modern",
  "suluboya",
  "cyberpunk",
  "klasik",
  "manga",
  "shonen",
  "3D Sinema HD",
  "Çizgi Sinema HD",
  "Studio Ghibli",
  "Makoto Shinkai",
  "Modern Anime",
  "Suluboya Masal",
  "Cyberpunk Neon",
  "Klasik Anime",
  "Ghibli Pastel",
  "Manga Siyah-Beyaz",
  "Shonen Canlı",
]);

const THUMBNAIL_MAX_BYTES = 150 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

fs.mkdirSync(convert.JOB_ROOT, { recursive: true });
const upload = multer({
  dest: convert.JOB_ROOT,
  limits: { fileSize: convert.MAX_UPLOAD_BYTES, files: 1 },
});
const studioUpload = multer({
  dest: convert.JOB_ROOT,
  limits: { fileSize: convert.MAX_UPLOAD_BYTES, files: 5 },
});

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: false, limit: "32kb" }));

const rateBuckets = new Map();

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
  if (error && error.status) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error(error);
  return res.status(500).json({ error: fallback });
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeSettings(input) {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return {
    lineStrength: clampNumber(src.lineStrength, 0, 2, 0.16),
    saturation: clampNumber(src.saturation, 0, 2.5, 1.28),
    smoothing: clampNumber(src.smoothing, 0, 1, 0.18),
    celLevels: Math.round(clampNumber(src.celLevels, 2, 12, 12)),
    brightness: clampNumber(src.brightness, 0.4, 1.8, 1.04),
    contrast: clampNumber(src.contrast, 0.4, 2, 1.1),
    sharpness: clampNumber(src.sharpness, 0, 1.5, 0.82),
    depth3d: clampNumber(src.depth3d, 0, 1.5, 0.86),
  };
}

function sanitizeStyle(value) {
  const style = String(value || "").trim();
  if (!STYLES.has(style)) {
    throw httpError(400, "Geçerli bir anime stili seçin.");
  }
  return style;
}

function sanitizeName(value, label) {
  const name = String(value || "").trim();
  if (!name || name.length > 80) {
    throw httpError(400, `${label} 1–80 karakter olmalıdır.`);
  }
  return name;
}

function decodedThumbnailBytes(dataUrl) {
  const match = String(dataUrl).match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw httpError(400, "Küçük resim JPEG, PNG veya WebP data URL olmalıdır.");
  }
  const b64 = match[2].replace(/\s+/g, "");
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

function sanitizeThumbnail(value) {
  if (value == null || value === "") return null;
  const dataUrl = String(value);
  if (dataUrl.length > 220_000) {
    throw httpError(400, "Küçük resim 150 KB sınırını aşıyor.");
  }
  const bytes = decodedThumbnailBytes(dataUrl);
  if (bytes > THUMBNAIL_MAX_BYTES) {
    throw httpError(400, "Küçük resim 150 KB sınırını aşıyor.");
  }
  return dataUrl;
}

app.get("/api/health", async (_req, res) => {
  try {
    await db.init();
    const info = db.storageInfo();
    const ffmpeg = convert.ffmpegInfo();
    res.json({
      ok: true,
      name: "AnimeStüdyo",
      storage: info.storage,
      persistent: info.persistent,
      converter: ffmpeg.available ? "ffmpeg" : "browser",
      studio: {
        subtitles: Boolean(ffmpeg.filters && ffmpeg.filters.subtitles),
        drawtext: Boolean(ffmpeg.filters && ffmpeg.filters.drawtext),
        font: Boolean(ffmpeg.font),
      },
    });
  } catch (error) {
    sendError(res, error, "Sağlık denetimi başarısız.");
  }
});

app.get("/api/presets", async (_req, res) => {
  try {
    const items = await db.listPresets();
    res.json({ items });
  } catch (error) {
    sendError(res, error, "Ön ayarlar okunamadı.");
  }
});

app.post("/api/presets", rateLimit(40, 60_000), async (req, res) => {
  try {
    const body = req.body || {};
    const saved = await db.insertPreset({
      id: crypto.randomUUID(),
      name: sanitizeName(body.name, "Ön ayar adı"),
      style: sanitizeStyle(body.style),
      settings: sanitizeSettings(body.settings),
      createdAt: new Date().toISOString(),
    });
    res.status(201).json(saved);
  } catch (error) {
    sendError(res, error, "Ön ayar kaydedilemedi.");
  }
});

app.delete("/api/presets/:id", async (req, res) => {
  try {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      return res.status(400).json({ error: "Geçersiz kayıt kimliği." });
    }
    const deleted = await db.deletePreset(id);
    if (!deleted) return res.status(404).json({ error: "Ön ayar bulunamadı." });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Ön ayar silinemedi.");
  }
});

app.get("/api/conversions", async (_req, res) => {
  try {
    const items = await db.listConversions();
    res.json({ items });
  } catch (error) {
    sendError(res, error, "Dönüşüm geçmişi okunamadı.");
  }
});

app.post("/api/conversions", rateLimit(40, 60_000), async (req, res) => {
  try {
    const body = req.body || {};
    const filename = sanitizeName(body.filename, "Dosya adı");
    const duration = body.duration == null || body.duration === "" ? null : clampNumber(body.duration, 0, 86_400, null);
    const width = body.width == null || body.width === "" ? null : Math.round(clampNumber(body.width, 1, 7680, 0));
    const height = body.height == null || body.height === "" ? null : Math.round(clampNumber(body.height, 1, 4320, 0));
    if (body.width != null && body.width !== "" && (!width || width < 1)) {
      throw httpError(400, "Geçerli bir çözünürlük girin.");
    }
    const saved = await db.insertConversion({
      id: crypto.randomUUID(),
      filename,
      style: sanitizeStyle(body.style),
      duration,
      width: width || null,
      height: height || null,
      settings: sanitizeSettings(body.settings),
      thumbnail: sanitizeThumbnail(body.thumbnail),
      createdAt: new Date().toISOString(),
    });
    res.status(201).json(saved);
  } catch (error) {
    sendError(res, error, "Dönüşüm kaydı yazılamadı.");
  }
});

app.delete("/api/conversions/:id", async (req, res) => {
  try {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      return res.status(400).json({ error: "Geçersiz kayıt kimliği." });
    }
    const deleted = await db.deleteConversion(id);
    if (!deleted) return res.status(404).json({ error: "Dönüşüm kaydı bulunamadı." });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Dönüşüm kaydı silinemedi.");
  }
});

function parseSettingsField(value) {
  if (value == null || value === "") return {};
  if (typeof value === "object") return sanitizeSettings(value);
  try {
    return sanitizeSettings(JSON.parse(String(value)));
  } catch {
    return sanitizeSettings({});
  }
}

app.post("/api/convert-video", rateLimit(12, 60_000), (req, res) => {
  upload.single("video")(req, res, (uploadError) => {
    try {
      if (uploadError) {
        if (uploadError.code === "LIMIT_FILE_SIZE") {
          throw httpError(400, "Video 150 MB sınırını aşıyor.");
        }
        throw httpError(400, "Video yüklenemedi. MP4, WebM veya MOV deneyin.");
      }
      if (!req.file) {
        throw httpError(400, "Dönüştürülecek video dosyası gerekli.");
      }
      const style = req.body && req.body.style ? sanitizeStyle(req.body.style) : "3d-sinema";
      const job = convert.createJob({
        file: req.file,
        style,
        quality: req.body && req.body.quality,
        settings: parseSettingsField(req.body && (req.body.settings || req.body)),
      });
      job.onComplete = async (doneJob) => {
        if (doneJob.status !== "done") return;
        try {
          await db.insertConversion({
            id: crypto.randomUUID(),
            filename: String(doneJob.originalName || "video.mp4").slice(0, 80),
            style: doneJob.style,
            duration: doneJob.durationSec,
            width: doneJob.width,
            height: doneJob.height,
            settings: sanitizeSettings(doneJob.settings),
            thumbnail: doneJob.thumbnail,
            createdAt: new Date().toISOString(),
          });
        } catch (error) {
          console.error("Dönüşüm geçmişe yazılamadı.", error);
        }
      };
      convert.pumpQueue();
      res.status(202).json({ jobId: job.id });
    } catch (error) {
      if (req.file && req.file.path) {
        fs.promises.unlink(req.file.path).catch(() => {});
      }
      sendError(res, error, "Dönüştürme işi başlatılamadı.");
    }
  });
});

app.get("/api/convert-jobs/:id", (req, res) => {
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) {
    return res.status(400).json({ error: "Geçersiz iş kimliği." });
  }
  const job = convert.getJob(id);
  if (!job) return res.status(404).json({ error: "Dönüştürme işi bulunamadı." });
  res.json(convert.publicJob(job));
});

app.get("/api/convert-jobs/:id/download", (req, res) => {
  const id = String(req.params.id || "");
  if (!UUID_RE.test(id)) {
    return res.status(400).json({ error: "Geçersiz iş kimliği." });
  }
  const job = convert.getJob(id);
  if (!job) return res.status(404).json({ error: "Dönüştürme işi bulunamadı." });
  if (job.status !== "done") {
    return res.status(409).json({ error: "Video henüz hazır değil." });
  }
  convert.sendVideo(req, res, job, String(req.query.inline || "") === "1");
});

function collectUploadFiles(req) {
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) files.push(...req.files);
  else if (req.files && typeof req.files === "object") {
    Object.values(req.files).forEach((group) => {
      if (Array.isArray(group)) files.push(...group);
    });
  }
  return files;
}

function cleanupUploads(req) {
  collectUploadFiles(req).forEach((file) => {
    if (file && file.path) fs.promises.unlink(file.path).catch(() => {});
  });
}

function uploadErrorMessage(uploadError) {
  if (!uploadError) return null;
  if (uploadError.code === "LIMIT_FILE_SIZE") return "Dosya 150 MB sınırını aşıyor.";
  if (uploadError.code === "LIMIT_FILE_COUNT") return "Çok fazla dosya yüklendi.";
  return "Dosya yüklenemedi. MP4, WebM, MOV, MP3, WAV, M4A veya OGG deneyin.";
}

function startStudioJob(res, factory) {
  const job = factory();
  convert.pumpQueue();
  res.status(202).json({ jobId: job.id });
}

app.post("/api/studio/extract-audio", rateLimit(12, 60_000), (req, res) => {
  studioUpload.single("video")(req, res, (uploadError) => {
    try {
      const message = uploadErrorMessage(uploadError);
      if (message) throw httpError(400, message);
      if (!req.file) throw httpError(400, "Ses çıkarılacak video dosyası gerekli.");
      startStudioJob(res, () => studio.createExtractJob({ file: req.file, format: req.body && req.body.format }));
    } catch (error) {
      cleanupUploads(req);
      sendError(res, error, "Ses çıkarma işi başlatılamadı.");
    }
  });
});

app.post("/api/studio/replace-audio", rateLimit(12, 60_000), (req, res) => {
  studioUpload.fields([
    { name: "video", maxCount: 1 },
    { name: "source", maxCount: 1 },
  ])(req, res, (uploadError) => {
    try {
      const message = uploadErrorMessage(uploadError);
      if (message) throw httpError(400, message);
      const video = req.files && req.files.video && req.files.video[0];
      const source = req.files && req.files.source && req.files.source[0];
      startStudioJob(res, () =>
        studio.createReplaceJob({
          video,
          source,
          options: req.body || {},
        })
      );
    } catch (error) {
      cleanupUploads(req);
      sendError(res, error, "Ses değiştirme işi başlatılamadı.");
    }
  });
});

app.post("/api/studio/edit-video", rateLimit(12, 60_000), (req, res) => {
  studioUpload.single("video")(req, res, (uploadError) => {
    try {
      const message = uploadErrorMessage(uploadError);
      if (message) throw httpError(400, message);
      if (!req.file) throw httpError(400, "Düzenlenecek video dosyası gerekli.");
      let settings = {};
      if (req.body && req.body.settings) {
        try {
          settings = typeof req.body.settings === "object" ? req.body.settings : JSON.parse(String(req.body.settings));
        } catch {
          settings = {};
        }
      }
      startStudioJob(res, () =>
        studio.createEditJob({
          file: req.file,
          options: { ...(req.body || {}), settings: sanitizeSettings(settings) },
        })
      );
    } catch (error) {
      cleanupUploads(req);
      sendError(res, error, "Video düzenleme işi başlatılamadı.");
    }
  });
});

app.post("/api/studio/merge", rateLimit(12, 60_000), (req, res) => {
  studioUpload.array("videos", 5)(req, res, (uploadError) => {
    try {
      const message = uploadErrorMessage(uploadError);
      if (message) throw httpError(400, message);
      startStudioJob(res, () => studio.createMergeJob({ files: req.files || [], options: req.body || {} }));
    } catch (error) {
      cleanupUploads(req);
      sendError(res, error, "Video birleştirme işi başlatılamadı.");
    }
  });
});

app.get("/api/download-desktop-converter", (_req, res) => {
  try {
    const entries = DESKTOP_FILES.map((name) => {
      const filePath = path.join(DESKTOP_DIR, name);
      if (!filePath.startsWith(DESKTOP_DIR)) {
        throw new Error("invalid path");
      }
      return { name, data: fs.readFileSync(filePath) };
    });
    const zip = zipFiles(entries);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="animestudyo-masaustu.zip"');
    res.setHeader("Content-Length", String(zip.length));
    res.send(zip);
  } catch (error) {
    sendError(res, error, "Masaüstü dönüştürücü paketi oluşturulamadı.");
  }
});

app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));

app.get("/{*path}", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

async function start() {
  await db.init();
  convert.startCleanup();
  const port = Number(process.env.PORT) || 3000;
  const host = "0.0.0.0";
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      console.log(`AnimeStüdyo http://${host}:${actualPort}`);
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
