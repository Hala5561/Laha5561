"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const JOB_ROOT = process.env.ANIME_JOB_DIR || path.join("/tmp", "anime-studyo-jobs");
const JOB_TTL_MS = 30 * 60 * 1000;
const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;
const MAX_DURATION_SEC = 8 * 60;
const STYLE_ALIASES = {
  "cizgi-sinema": "cizgi-sinema",
  "Çizgi Sinema HD": "cizgi-sinema",
  ghibli: "ghibli",
  "Studio Ghibli": "ghibli",
  shinkai: "shinkai",
  "Makoto Shinkai": "shinkai",
  modern: "modern",
  "Modern Anime": "modern",
  suluboya: "suluboya",
  "Suluboya Masal": "suluboya",
  cyberpunk: "cyberpunk",
  "Cyberpunk Neon": "cyberpunk",
  klasik: "klasik",
  "Klasik Anime": "klasik",
  manga: "manga",
  "Manga Siyah-Beyaz": "manga",
  shonen: "shonen",
  "Shonen Canlı": "shonen",
};

const STYLE_LOOKS = {
  "cizgi-sinema": {
    hqdn3d: "3.2:2.4:4.5:3.6",
    smartblur: "lr=1.1:ls=-0.35:lt=-3.5:cr=0.9:cs=-0.25",
    sat: 1.28,
    contrast: 1.12,
    brightness: 0.03,
    balance: "rs=0.04:gs=0.01:bs=-0.03:rm=0.02:bm=-0.02",
    poster: 28,
    edgeLow: 0.05,
    edgeHigh: 0.18,
    ink: 0.42,
    unsharp: "5:5:0.65:3:3:0.0",
  },
  ghibli: {
    hqdn3d: "4.0:3.0:5.5:4.2",
    smartblur: "lr=1.4:ls=-0.2:lt=-3.0:cr=1.1:cs=-0.15",
    sat: 0.98,
    contrast: 0.98,
    brightness: 0.05,
    balance: "rs=0.08:gs=0.03:bs=-0.06:rh=0.04:bh=-0.03",
    poster: 22,
    edgeLow: 0.07,
    edgeHigh: 0.22,
    ink: 0.26,
    unsharp: "5:5:0.35:3:3:0.0",
  },
  shinkai: {
    hqdn3d: "2.8:2.0:4.0:3.2",
    smartblur: "lr=0.9:ls=-0.4:lt=-3.8:cr=0.8:cs=-0.28",
    sat: 1.42,
    contrast: 1.18,
    brightness: 0.04,
    balance: "rs=0.02:bs=0.05:rh=0.03:bh=0.06",
    poster: 26,
    edgeLow: 0.05,
    edgeHigh: 0.16,
    ink: 0.38,
    unsharp: "5:5:0.75:3:3:0.0",
  },
  modern: {
    hqdn3d: "2.6:2.0:3.8:3.0",
    smartblur: "lr=0.85:ls=-0.45:lt=-4.0:cr=0.7:cs=-0.3",
    sat: 1.34,
    contrast: 1.16,
    brightness: 0.03,
    balance: "rs=0.03:bm=-0.02",
    poster: 32,
    edgeLow: 0.04,
    edgeHigh: 0.14,
    ink: 0.5,
    unsharp: "5:5:0.7:3:3:0.0",
  },
  suluboya: {
    hqdn3d: "4.5:3.4:6.0:4.8",
    smartblur: "lr=1.6:ls=-0.12:lt=-2.6:cr=1.2:cs=-0.1",
    sat: 1.08,
    contrast: 0.94,
    brightness: 0.06,
    balance: "rs=0.06:gs=0.02:bs=-0.04:rh=0.03",
    poster: 20,
    edgeLow: 0.08,
    edgeHigh: 0.26,
    ink: 0.2,
    unsharp: "3:3:0.28:3:3:0.0",
  },
  cyberpunk: {
    hqdn3d: "2.4:1.8:3.6:2.8",
    smartblur: "lr=0.8:ls=-0.5:lt=-4.2:cr=0.7:cs=-0.32",
    sat: 1.5,
    contrast: 1.28,
    brightness: 0.02,
    balance: "rs=0.06:bs=0.1:rm=0.08:bm=0.12:bh=0.08",
    poster: 36,
    edgeLow: 0.04,
    edgeHigh: 0.13,
    ink: 0.55,
    unsharp: "5:5:0.72:3:3:0.0",
  },
  klasik: {
    hqdn3d: "3.0:2.2:4.2:3.4",
    smartblur: "lr=1.0:ls=-0.38:lt=-3.6:cr=0.85:cs=-0.26",
    sat: 1.22,
    contrast: 1.14,
    brightness: 0.03,
    balance: "rs=0.03:bs=-0.02",
    poster: 30,
    edgeLow: 0.05,
    edgeHigh: 0.16,
    ink: 0.46,
    unsharp: "5:5:0.55:3:3:0.0",
  },
  manga: {
    hqdn3d: "2.8:2.2:4.0:3.2",
    smartblur: "lr=0.9:ls=-0.42:lt=-3.8:cr=0.7:cs=-0.28",
    sat: 0.0,
    contrast: 1.36,
    brightness: 0.03,
    balance: "",
    poster: 40,
    edgeLow: 0.03,
    edgeHigh: 0.12,
    ink: 0.62,
    unsharp: "5:5:0.6:3:3:0.0",
  },
  shonen: {
    hqdn3d: "2.6:2.0:3.8:3.0",
    smartblur: "lr=0.85:ls=-0.45:lt=-4.0:cr=0.7:cs=-0.3",
    sat: 1.5,
    contrast: 1.22,
    brightness: 0.04,
    balance: "rs=0.05:gs=0.01:bs=-0.03",
    poster: 34,
    edgeLow: 0.04,
    edgeHigh: 0.14,
    ink: 0.52,
    unsharp: "5:5:0.68:3:3:0.0",
  },
};

