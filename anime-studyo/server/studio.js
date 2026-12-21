"use strict";

const fs = require("fs");
const path = require("path");
const convert = require("./convert");

const FONT_DIR = path.join(__dirname, "..", "fonts");
const FONT_FILE = path.join(FONT_DIR, "DejaVuSans.ttf");
const FONT_BOLD = path.join(FONT_DIR, "DejaVuSans-Bold.ttf");
const AUDIO_FORMATS = {
  mp3: { ext: ".mp3", mime: "audio/mpeg", codec: ["-c:a", "libmp3lame", "-b:a", "192k"] },
  m4a: { ext: ".m4a", mime: "audio/mp4", codec: ["-c:a", "aac", "-b:a", "192k"] },
  wav: { ext: ".wav", mime: "audio/wav", codec: ["-c:a", "pcm_s16le"] },
};
const SPEEDS = new Set([0.5, 0.75, 1, 1.25, 1.5, 2]);
const ASPECTS = new Set(["original", "9:16", "16:9", "1:1"]);
const SUB_POSITIONS = { bottom: 2, middle: 5, top: 8, alt: 2, orta: 5, ust: 8, üst: 8 };
const SUB_COLORS = {
  white: { primary: "&H00FFFFFF", outline: "&H00000000", back: "&H80000000", border: 1 },
  yellow: { primary: "&H0000FFFF", outline: "&H00000000", back: "&H80000000", border: 1 },
  boxed: { primary: "&H00FFFFFF", outline: "&H00000000", back: "&H00000000", border: 3 },
  beyaz: { primary: "&H00FFFFFF", outline: "&H00000000", back: "&H80000000", border: 1 },
  sari: { primary: "&H0000FFFF", outline: "&H00000000", back: "&H80000000", border: 1 },
  sarı: { primary: "&H0000FFFF", outline: "&H00000000", back: "&H80000000", border: 1 },
  kutu: { primary: "&H00FFFFFF", outline: "&H00000000", back: "&H00000000", border: 3 },
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function even(value) {
  const num = Math.max(2, Math.round(Number(value) || 2));
  return num % 2 === 0 ? num : num - 1;
}

function escapeFilterPath(filePath) {
  return String(filePath)
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function assEscape(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, "\\N")
    .slice(0, 240);
}

function assTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const whole = Math.floor(s);
  const cs = Math.round((s - whole) * 100);
  const adjWhole = cs === 100 ? whole + 1 : whole;
  const adjCs = cs === 100 ? 0 : cs;
  return `${h}:${String(m).padStart(2, "0")}:${String(adjWhole).padStart(2, "0")}.${String(adjCs).padStart(2, "0")}`;
}

function parseClock(value) {
  const raw = String(value || "").trim().replace(",", ".");
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const parts = raw.split(":");
  if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
  if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  return null;
}

function parseSrt(text) {
  const blocks = String(text || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n\r?\n/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const timeLine = lines.find((line) => line.includes("-->"));
    if (!timeLine) continue;
    const [startRaw, endRaw] = timeLine.split("-->").map((part) => part.trim().split(" ")[0]);
    const startSec = parseClock(startRaw);
    const endSec = parseClock(endRaw);
    const textLines = lines.filter((line) => line !== timeLine && !/^\d+$/.test(line));
    const cueText = textLines.join(" ").trim();
    if (startSec == null || endSec == null || !cueText) continue;
    cues.push({ startSec, endSec, text: cueText.slice(0, 240) });
  }
  return cues;
}

function sanitizeCues(input) {
  let list = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed.includes("-->")) return parseSrt(trimmed);
    try {
      list = JSON.parse(trimmed);
    } catch {
      return parseSrt(trimmed);
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      const startSec = convert.clampNumber(item && (item.startSec ?? item.start), 0, 86_400, null);
      const endSec = convert.clampNumber(item && (item.endSec ?? item.end), 0, 86_400, null);
      const text = String((item && item.text) || "").trim().slice(0, 240);
      if (startSec == null || endSec == null || endSec <= startSec || !text) return null;
      return { startSec, endSec, text };
    })
    .filter(Boolean)
    .slice(0, 400);
}

