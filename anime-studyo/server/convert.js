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
  "3d-sinema": "3d-sinema",
  "3D Sinema HD": "3d-sinema",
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
  "3d-sinema": {
    bilateral: "sigmaS=2.0:sigmaR=0.035:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.28,
    contrast: 1.08,
    brightness: 0.02,
    balance: "rs=-0.03:gs=-0.01:bs=0.05:rm=0.02:rh=0.06:gh=0.02:bh=-0.04",
    curves: "m='0/0 0.18/0.12 0.5/0.52 0.82/0.90 1/1'",
    poster: 0,
    edgeLow: 0.08,
    edgeHigh: 0.24,
    ink: 0.08,
    localContrast: 0.35,
    fineSharp: 1.15,
    cas: 0.6,
    sharpness: 0.82,
    depth3d: 0.86,
    cgi: true,
  },
  "cizgi-sinema": {
    bilateral: "sigmaS=1.8:sigmaR=0.04:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.28,
    contrast: 1.12,
    brightness: 0.03,
    balance: "rs=0.04:gs=0.01:bs=-0.03:rm=0.02:bm=-0.02",
    curves: "m='0/0 0.22/0.18 0.5/0.51 0.8/0.86 1/1'",
    poster: 0,
    edgeLow: 0.05,
    edgeHigh: 0.18,
    ink: 0.34,
    localContrast: 0.28,
    fineSharp: 1.05,
    cas: 0.52,
    sharpness: 0.7,
    depth3d: 0.52,
    cgi: false,
  },
  ghibli: {
    bilateral: "sigmaS=2.2:sigmaR=0.045:planes=7",
    hqdn3d: "1.3:1.3:2.2:2.2",
    sat: 0.98,
    contrast: 1.02,
    brightness: 0.04,
    balance: "rs=0.07:gs=0.03:bs=-0.05:rh=0.04:bh=-0.03",
    curves: "m='0/0.02 0.25/0.24 0.55/0.56 0.85/0.88 1/1'",
    poster: 0,
    edgeLow: 0.07,
    edgeHigh: 0.22,
    ink: 0.2,
    localContrast: 0.22,
    fineSharp: 0.88,
    cas: 0.42,
    sharpness: 0.52,
    depth3d: 0.4,
    cgi: false,
  },
  shinkai: {
    bilateral: "sigmaS=1.7:sigmaR=0.038:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.42,
    contrast: 1.18,
    brightness: 0.04,
    balance: "rs=0.02:bs=0.05:rh=0.03:bh=0.06",
    curves: "m='0/0 0.2/0.15 0.5/0.52 0.82/0.90 1/1'",
    poster: 0,
    edgeLow: 0.05,
    edgeHigh: 0.16,
    ink: 0.3,
    localContrast: 0.3,
    fineSharp: 1.08,
    cas: 0.55,
    sharpness: 0.74,
    depth3d: 0.58,
    cgi: false,
  },
  modern: {
    bilateral: "sigmaS=1.6:sigmaR=0.036:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.34,
    contrast: 1.16,
    brightness: 0.03,
    balance: "rs=0.03:bm=-0.02",
    curves: "m='0/0 0.2/0.16 0.5/0.51 0.82/0.88 1/1'",
    poster: 0,
    edgeLow: 0.04,
    edgeHigh: 0.14,
    ink: 0.4,
    localContrast: 0.28,
    fineSharp: 1.1,
    cas: 0.54,
    sharpness: 0.72,
    depth3d: 0.5,
    cgi: false,
  },
  suluboya: {
    bilateral: "sigmaS=2.4:sigmaR=0.05:planes=7",
    hqdn3d: "1.4:1.4:2.4:2.4",
    sat: 1.1,
    contrast: 0.98,
    brightness: 0.05,
    balance: "rs=0.05:gs=0.02:bs=-0.03:rh=0.03",
    curves: "m='0/0.02 0.28/0.27 0.58/0.58 0.86/0.88 1/1'",
    poster: 0,
    edgeLow: 0.08,
    edgeHigh: 0.26,
    ink: 0.16,
    localContrast: 0.2,
    fineSharp: 0.82,
    cas: 0.38,
    sharpness: 0.46,
    depth3d: 0.36,
    cgi: false,
  },
  cyberpunk: {
    bilateral: "sigmaS=1.6:sigmaR=0.036:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.5,
    contrast: 1.28,
    brightness: 0.02,
    balance: "rs=0.06:bs=0.1:rm=0.08:bm=0.12:bh=0.08",
    curves: "m='0/0 0.18/0.12 0.5/0.52 0.84/0.92 1/1'",
    poster: 0,
    edgeLow: 0.04,
    edgeHigh: 0.13,
    ink: 0.44,
    localContrast: 0.32,
    fineSharp: 1.12,
    cas: 0.58,
    sharpness: 0.76,
    depth3d: 0.62,
    cgi: false,
  },
  klasik: {
    bilateral: "sigmaS=1.8:sigmaR=0.04:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.22,
    contrast: 1.14,
    brightness: 0.03,
    balance: "rs=0.03:bs=-0.02",
    curves: "m='0/0 0.22/0.18 0.5/0.51 0.8/0.86 1/1'",
    poster: 0,
    edgeLow: 0.05,
    edgeHigh: 0.16,
    ink: 0.36,
    localContrast: 0.26,
    fineSharp: 1.0,
    cas: 0.5,
    sharpness: 0.64,
    depth3d: 0.46,
    cgi: false,
  },
  manga: {
    bilateral: "sigmaS=1.5:sigmaR=0.034:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 0.0,
    contrast: 1.36,
    brightness: 0.03,
    balance: "",
    curves: "m='0/0 0.16/0.1 0.5/0.5 0.84/0.92 1/1'",
    poster: 0,
    edgeLow: 0.03,
    edgeHigh: 0.12,
    ink: 0.52,
    localContrast: 0.24,
    fineSharp: 1.08,
    cas: 0.56,
    sharpness: 0.7,
    depth3d: 0.34,
    cgi: false,
  },
  shonen: {
    bilateral: "sigmaS=1.6:sigmaR=0.036:planes=7",
    hqdn3d: "1.2:1.2:2:2",
    sat: 1.5,
    contrast: 1.22,
    brightness: 0.04,
    balance: "rs=0.05:gs=0.01:bs=-0.03",
    curves: "m='0/0 0.2/0.16 0.5/0.52 0.82/0.90 1/1'",
    poster: 0,
    edgeLow: 0.04,
    edgeHigh: 0.14,
    ink: 0.42,
    localContrast: 0.28,
    fineSharp: 1.08,
    cas: 0.54,
    sharpness: 0.7,
    depth3d: 0.5,
    cgi: false,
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
  const fontPath = path.join(__dirname, "..", "fonts", "DejaVuSans.ttf");
  return {
    available: Boolean(bin),
    path: bin,
    filters: {
      hqdn3d: hasFilter("hqdn3d"),
      smartblur: hasFilter("smartblur"),
      bilateral: hasFilter("bilateral"),
      edgedetect: hasFilter("edgedetect"),
      unsharp: hasFilter("unsharp"),
      cas: hasFilter("cas"),
      curves: hasFilter("curves"),
      colorbalance: hasFilter("colorbalance"),
      eq: hasFilter("eq"),
      scale: hasFilter("scale"),
      lutrgb: hasFilter("lutrgb"),
      subtitles: hasFilter("subtitles"),
      drawtext: hasFilter("drawtext"),
      overlay: hasFilter("overlay"),
      concat: hasFilter("concat"),
      amix: hasFilter("amix"),
      atempo: hasFilter("atempo"),
      volume: hasFilter("volume"),
      pad: hasFilter("pad"),
      gblur: hasFilter("gblur"),
    },
    font: fs.existsSync(fontPath),
  };
}