const jobs = new Map();
const queue = [];
let activeJobId = null;
let cleanupTimer = null;
let ffmpegBin = null;
let availableFilters = null;

function resolveFfmpeg() {
  if (ffmpegBin) return ffmpegBin;
  const candidates = [];
  try {
    const bundled = require("ffmpeg-static");
    if (bundled) candidates.push(bundled);
  } catch {
    // optional until installed
  }
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  candidates.push("ffmpeg");
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["-hide_banner", "-version"], { encoding: "utf8" });
    if (probe.status === 0) {
      ffmpegBin = candidate;
      return ffmpegBin;
    }
  }
  return null;
}

function loadFilters() {
  if (availableFilters) return availableFilters;
  const bin = resolveFfmpeg();
  availableFilters = new Set();
  if (!bin) return availableFilters;
  const probe = spawnSync(bin, ["-hide_banner", "-filters"], { encoding: "utf8" });
  const text = `${probe.stdout || ""}\n${probe.stderr || ""}`;
  text.split(/\n/).forEach((line) => {
    const match = line.match(/^\s*[TSC\.]{3}\s+([a-z0-9_]+)/i);
    if (match) availableFilters.add(match[1]);
  });
  return availableFilters;
}

function hasFilter(name) {
  return loadFilters().has(name);
}

function ffmpegInfo() {
  const bin = resolveFfmpeg();
  return {
    available: Boolean(bin),
    path: bin,
    filters: {
      hqdn3d: hasFilter("hqdn3d"),
      smartblur: hasFilter("smartblur"),
      bilateral: hasFilter("bilateral"),
      edgedetect: hasFilter("edgedetect"),
      unsharp: hasFilter("unsharp"),
      lutrgb: hasFilter("lutrgb"),
    },
  };
}

function ensureJobRoot() {
  fs.mkdirSync(JOB_ROOT, { recursive: true });
}

function normalizeStyle(value) {
  const key = STYLE_ALIASES[String(value || "").trim()];
  return key || "cizgi-sinema";
}

