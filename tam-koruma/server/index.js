"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const db = require("./db");
const { scanFile } = require("./scan-file");
const { scanUrl } = require("./scan-url");
const { lookupPwnedPrefix } = require("./threat-intel");
const { zipFiles } = require("./zip");

const ROOT = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const DESKTOP_DIR = path.join(ROOT, "desktop-scanner");
const DESKTOP_FILES = [
  "tam_koruma_scanner.py",
  "tam_koruma_baslat.bat",
  "tam_koruma_baslat.sh",
  "BENI_OKU.txt",
];

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
app.use(express.urlencoded({ extended: false, limit: "16kb" }));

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
  const code = error.code;
  if (code === "SSRF_BLOCKED") {
    return res.status(400).json({ error: error.message, code });
  }
  if (code === "INVALID_URL" || code === "INVALID_HASH" || code === "INVALID_PREFIX") {
    return res.status(400).json({ error: error.message, code });
  }
  console.error(error);
  return res.status(500).json({ error: fallback });
}

app.get("/api/health", async (_req, res) => {
  try {
    await db.init();
    const info = db.storageInfo();
    res.json({
      ok: true,
      name: "Tam Koruma",
      storage: info.storage,
      persistent: info.persistent,
    });
  } catch (error) {
    sendError(res, error, "Sağlık denetimi başarısız.");
  }
});

app.post("/api/scan-file", rateLimit(40, 60_000), async (req, res) => {
  try {
    const result = await scanFile(req.body || {});
    const saved = await db.insertScan({
      id: crypto.randomUUID(),
      type: "file",
      createdAt: new Date().toISOString(),
      verdict: result.verdict,
      riskScore: result.riskScore,
      title: result.filename || result.sha256.slice(0, 16),
      summary: {
        sha256: result.sha256,
        filename: result.filename,
        verdict: result.verdict,
        riskScore: result.riskScore,
      },
      details: result,
    });
    res.json({ ...result, id: saved.id, createdAt: saved.createdAt });
  } catch (error) {
    sendError(res, error, "Dosya taraması başarısız.");
  }
});

app.post("/api/scan-url", rateLimit(30, 60_000), async (req, res) => {
  try {
    const url = String(req.body?.url || "").trim();
    if (!url) {
      return res.status(400).json({ error: "Taranacak bir URL girin." });
    }
    const result = await scanUrl(url);
    const saved = await db.insertScan({
      id: crypto.randomUUID(),
      type: "url",
      createdAt: new Date().toISOString(),
      verdict: result.verdict,
      riskScore: result.riskScore,
      title: result.hostname || result.url,
      summary: {
        url: result.url,
        verdict: result.verdict,
        riskScore: result.riskScore,
      },
      details: result,
    });
    res.json({ ...result, id: saved.id, createdAt: saved.createdAt });
  } catch (error) {
    sendError(res, error, "Bağlantı taraması başarısız.");
  }
});

app.post("/api/check-password-prefix", rateLimit(40, 60_000), async (req, res) => {
  try {
    const prefix = String(req.body?.prefix || "");
    const result = await lookupPwnedPrefix(prefix);
    res.json({
      prefix: prefix.trim().toUpperCase(),
      available: result.available,
      suffixes: result.suffixes,
      reason: result.reason || null,
      note: "Yalnızca SHA-1 özetinin ilk 5 karakteri işlenir. Şifrenin kendisi gönderilmez.",
    });
  } catch (error) {
    sendError(res, error, "Şifre sızıntı kontrolü başarısız.");
  }
});