function ensureJobRoot() {
  fs.mkdirSync(JOB_ROOT, { recursive: true });
}

function normalizeStyle(value) {
  const key = STYLE_ALIASES[String(value || "").trim()];
  return key || "3d-sinema";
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

function outputName(filename, styleId) {
  const base = safeBaseName(filename).replace(/\.[^.]+$/, "") || "video";
  const tag = styleId || "3d-sinema";
  return `${base}-${tag}-hd.mp4`;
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
  const look = STYLE_LOOKS[styleId] || STYLE_LOOKS["3d-sinema"];
  const sat = clampNumber(settings && settings.saturation, 0, 2.5, look.sat);
  const contrast = clampNumber(settings && settings.contrast, 0.4, 2, look.contrast);
  const brightness = clampNumber(settings && settings.brightness, 0.4, 1.8, 1) - 1 + look.brightness;
  const line = clampNumber(settings && settings.lineStrength, 0, 2, look.cgi ? 0.16 : 0.85);
  const sharpness = clampNumber(settings && settings.sharpness, 0, 1.5, look.sharpness);
  const depth3d = clampNumber(settings && settings.depth3d, 0, 1.5, look.depth3d);
  const ink = look.cgi
    ? Math.min(0.16, Math.max(0.02, look.ink * (0.4 + line * 0.4)))
    : Math.min(0.62, Math.max(0.08, look.ink * (0.55 + line * 0.5)));
  const localAmt = Math.min(0.7, Math.max(0.12, look.localContrast * (0.55 + depth3d * 0.55)));
  const fineAmt = Math.min(1.6, Math.max(0.45, look.fineSharp * (0.55 + sharpness * 0.55)));
  const casAmt = Math.min(1, Math.max(0.2, look.cas * (0.5 + sharpness * 0.55)));
  const parts = [scaleFilter(quality)];
  if (hasFilter("bilateral")) parts.push(`bilateral=${look.bilateral}`);
  else if (hasFilter("hqdn3d")) parts.push(`hqdn3d=${look.hqdn3d}`);
  parts.push("format=rgb24");
  parts.push(`eq=saturation=${sat.toFixed(3)}:contrast=${contrast.toFixed(3)}:brightness=${brightness.toFixed(3)}`);
  if (look.balance && hasFilter("colorbalance")) parts.push(`colorbalance=${look.balance}`);
  if (look.curves && hasFilter("curves")) parts.push(`curves=${look.curves}`);
  if (hasFilter("unsharp")) {
    parts.push(`unsharp=13:13:${localAmt.toFixed(3)}:5:5:0.0`);
    parts.push(`unsharp=5:5:${fineAmt.toFixed(3)}:5:5:0.35`);
  }
  if (hasFilter("cas")) parts.push(`cas=${casAmt.toFixed(3)}`);
  parts.push("format=yuv420p");
  const base = parts.join(",");
  if (look.cgi || !hasFilter("edgedetect") || !hasFilter("blend") || ink < 0.1) {
    return `[0:v]${base}[vout]`;
  }
  return [
    `[0:v]${base},split[base][edgein]`,
    `[edgein]edgedetect=mode=colormix:low=${look.edgeLow}:high=${look.edgeHigh},negate,format=yuv420p[edges]`,
    `[base][edges]blend=all_mode=multiply:all_opacity=${ink.toFixed(3)},format=yuv420p[vout]`,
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
    kind: job.kind || "convert",
    mime: job.outputMime || "video/mp4",
    width: job.width,
    height: job.height,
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

function createQueuedJob(fields) {
  startCleanup();
  const bin = resolveFfmpeg();
  if (!bin) {
    const error = new Error("Sunucu dönüştürücüsü şu anda kullanılamıyor.");
    error.status = 503;
    throw error;
  }
  const id = crypto.randomUUID();
  const dir = path.join(JOB_ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  const job = {
    id,
    dir,
    kind: fields.kind || "convert",
    inputPath: fields.inputPath || null,
    extraPaths: fields.extraPaths || [],
    outputPath: fields.outputPath || path.join(dir, "output.mp4"),
    outputFilename: fields.outputFilename || "animestudyo.mp4",
    outputMime: fields.outputMime || "video/mp4",
    originalName: fields.originalName || "video.mp4",
    style: fields.style || "3d-sinema",
    quality: fields.quality || "720p",
    settings: fields.settings || {},
    options: fields.options || {},
    status: "queued",
    progress: 0,
    sizeBytes: null,
    durationSec: fields.durationSec || null,
    width: fields.width || null,
    height: fields.height || null,
    error: null,
    thumbnail: null,
    createdAt: Date.now(),
    onComplete: null,
  };
  jobs.set(id, job);
  return job;
}

function enqueueJob(job) {
  if (!job || !job.id) return job;
  if (!queue.includes(job.id) && activeJobId !== job.id) queue.push(job.id);
  return job;
}

async function runJob(job) {
  job.status = "processing";
  job.progress = Math.max(job.progress, 1);
  if (job.kind && job.kind !== "convert") {
    const studio = require("./studio");
    await studio.runStudioJob(job);
    return;
  }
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
    "18",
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
    kind: "convert",
    inputPath,
    extraPaths: [],
    outputPath: path.join(dir, "output.mp4"),
    outputFilename: outputName(file.originalname || "video.mp4", normalizeStyle(style)),
    outputMime: "video/mp4",
    originalName: file.originalname || "video.mp4",
    style: normalizeStyle(style),
    quality: normalizeQuality(quality),
    settings: settings || {},
    options: {},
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
  res.setHeader("Content-Type", job.outputMime || "video/mp4");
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
  MAX_DURATION_SEC,
  ffmpegInfo,
  startCleanup,
  createJob,
  createQueuedJob,
  enqueueJob,
  getJob,
  publicJob,
  pumpQueue,
  sendVideo,
  normalizeStyle,
  normalizeQuality,
  buildFiltergraph,
  resolveFfmpeg,
  probeMedia,
  runFfmpeg,
  hasFilter,
  clampNumber,
  safeBaseName,
  parseHms,
  makeThumbnail,
};