function normalizeQuality(value) {
  const quality = String(value || "720p").trim().toLowerCase();
  if (quality === "1080p" || quality === "fullhd" || quality === "full-hd") return "1080p";
  if (quality === "original" || quality === "orijinal") return "original";
  return "720p";
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function safeBaseName(filename) {
  const base = path.basename(String(filename || "video")).replace(/[^\w.\-ğüşıöçĞÜŞİÖÇ]+/gi, "-");
  const trimmed = base.replace(/^-+|-+$/g, "") || "video";
  return trimmed.slice(0, 60);
}

function outputName(filename) {
  const base = safeBaseName(filename).replace(/\.[^.]+$/, "") || "video";
  return `${base}-cizgi-sinema-hd.mp4`;
}

function parseHms(value) {
  const match = String(value || "").match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function probeMedia(filePath) {
  const bin = resolveFfmpeg();
  if (!bin) {
    const error = new Error("Sunucuda FFmpeg bulunamadı.");
    error.status = 503;
    throw error;
  }
  const probe = spawnSync(bin, ["-hide_banner", "-i", filePath], { encoding: "utf8" });
  const text = `${probe.stdout || ""}\n${probe.stderr || ""}`;
  const durationMatch = text.match(/Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/);
  const videoMatch = text.match(/Video:.*?(\d{2,5})x(\d{2,5})/);
  return {
    durationSec: durationMatch ? parseHms(durationMatch[1]) : null,
    width: videoMatch ? Number(videoMatch[1]) : null,
    height: videoMatch ? Number(videoMatch[2]) : null,
    hasAudio: /Audio:/.test(text),
    raw: text,
  };
}

function scaleFilter(quality) {
  if (quality === "1080p") {
    return "scale=-2:1080:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2";
  }
  if (quality === "original") {
    return "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2";
  }
  return "scale=-2:720:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2";
}

function buildFiltergraph(styleId, quality, settings) {
  const look = STYLE_LOOKS[styleId] || STYLE_LOOKS["cizgi-sinema"];
  const sat = clampNumber(settings && settings.saturation, 0, 2.5, look.sat);
  const contrast = clampNumber(settings && settings.contrast, 0.4, 2, look.contrast);
  const brightness = clampNumber(settings && settings.brightness, 0.4, 1.8, 1) - 1 + look.brightness;
  const line = clampNumber(settings && settings.lineStrength, 0, 2, 0.85);
  const ink = Math.min(0.75, Math.max(0.08, look.ink * (0.55 + line * 0.5)));
  const parts = [scaleFilter(quality)];
  if (hasFilter("hqdn3d")) parts.push(`hqdn3d=${look.hqdn3d}`);
  if (hasFilter("smartblur")) parts.push(`smartblur=${look.smartblur}`);
  else if (hasFilter("bilateral")) parts.push("bilateral=sigmaS=4:sigmaR=0.08");
  parts.push("format=rgb24");
  parts.push(`eq=saturation=${sat.toFixed(3)}:contrast=${contrast.toFixed(3)}:brightness=${brightness.toFixed(3)}`);
  if (look.balance && hasFilter("colorbalance")) parts.push(`colorbalance=${look.balance}`);
  if (hasFilter("lutrgb")) {
    const step = look.poster;
    parts.push(`lutrgb=r='floor(val/${step})*${step}':g='floor(val/${step})*${step}':b='floor(val/${step})*${step}'`);
  }
  if (hasFilter("unsharp")) parts.push(`unsharp=${look.unsharp}`);
  parts.push("format=yuv420p");
  const base = parts.join(",");
  if (!hasFilter("edgedetect") || !hasFilter("blend")) {
    return `[0:v]${base}[vout]`;
  }
  return [
    `[0:v]${base},split[base][edgein]`,
    `[edgein]edgedetect=mode=colormix:low=${look.edgeLow}:high=${look.edgeHigh},negate,format=yuv420p[edges]`,
    `[base][edges]blend=all_mode=multiply:all_opacity=${ink.toFixed(3)},unsharp=3:3:0.4,format=yuv420p[vout]`,
  ].join(";");
}

function publicJob(job) {
  return {
    status: job.status,
    progress: job.progress,
    downloadUrl: job.status === "done" ? `/api/convert-jobs/${job.id}/download` : null,
    filename: job.outputFilename,
    sizeBytes: job.sizeBytes,
    durationSec: job.durationSec,
    error: job.error,
    queuePosition: job.status === "queued" ? queue.indexOf(job.id) + 1 : 0,
  };
}

function getJob(id) {
  return jobs.get(id) || null;
}

function cleanupJobs() {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - job.createdAt < JOB_TTL_MS) continue;
    if (job.status === "processing") continue;
    try {
      fs.rmSync(job.dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
    jobs.delete(id);
  }
}

function startCleanup() {
  if (cleanupTimer) return;
  ensureJobRoot();
  cleanupTimer = setInterval(cleanupJobs, 60_000);
  if (typeof cleanupTimer.unref === "function") cleanupTimer.unref();
}

function pumpQueue() {
  if (activeJobId || !queue.length) return;
  const nextId = queue.shift();
  const job = jobs.get(nextId);
  if (!job) {
    pumpQueue();
    return;
  }
  activeJobId = job.id;
  runJob(job)
    .then(() => {
      if (typeof job.onComplete === "function") return job.onComplete(job);
      return null;
    })
    .catch((error) => {
      job.status = "error";
      job.error = error.message || "Dönüştürme başarısız.";
      job.progress = job.progress || 0;
    })
    .finally(() => {
      activeJobId = null;
      pumpQueue();
    });
}

function runFfmpeg(args, onStderr) {
  const bin = resolveFfmpeg();
  if (!bin) {
    return Promise.reject(new Error("Sunucuda FFmpeg bulunamadı."));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > 80_000) stderr = stderr.slice(-40_000);
      if (typeof onStderr === "function") onStderr(text, stderr);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stderr);
      else reject(new Error(stderr.trim().split("\n").slice(-8).join(" ") || `FFmpeg çıkış kodu ${code}`));
    });
  });
}