function ensureFont() {
  if (!fs.existsSync(FONT_FILE)) {
    throw httpError(500, "Türkçe altyazı yazı tipi sunucuda bulunamadı.");
  }
  if (!convert.hasFilter("subtitles") && !convert.hasFilter("ass")) {
    throw httpError(503, "Sunucu FFmpeg altyazı filtresini desteklemiyor.");
  }
}

function writeAssFile(filePath, { width, height, cues, style }) {
  const playX = even(width || 1280);
  const playY = even(height || 720);
  const fontSize = Math.round(convert.clampNumber(style && style.size, 12, 72, Math.max(18, Math.round(playY * 0.045))));
  const align = SUB_POSITIONS[String((style && style.position) || "bottom").toLowerCase()] || 2;
  const color = SUB_COLORS[String((style && style.color) || "white").toLowerCase()] || SUB_COLORS.white;
  const marginV = align === 5 ? 0 : Math.round(playY * 0.06);
  const title = style && style.title ? String(style.title).trim().slice(0, 80) : "";
  const titleAlign = SUB_POSITIONS[String((style && style.titlePosition) || "top").toLowerCase()] || 8;
  const titleColor = SUB_COLORS[String((style && style.titleColor) || "white").toLowerCase()] || SUB_COLORS.white;
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${playX}`,
    `PlayResY: ${playY}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Caption,DejaVu Sans,${fontSize},${color.primary},&H000000FF,${color.outline},${color.back},0,0,0,0,100,100,0,0,${color.border},2,0,${align},24,24,${marginV},1`,
    `Style: Title,DejaVu Sans,${Math.max(fontSize + 4, 26)},${titleColor.primary},&H000000FF,${titleColor.outline},${titleColor.back},-1,0,0,0,100,100,0,0,${titleColor.border},2,0,${titleAlign},24,24,${Math.round(playY * 0.05)},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  if (title) {
    const duration = convert.clampNumber(style && style.durationSec, 0.2, 86_400, 8);
    lines.push(`Dialogue: 0,${assTime(0)},${assTime(duration)},Title,,0,0,0,,${assEscape(title)}`);
  }
  for (const cue of cues) {
    lines.push(
      `Dialogue: 0,${assTime(cue.startSec)},${assTime(cue.endSec)},Caption,,0,0,0,,${assEscape(cue.text)}`
    );
  }
  fs.writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
}

function atempoChain(speed) {
  const filters = [];
  let remaining = speed;
  while (remaining > 2.0 + 1e-6) {
    filters.push("atempo=2.0");
    remaining /= 2;
  }
  while (remaining < 0.5 - 1e-6) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters.join(",");
}

function targetSize(aspect, quality, srcW, srcH) {
  const hd = quality === "1080p";
  if (aspect === "9:16") return { width: hd ? 1080 : 720, height: hd ? 1920 : 1280 };
  if (aspect === "16:9") return { width: hd ? 1920 : 1280, height: hd ? 1080 : 720 };
  if (aspect === "1:1") return { width: hd ? 1080 : 720, height: hd ? 1080 : 720 };
  const maxW = hd ? 1920 : 1280;
  const maxH = hd ? 1080 : 720;
  const width = srcW || maxW;
  const height = srcH || maxH;
  const scale = Math.min(1, maxW / width, maxH / height);
  return { width: even(width * scale), height: even(height * scale) };
}

function aspectFilter(aspect, width, height) {
  if (aspect === "original") {
    return `scale=${width}:${height}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p`;
  }
  const blur = convert.hasFilter("gblur") ? "gblur=sigma=18" : convert.hasFilter("boxblur") ? "boxblur=12:2" : "eq=brightness=-0.15";
  return [
    `split[bg][fg]`,
    `[bg]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},${blur}[bg]`,
    `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p`,
  ].join(";");
}

function moveUpload(file, dest) {
  fs.renameSync(file.path, dest);
  return dest;
}

function safeExt(name, fallback) {
  const ext = path.extname(String(name || "")).toLowerCase();
  if (/^\.[a-z0-9]{2,5}$/.test(ext)) return ext;
  return fallback;
}