app.post("/api/password-check-summary", rateLimit(30, 60_000), async (req, res) => {
  try {
    const leaked = Boolean(req.body?.leaked);
    const breachCount = Math.max(0, Number(req.body?.breachCount) || 0);
    const strength = Math.max(0, Math.min(100, Number(req.body?.strength) || 0));
    const entropy = Math.max(0, Number(req.body?.entropy) || 0);
    const verdict = leaked ? "Tehlikeli" : strength < 50 ? "Şüpheli" : "Temiz";
    const riskScore = leaked ? Math.min(100, 60 + Math.min(40, Math.log10(breachCount + 1) * 12)) : Math.max(0, 100 - strength);
    const saved = await db.insertScan({
      id: crypto.randomUUID(),
      type: "password_check",
      createdAt: new Date().toISOString(),
      verdict,
      riskScore: Math.round(riskScore),
      title: "Şifre sızıntı ve güç kontrolü",
      summary: {
        leaked,
        breachCount,
        strength,
        entropy,
        storedPassword: false,
      },
      details: {
        note: "Şifre saklanmadı. Yalnızca anonim özet kaydedildi.",
        leaked,
        breachCount,
        strength,
        entropy,
      },
    });
    res.json({ ok: true, id: saved.id, verdict, storedPassword: false });
  } catch (error) {
    sendError(res, error, "Özet kaydedilemedi.");
  }
});

app.post("/api/desktop-sync", rateLimit(20, 60_000), async (req, res) => {
  try {
    const scanned = Math.max(0, Number(req.body?.scanned) || 0);
    const threats = Math.max(0, Number(req.body?.threats) || 0);
    const suspicious = Math.max(0, Number(req.body?.suspicious) || 0);
    const clean = Math.max(0, Number(req.body?.clean) || 0);
    const verdict = threats > 0 ? "Tehlikeli" : suspicious > 0 ? "Şüpheli" : "Temiz";
    const riskScore = threats > 0 ? 85 : suspicious > 0 ? 45 : 5;
    const saved = await db.insertScan({
      id: crypto.randomUUID(),
      type: "desktop",
      createdAt: new Date().toISOString(),
      verdict,
      riskScore,
      title: "Masaüstü tarama özeti",
      summary: { scanned, threats, suspicious, clean },
      details: {
        scanned,
        threats,
        suspicious,
        clean,
        note: "Masaüstü tarayıcıdan gelen özet. Dosya içerikleri gönderilmedi.",
      },
    });
    res.json({ ok: true, id: saved.id });
  } catch (error) {
    sendError(res, error, "Masaüstü özeti kaydedilemedi.");
  }
});

app.get("/api/history", async (req, res) => {
  try {
    const type = req.query.type ? String(req.query.type) : undefined;
    const items = await db.listScans({ type, limit: req.query.limit });
    const summary = await db.stats();
    res.json({ items, summary });
  } catch (error) {
    sendError(res, error, "Geçmiş okunamadı.");
  }
});

app.get("/api/history/export", async (_req, res) => {
  try {
    const items = await db.listScans({ limit: 500 });
    const summary = await db.stats();
    res.setHeader("Content-Disposition", 'attachment; filename="tam-koruma-rapor.json"');
    res.json({
      name: "Tam Koruma",
      exportedAt: new Date().toISOString(),
      summary,
      items,
    });
  } catch (error) {
    sendError(res, error, "Rapor dışa aktarılamadı.");
  }
});

app.delete("/api/history/:id", async (req, res) => {
  try {
    const id = String(req.params.id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return res.status(400).json({ error: "Geçersiz kayıt kimliği." });
    }
    const deleted = await db.deleteScan(id);
    if (!deleted) return res.status(404).json({ error: "Kayıt bulunamadı." });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, "Kayıt silinemedi.");
  }
});

app.get("/api/download-desktop-scanner", (_req, res) => {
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
    res.setHeader("Content-Disposition", 'attachment; filename="tam-koruma-masaustu.zip"');
    res.setHeader("Content-Length", String(zip.length));
    res.send(zip);
  } catch (error) {
    sendError(res, error, "Masaüstü tarayıcı paketi oluşturulamadı.");
  }
});

app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));

app.get("/{*path}", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

async function start() {
  await db.init();
  const port = Number(process.env.PORT) || 3000;
  const host = "0.0.0.0";
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      console.log(`Tam Koruma http://${host}:${actualPort}`);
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