async function makeThumbnail(job) {
  const thumbPath = path.join(job.dir, "thumb.jpg");
  try {
    await runFfmpeg([
      "-y",
      "-ss",
      "0.2",
      "-i",
      job.outputPath,
      "-frames:v",
      "1",
      "-vf",
      "scale=240:-2",
      "-q:v",
      "6",
      thumbPath,
    ]);
    const buf = fs.readFileSync(thumbPath);
    if (buf.length > 0 && buf.length <= 150 * 1024) {
      job.thumbnail = `data:image/jpeg;base64,${buf.toString("base64")}`;
    }
  } catch {
    job.thumbnail = null;
  }
}

async function runJob(job) {
  job.status = "processing";
  job.progress = Math.max(job.progress, 1);
  const filter = buildFiltergraph(job.style, job.quality, job.settings);
  const args = [
    "-y",
    "-i",
    job.inputPath,
    "-filter_complex",
    filter,
    "-map",
    "[vout]",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "veryfast",
    "-crf",
    "22",
    "-threads",
    "2",
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    job.outputPath,
  ];
  await runFfmpeg(args, (_chunk, all) => {
    const times = [...all.matchAll(/time=(\d+:\d+:\d+(?:\.\d+)?)/g)];
    if (!times.length || !job.durationSec) return;
    const current = parseHms(times[times.length - 1][1]);
    if (current == null) return;
    job.progress = Math.max(1, Math.min(99, Math.round((current / job.durationSec) * 100)));
  });
  const stat = fs.statSync(job.outputPath);
  if (!stat.size) throw new Error("Dönüştürülen video boş oluştu.");
  const outProbe = probeMedia(job.outputPath);
  job.sizeBytes = stat.size;
  job.durationSec = outProbe.durationSec || job.durationSec;
  job.width = outProbe.width;
  job.height = outProbe.height;
  job.progress = 100;
  job.status = "done";
  job.error = null;
  await makeThumbnail(job);
}

function createJob({ file, style, quality, settings }) {
  startCleanup();
  const bin = resolveFfmpeg();
  if (!bin) {
    const error = new Error("Sunucu dönüştürücüsü şu anda kullanılamıyor.");
    error.status = 503;
    throw error;
  }
  if (!file || !file.path) {
    const error = new Error("Dönüştürülecek video dosyası gerekli.");
    error.status = 400;
    throw error;
  }
  const probe = probeMedia(file.path);
  if (!probe.width || !probe.height) {
    const error = new Error("Video okunamadı. MP4, WebM veya MOV yükleyin.");
    error.status = 400;
    throw error;
  }
  if (probe.durationSec && probe.durationSec > MAX_DURATION_SEC) {
    const error = new Error("Video en fazla 8 dakika olabilir.");
    error.status = 400;
    throw error;
  }
  const id = crypto.randomUUID();
  const dir = path.join(JOB_ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(file.originalname || file.filename || ".mp4") || ".mp4";
  const inputPath = path.join(dir, `input${ext}`);
  fs.renameSync(file.path, inputPath);
  const job = {
    id,
    dir,
    inputPath,
    outputPath: path.join(dir, "output.mp4"),
    outputFilename: outputName(file.originalname || "video.mp4"),
    originalName: file.originalname || "video.mp4",
    style: normalizeStyle(style),
    quality: normalizeQuality(quality),
    settings: settings || {},
    status: "queued",
    progress: 0,
    sizeBytes: null,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    error: null,
    thumbnail: null,
    createdAt: Date.now(),
    onComplete: null,
  };
  jobs.set(id, job);
  queue.push(id);
  return job;
}

function sendVideo(req, res, job, inline) {
  const filePath = job.outputPath;
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: "Dönüştürülen video bulunamadı." });
    return;
  }
  const stat = fs.statSync(filePath);
  const size = stat.size;
  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="${job.outputFilename.replace(/"/g, "")}"`
  );
  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : size - 1;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(size - suffix, 0);
      end = size - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
      return;
    }
    end = Math.min(end, size - 1);
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.setHeader("Content-Length", String(size));
  fs.createReadStream(filePath).pipe(res);
}

module.exports = {
  JOB_ROOT,
  MAX_UPLOAD_BYTES,
  ffmpegInfo,
  startCleanup,
  createJob,
  getJob,
  publicJob,
  pumpQueue,
  sendVideo,
  normalizeStyle,
  normalizeQuality,
  buildFiltergraph,
  resolveFfmpeg,
};