function studioName(filename, tag, ext) {
  const base = convert.safeBaseName(filename).replace(/\.[^.]+$/, "") || "video";
  return `${base}-${tag}${ext}`;
}

function probeOrThrow(filePath, { needVideo = true, needAudio = false } = {}) {
  const probe = convert.probeMedia(filePath);
  if (needVideo && (!probe.width || !probe.height)) {
    throw httpError(400, "Video okunamadı. MP4, WebM veya MOV yükleyin.");
  }
  if (needAudio && !probe.hasAudio) {
    throw httpError(400, "Bu dosyada ses kanalı yok.");
  }
  if (probe.durationSec && probe.durationSec > convert.MAX_DURATION_SEC) {
    throw httpError(400, "Video en fazla 8 dakika olabilir.");
  }
  return probe;
}

function finishJob(job, probe) {
  const stat = fs.statSync(job.outputPath);
  if (!stat.size) throw new Error("Çıktı dosyası boş oluştu.");
  job.sizeBytes = stat.size;
  if (probe) {
    job.durationSec = probe.durationSec || job.durationSec;
    job.width = probe.width || job.width;
    job.height = probe.height || job.height;
  }
  job.progress = 100;
  job.status = "done";
  job.error = null;
}

function progressFromFfmpeg(job, durationSec) {
  return (_chunk, all) => {
    const times = [...all.matchAll(/time=(\d+:\d+:\d+(?:\.\d+)?)/g)];
    if (!times.length || !durationSec) return;
    const current = convert.parseHms(times[times.length - 1][1]);
    if (current == null) return;
    job.progress = Math.max(1, Math.min(99, Math.round((current / durationSec) * 100)));
  };
}

function x264Args(outputPath) {
  return [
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
    outputPath,
  ];
}

function createExtractJob({ file, format }) {
  const formatKey = AUDIO_FORMATS[String(format || "mp3").toLowerCase()] ? String(format || "mp3").toLowerCase() : "mp3";
  const fmt = AUDIO_FORMATS[formatKey];
  const probe = probeOrThrow(file.path, { needVideo: false, needAudio: true });
  const job = convert.createQueuedJob({
    kind: "extract-audio",
    originalName: file.originalname || "video.mp4",
    outputFilename: studioName(file.originalname || "video.mp4", "ses", fmt.ext),
    outputMime: fmt.mime,
    durationSec: probe.durationSec,
    options: { format: formatKey },
  });
  const ext = safeExt(file.originalname, ".mp4");
  job.inputPath = path.join(job.dir, `input${ext}`);
  job.outputPath = path.join(job.dir, `output${fmt.ext}`);
  moveUpload(file, job.inputPath);
  return convert.enqueueJob(job);
}

function createReplaceJob({ video, source, options }) {
  if (!video) throw httpError(400, "Ana video dosyası gerekli.");
  if (!source) throw httpError(400, "Eklenecek video veya ses dosyası gerekli.");
  const videoProbe = probeOrThrow(video.path, { needVideo: true });
  const sourceProbe = convert.probeMedia(source.path);
  if (!sourceProbe.hasAudio) {
    throw httpError(400, "Seçilen kaynakta ses kanalı yok.");
  }
  const mode = String(options.mode || "replace").toLowerCase() === "mix" ? "mix" : "replace";
  const job = convert.createQueuedJob({
    kind: "replace-audio",
    originalName: video.originalname || "video.mp4",
    outputFilename: studioName(video.originalname || "video.mp4", mode === "mix" ? "miks" : "yeni-ses", ".mp4"),
    outputMime: "video/mp4",
    durationSec: videoProbe.durationSec,
    width: videoProbe.width,
    height: videoProbe.height,
    options: {
      mode,
      loop: String(options.loop || "1") !== "0",
      originalVolume: convert.clampNumber(options.originalVolume, 0, 2, 1),
      addedVolume: convert.clampNumber(options.addedVolume, 0, 2, 1),
      videoHasAudio: videoProbe.hasAudio,
    },
  });
  job.inputPath = path.join(job.dir, `video${safeExt(video.originalname, ".mp4")}`);
  const sourcePath = path.join(job.dir, `source${safeExt(source.originalname, ".mp4")}`);
  job.extraPaths = [sourcePath];
  moveUpload(video, job.inputPath);
  moveUpload(source, sourcePath);
  return convert.enqueueJob(job);
}

function createEditJob({ file, options }) {
  if (!file) throw httpError(400, "Düzenlenecek video dosyası gerekli.");
  const probe = probeOrThrow(file.path, { needVideo: true });
  const startSec = convert.clampNumber(options.startSec, 0, probe.durationSec || 86_400, 0);
  let endSec = options.endSec == null || options.endSec === "" ? probe.durationSec : convert.clampNumber(options.endSec, 0, probe.durationSec || 86_400, probe.durationSec);
  if (endSec != null && startSec != null && endSec <= startSec) {
    throw httpError(400, "Bitiş zamanı başlangıçtan büyük olmalıdır.");
  }
  const speedRaw = Number(options.speed);
  const speed = SPEEDS.has(speedRaw) ? speedRaw : 1;
  const aspect = ASPECTS.has(String(options.aspect || "original")) ? String(options.aspect) : "original";
  const styleRaw = String(options.style || "none").trim();
  const style = styleRaw === "3d-sinema" || styleRaw === "cizgi-sinema" || styleRaw === "3D Sinema HD" || styleRaw === "Çizgi Sinema HD"
    ? convert.normalizeStyle(styleRaw)
    : "none";
  const cues = sanitizeCues(options.subtitles || options.srt || []);
  if (cues.length || String(options.title || "").trim()) ensureFont();
  const job = convert.createQueuedJob({
    kind: "edit-video",
    originalName: file.originalname || "video.mp4",
    outputFilename: studioName(file.originalname || "video.mp4", "studyo", ".mp4"),
    outputMime: "video/mp4",
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    style,
    quality: convert.normalizeQuality(options.quality),
    settings: options.settings || {},
    options: {
      startSec,
      endSec,
      speed,
      aspect,
      mute: String(options.mute || "") === "1" || options.mute === true || options.mute === "true",
      volume: convert.clampNumber(options.volume, 0, 2, 1),
      title: String(options.title || "").trim().slice(0, 80),
      titlePosition: options.titlePosition || "top",
      titleColor: options.titleColor || "white",
      subtitlePosition: options.subtitlePosition || "bottom",
      subtitleSize: convert.clampNumber(options.subtitleSize, 12, 72, 28),
      subtitleColor: options.subtitleColor || "white",
      cues,
      hasAudio: probe.hasAudio,
    },
  });
  job.inputPath = path.join(job.dir, `input${safeExt(file.originalname, ".mp4")}`);
  job.outputPath = path.join(job.dir, "output.mp4");
  moveUpload(file, job.inputPath);
  return convert.enqueueJob(job);
}

function createMergeJob({ files, options }) {
  const list = Array.isArray(files) ? files.filter(Boolean) : [];
  if (list.length < 2 || list.length > 5) {
    throw httpError(400, "Birleştirmek için 2–5 video yükleyin.");
  }
  const probes = list.map((file) => probeOrThrow(file.path, { needVideo: true }));
  const total = probes.reduce((sum, probe) => sum + (probe.durationSec || 0), 0);
  if (total > convert.MAX_DURATION_SEC) {
    throw httpError(400, "Birleşik video en fazla 8 dakika olabilir.");
  }
  const aspect = ASPECTS.has(String(options.aspect || "16:9")) ? String(options.aspect || "16:9") : "16:9";
  const quality = convert.normalizeQuality(options.quality);
  const job = convert.createQueuedJob({
    kind: "merge",
    originalName: list[0].originalname || "video.mp4",
    outputFilename: studioName(list[0].originalname || "video.mp4", "birlesik", ".mp4"),
    outputMime: "video/mp4",
    durationSec: total,
    quality,
    options: { aspect, quality, probes },
  });
  job.extraPaths = list.map((file, index) => {
    const dest = path.join(job.dir, `clip${index}${safeExt(file.originalname, ".mp4")}`);
    moveUpload(file, dest);
    return dest;
  });
  job.inputPath = job.extraPaths[0];
  job.outputPath = path.join(job.dir, "output.mp4");
  return convert.enqueueJob(job);
}

async function runExtract(job) {
  const fmt = AUDIO_FORMATS[job.options.format] || AUDIO_FORMATS.mp3;
  await convert.runFfmpeg(
    ["-y", "-i", job.inputPath, "-vn", "-map", "0:a:0", ...fmt.codec, job.outputPath],
    progressFromFfmpeg(job, job.durationSec)
  );
  finishJob(job, { durationSec: job.durationSec });
}

async function runReplace(job) {
  const sourcePath = job.extraPaths[0];
  const duration = job.durationSec || convert.probeMedia(job.inputPath).durationSec || 1;
  const loop = job.options.loop !== false;
  const addedVol = job.options.addedVolume;
  const origVol = job.options.originalVolume;
  const args = ["-y", "-i", job.inputPath];
  if (loop) args.push("-stream_loop", "-1");
  args.push("-i", sourcePath);
  const fitAdded = `aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=${addedVol.toFixed(3)},atrim=0:${duration.toFixed(3)},asetpts=PTS-STARTPTS,apad=whole_dur=${duration.toFixed(3)}`;
  let filter;
  if (job.options.mode === "mix" && job.options.videoHasAudio) {
    filter = [
      `[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=${origVol.toFixed(3)}[a0]`,
      `[1:a]${fitAdded}[a1]`,
      `[a0][a1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
    ].join(";");
  } else {
    filter = `[1:a]${fitAdded}[aout]`;
  }
  args.push(
    "-filter_complex",
    filter,
    "-map",
    "0:v:0",
    "-map",
    "[aout]",
    "-t",
    duration.toFixed(3),
    ...x264Args(job.outputPath)
  );
  await convert.runFfmpeg(args, progressFromFfmpeg(job, duration));
  const outProbe = convert.probeMedia(job.outputPath);
  finishJob(job, outProbe);
  await convert.makeThumbnail(job);
}

async function runEdit(job) {
  const opts = job.options;
  const probe = convert.probeMedia(job.inputPath);
  const start = opts.startSec || 0;
  const end = opts.endSec || probe.durationSec || start + 0.2;
  const clipDur = Math.max(0.12, end - start);
  const speed = opts.speed || 1;
  const outDur = clipDur / speed;
  const size = targetSize(opts.aspect, job.quality, probe.width, probe.height);
  const parts = [];
  parts.push(`[0:v]trim=start=${start.toFixed(3)}:end=${end.toFixed(3)},setpts=PTS-STARTPTS[v0]`);
  let current = "v0";
  if (job.style && job.style !== "none") {
    const graph = convert
      .buildFiltergraph(job.style, job.quality, job.settings || {})
      .replace("[0:v]", `[${current}]`)
      .replace("[vout]", "[vstyle]");
    parts.push(graph);
    current = "vstyle";
  }
  if (opts.aspect === "original") {
    parts.push(`[${current}]${aspectFilter("original", size.width, size.height)}[vaspect]`);
  } else {
    parts.push(`[${current}]${aspectFilter(opts.aspect, size.width, size.height)}[vaspect]`);
  }
  current = "vaspect";
  if (Math.abs(speed - 1) > 0.001) {
    parts.push(`[${current}]setpts=PTS/${speed.toFixed(4)}[vspeed]`);
    current = "vspeed";
  }
  const needText = (opts.cues && opts.cues.length) || opts.title;
  if (needText) {
    ensureFont();
    const assPath = path.join(job.dir, "captions.ass");
    const shifted = (opts.cues || []).map((cue) => ({
      startSec: Math.max(0, (cue.startSec - start) / speed),
      endSec: Math.max(0.05, (cue.endSec - start) / speed),
      text: cue.text,
    })).filter((cue) => cue.endSec > cue.startSec && cue.startSec < outDur + 0.05);
    writeAssFile(assPath, {
      width: size.width,
      height: size.height,
      cues: shifted,
      style: {
        size: opts.subtitleSize,
        position: opts.subtitlePosition,
        color: opts.subtitleColor,
        title: opts.title,
        titlePosition: opts.titlePosition,
        titleColor: opts.titleColor,
        durationSec: outDur,
      },
    });
    const filterName = convert.hasFilter("subtitles") ? "subtitles" : "ass";
    parts.push(
      `[${current}]${filterName}=${escapeFilterPath(assPath)}:fontsdir=${escapeFilterPath(FONT_DIR)}[vtext]`
    );
    current = "vtext";
  }
  parts.push(`[${current}]format=yuv420p[vout]`);

  const args = ["-y", "-i", job.inputPath, "-filter_complex"];
  const mute = opts.mute || !opts.hasAudio;
  if (!mute) {
    const audio = [
      `[0:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS`,
      Math.abs(speed - 1) > 0.001 ? atempoChain(speed) : null,
      `volume=${Number(opts.volume).toFixed(3)}`,
      "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[aout]",
    ]
      .filter(Boolean)
      .join(",");
    parts.push(audio);
  }
  args.push(parts.join(";"), "-map", "[vout]");
  if (!mute) args.push("-map", "[aout]");
  else args.push("-an");
  args.push(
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
    "+faststart"
  );
  if (!mute) args.push("-c:a", "aac", "-b:a", "160k");
  args.push(job.outputPath);
  await convert.runFfmpeg(args, progressFromFfmpeg(job, outDur));
  const outProbe = convert.probeMedia(job.outputPath);
  finishJob(job, outProbe);
  await convert.makeThumbnail(job);
}

async function normalizeClip(inputPath, outputPath, { width, height, aspect, hasAudio, durationSec }) {
  const vf =
    aspect === "original"
      ? `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p`
      : aspectFilter(aspect, width, height).replace(/,format=yuv420p$/, ",fps=30,format=yuv420p");
  const args = ["-y", "-i", inputPath];
  if (!hasAudio) {
    args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
  }
  const filter = hasAudio
    ? `[0:v]${vf}[v];[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,aresample=44100[a]`
    : `[0:v]${vf}[v];[1:a]atrim=0:${Math.max(0.12, durationSec || 0.12).toFixed(3)},asetpts=PTS-STARTPTS[a]`;
  args.push(
    "-filter_complex",
    filter,
    "-map",
    "[v]",
    "-map",
    "[a]",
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
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-shortest",
    outputPath
  );
  await convert.runFfmpeg(args);
}

async function runMerge(job) {
  const clips = job.extraPaths;
  const probes = job.options.probes || clips.map((clip) => convert.probeMedia(clip));
  const first = probes[0] || {};
  const size = targetSize(job.options.aspect, job.quality, first.width, first.height);
  const normalized = [];
  for (let i = 0; i < clips.length; i += 1) {
    const dest = path.join(job.dir, `norm${i}.mp4`);
    await normalizeClip(clips[i], dest, {
      width: size.width,
      height: size.height,
      aspect: job.options.aspect,
      hasAudio: Boolean(probes[i] && probes[i].hasAudio),
      durationSec: probes[i] && probes[i].durationSec,
    });
    normalized.push(dest);
    job.progress = Math.round(((i + 1) / (clips.length + 1)) * 80);
  }
  const args = ["-y"];
  normalized.forEach((file) => {
    args.push("-i", file);
  });
  const labels = normalized.map((_, index) => `[${index}:v][${index}:a]`).join("");
  args.push(
    "-filter_complex",
    `${labels}concat=n=${normalized.length}:v=1:a=1[v][a]`,
    "-map",
    "[v]",
    "-map",
    "[a]",
    ...x264Args(job.outputPath)
  );
  await convert.runFfmpeg(args, progressFromFfmpeg(job, job.durationSec));
  const outProbe = convert.probeMedia(job.outputPath);
  finishJob(job, outProbe);
  await convert.makeThumbnail(job);
}

async function runStudioJob(job) {
  if (job.kind === "extract-audio") return runExtract(job);
  if (job.kind === "replace-audio") return runReplace(job);
  if (job.kind === "edit-video") return runEdit(job);
  if (job.kind === "merge") return runMerge(job);
  throw new Error("Bilinmeyen stüdyo işi.");
}

module.exports = {
  FONT_DIR,
  FONT_FILE,
  FONT_BOLD,
  parseSrt,
  sanitizeCues,
  createExtractJob,
  createReplaceJob,
  createEditJob,
  createMergeJob,
  runStudioJob,
  writeAssFile,
};
