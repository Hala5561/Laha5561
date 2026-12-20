const views = [...document.querySelectorAll(".view")];
const themeToggle = document.getElementById("theme-toggle");
const installBtn = document.getElementById("install-btn");
const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const demoBtn = document.getElementById("demo-btn");
const pickFile = document.getElementById("pick-file");
const previewWrap = document.getElementById("preview-wrap");
const originalCanvas = document.getElementById("original-canvas");
const animeCanvas = document.getElementById("anime-canvas");
const sourceVideo = document.getElementById("source-video");
const demoCanvas = document.getElementById("demo-canvas");
const compareSlider = document.getElementById("compare-slider");
const compareHandle = document.getElementById("compare-handle");
const convertBtn = document.getElementById("convert-btn");
const cancelBtn = document.getElementById("cancel-btn");
const pngBtn = document.getElementById("png-btn");
const saveHistoryBtn = document.getElementById("save-history-btn");
const progressWrap = document.getElementById("progress-wrap");
const progressBar = document.getElementById("progress-bar");
const progressLabel = document.getElementById("progress-label");
const resultWrap = document.getElementById("result-wrap");
const resultVideo = document.getElementById("result-video");
const downloadVideo = document.getElementById("download-video");
const statusLine = document.getElementById("status-line");
const enginePill = document.getElementById("engine-pill");
const presetForm = document.getElementById("preset-form");
const presetName = document.getElementById("preset-name");
const presetList = document.getElementById("preset-list");
const historyList = document.getElementById("history-list");
const resolutionSelect = document.getElementById("resolution");
const exportHud = document.getElementById("export-hud");
const hudBadge = document.getElementById("hud-badge");
const hudFps = document.getElementById("hud-fps");
const hudPct = document.getElementById("hud-pct");
const hudTime = document.getElementById("hud-time");
const previewFps = document.getElementById("preview-fps");

const SETTINGS_KEYS = ["lineStrength", "saturation", "smoothing", "celLevels", "brightness", "contrast"];
const VALUE_IDS = {
  lineStrength: "val-line",
  saturation: "val-sat",
  smoothing: "val-smooth",
  celLevels: "val-cel",
  brightness: "val-bright",
  contrast: "val-contrast",
};

const engine = new AnimeEngine(animeCanvas);
const originalCtx = originalCanvas.getContext("2d", { alpha: false, desynchronized: true });
const demoCtx = demoCanvas.getContext("2d", { alpha: false });

let currentStyle = ANIME_DEFAULT_STYLE || "cizgi-sinema";
let sourceKind = null;
let objectUrl = null;
let demoRunning = false;
let demoStart = 0;
let rafId = 0;
let videoFrameId = 0;
let converting = false;
let exportAbort = false;
let lastMeta = { filename: "", duration: 0, width: 0, height: 0 };
let deferredPrompt = null;
let frameTimes = [];
let lastPreviewFps = 0;

const audioGraph = {
  ctx: null,
  source: null,
  video: null,
  speaker: null,
  exportGain: null,
  dest: null,
};

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("as-theme", theme);
}

function initTheme() {
  const saved = localStorage.getItem("as-theme");
  const preferred = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  setTheme(saved || preferred);
}

function showView(name) {
  views.forEach((view) => view.classList.toggle("active", view.id === `view-${name}`));
  document.querySelectorAll(".nav [data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === name);
  });
  if (name === "ayarlar") refreshPresets();
  if (name === "gecmis") refreshHistory();
}

document.querySelectorAll("[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => showView(btn.dataset.view));
});

themeToggle.addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "İstek başarısız");
  return data;
}

function currentSettings() {
  const settings = {};
  SETTINGS_KEYS.forEach((key) => {
    settings[key] = Number(document.getElementById(key).value);
  });
  return settings;
}

function applySettings(settings) {
  SETTINGS_KEYS.forEach((key) => {
    if (settings[key] == null) return;
    const input = document.getElementById(key);
    input.value = settings[key];
    document.getElementById(VALUE_IDS[key]).textContent = String(settings[key]);
  });
}

function applyStyle(styleId) {
  const preset = ANIME_STYLES[styleId];
  if (!preset) return;
  currentStyle = styleId;
  applySettings(preset);
  document.querySelectorAll(".style-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.style === styleId);
  });
}

document.querySelectorAll(".style-btn").forEach((btn) => {
  btn.addEventListener("click", () => applyStyle(btn.dataset.style));
});

SETTINGS_KEYS.forEach((key) => {
  document.getElementById(key).addEventListener("input", (event) => {
    document.getElementById(VALUE_IDS[key]).textContent = event.target.value;
    if (!converting) renderFrame();
  });
});

function setCompare(value) {
  const pct = Math.min(100, Math.max(0, Number(value)));
  animeCanvas.style.clipPath = `inset(0 0 0 ${pct}%)`;
  compareHandle.style.left = `${pct}%`;
}

compareSlider.addEventListener("input", () => setCompare(compareSlider.value));

function even(value) {
  return AnimeSize.even(value);
}

function currentRawSize() {
  const source = currentSource();
  if (!source) return { width: lastMeta.width || 1280, height: lastMeta.height || 720 };
  return {
    width: source.videoWidth || source.naturalWidth || source.width || lastMeta.width,
    height: source.videoHeight || source.naturalHeight || source.height || lastMeta.height,
  };
}

function activeSize() {
  const raw = currentRawSize();
  if (converting) return AnimeSize.exportSize(raw.width, raw.height, resolutionSelect.value);
  return AnimeSize.previewSize(raw.width, raw.height);
}

function drawDemoFrame(time) {
  const w = 1280;
  const h = 720;
  if (demoCanvas.width !== w || demoCanvas.height !== h) {
    demoCanvas.width = w;
    demoCanvas.height = h;
  }
  const t = time / 1000;
  const sky = demoCtx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#79c4ff");
  sky.addColorStop(0.55, "#f7c6de");
  sky.addColorStop(1, "#ffe6b0");
  demoCtx.fillStyle = sky;
  demoCtx.fillRect(0, 0, w, h);

  demoCtx.fillStyle = "#ffe08a";
  demoCtx.beginPath();
  demoCtx.arc(980, 140, 72, 0, Math.PI * 2);
  demoCtx.fill();

  demoCtx.fillStyle = "rgba(255,255,255,0.85)";
  for (let i = 0; i < 5; i += 1) {
    const x = ((t * 36 + i * 260) % (w + 180)) - 90;
    const y = 90 + i * 22;
    demoCtx.beginPath();
    demoCtx.ellipse(x, y, 90, 30, 0, 0, Math.PI * 2);
    demoCtx.ellipse(x + 50, y + 8, 64, 24, 0, 0, Math.PI * 2);
    demoCtx.fill();
  }

  demoCtx.fillStyle = "#7dcf8a";
  demoCtx.beginPath();
  demoCtx.moveTo(0, 450);
  demoCtx.quadraticCurveTo(240, 330, 480, 450);
  demoCtx.quadraticCurveTo(760, 330, 1020, 460);
  demoCtx.lineTo(w, 470);
  demoCtx.lineTo(w, h);
  demoCtx.lineTo(0, h);
  demoCtx.fill();

  demoCtx.fillStyle = "#4f8f62";
  demoCtx.fillRect(0, 530, w, 190);

  for (let i = 0; i < 7; i += 1) {
    const x = 80 + i * 170;
    demoCtx.fillStyle = i % 2 ? "#d96b7c" : "#6d7cff";
    demoCtx.fillRect(x, 330 - (i % 3) * 28, 86, 210 + (i % 3) * 28);
    demoCtx.fillStyle = "#ffe9a8";
    for (let wy = 0; wy < 4; wy += 1) {
      for (let wx = 0; wx < 2; wx += 1) {
        demoCtx.fillRect(x + 14 + wx * 32, 350 + wy * 34, 16, 18);
      }
    }
  }

  const walk = 220 + ((t * 90) % 720);
  demoCtx.fillStyle = "#2b2144";
  demoCtx.beginPath();
  demoCtx.arc(walk, 522, 20, 0, Math.PI * 2);
  demoCtx.fill();
  demoCtx.fillRect(walk - 12, 542, 24, 46);
  demoCtx.fillRect(walk - 22, 554, 12, 10);
  demoCtx.fillRect(walk + 10, 554, 12, 10);
  demoCtx.fillStyle = "#ff6b9d";
  demoCtx.fillRect(walk - 14, 542, 28, 20);

  demoCtx.fillStyle = "#2f6d45";
  demoCtx.beginPath();
  demoCtx.moveTo(1140, 530);
  demoCtx.lineTo(1190, 400);
  demoCtx.lineTo(1240, 530);
  demoCtx.fill();
  demoCtx.fillStyle = "#6b4226";
  demoCtx.fillRect(1182, 530, 18, 46);

  demoCtx.strokeStyle = "#243044";
  demoCtx.lineWidth = 2;
  for (let i = 0; i < 4; i += 1) {
    const bx = 160 + i * 110 + Math.sin(t + i) * 24;
    const by = 190 + Math.cos(t * 1.4 + i) * 14;
    demoCtx.beginPath();
    demoCtx.moveTo(bx, by);
    demoCtx.quadraticCurveTo(bx + 12, by - 10, bx + 24, by);
    demoCtx.stroke();
  }
}

function currentSource() {
  if (sourceKind === "demo") return demoCanvas;
  if (sourceKind === "video") return sourceVideo;
  if (sourceKind === "image") return window.__animeImage;
  return null;
}

function noteFrame() {
  const now = performance.now();
  frameTimes.push(now);
  while (frameTimes.length && now - frameTimes[0] > 1000) frameTimes.shift();
  lastPreviewFps = frameTimes.length;
  if (previewFps) previewFps.textContent = `${lastPreviewFps} FPS`;
}

function renderFrame() {
  const source = currentSource();
  if (!source) return;
  if (sourceKind === "demo") drawDemoFrame(performance.now() - demoStart);
  const rawW = source.videoWidth || source.naturalWidth || source.width;
  const rawH = source.videoHeight || source.naturalHeight || source.height;
  if (!rawW || !rawH) return;
  const size = activeSize();
  if (originalCanvas.width !== size.width || originalCanvas.height !== size.height) {
    originalCanvas.width = size.width;
    originalCanvas.height = size.height;
  }
  originalCtx.drawImage(source, 0, 0, size.width, size.height);
  engine.render(source, currentSettings(), currentStyle, size.width, size.height);
  lastMeta.width = rawW;
  lastMeta.height = rawH;
  noteFrame();
}

function stopLoop() {
  cancelAnimationFrame(rafId);
  rafId = 0;
  if (videoFrameId && sourceVideo.cancelVideoFrameCallback) {
    sourceVideo.cancelVideoFrameCallback(videoFrameId);
  }
  videoFrameId = 0;
}

function scheduleLoop() {
  if (!sourceKind) return;
  if (sourceKind === "video" && typeof sourceVideo.requestVideoFrameCallback === "function") {
    videoFrameId = sourceVideo.requestVideoFrameCallback(() => {
      renderFrame();
      scheduleLoop();
    });
    return;
  }
  rafId = requestAnimationFrame(() => {
    renderFrame();
    scheduleLoop();
  });
}

function startLoop() {
  stopLoop();
  previewWrap.hidden = false;
  convertBtn.disabled = sourceKind === "image";
  pngBtn.disabled = false;
  saveHistoryBtn.disabled = false;
  enginePill.textContent = engine.hardwareAccelerated
    ? `Motor: ${engine.backendLabel} · Çizgi Sinema HD hattı`
    : "Motor: hafif CPU yedek hattı";
  renderFrame();
  scheduleLoop();
}

function stopMedia() {
  demoRunning = false;
  stopLoop();
  sourceVideo.pause();
  sourceVideo.removeAttribute("src");
  sourceVideo.load();
  engine.reset();
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
}

function startDemo() {
  stopMedia();
  sourceKind = "demo";
  demoRunning = true;
  demoStart = performance.now();
  lastMeta = { filename: "ornek-sahne.webm", duration: 6, width: 1280, height: 720 };
  statusLine.textContent = "Örnek sahne hazır. Çizgi Sinema HD ve Önce / Sonra kaydırıcısını deneyin.";
  startLoop();
}

function loadImage(file) {
  stopMedia();
  const img = new Image();
  objectUrl = URL.createObjectURL(file);
  img.onload = () => {
    window.__animeImage = img;
    sourceKind = "image";
    lastMeta = { filename: file.name, duration: 0, width: img.naturalWidth, height: img.naturalHeight };
    statusLine.textContent = "Fotoğraf yüklendi. Stili seçip PNG indirebilirsiniz.";
    startLoop();
  };
  img.onerror = () => {
    statusLine.textContent = "Fotoğraf açılamadı.";
  };
  img.src = objectUrl;
}

function loadVideo(file) {
  stopMedia();
  objectUrl = URL.createObjectURL(file);
  sourceVideo.src = objectUrl;
  sourceVideo.onloadeddata = () => {
    sourceKind = "video";
    lastMeta = {
      filename: file.name,
      duration: Number(sourceVideo.duration) || 0,
      width: sourceVideo.videoWidth,
      height: sourceVideo.videoHeight,
    };
    sourceVideo.muted = true;
    sourceVideo.loop = true;
    sourceVideo.play().catch(() => {});
    statusLine.textContent = "Video yüklendi. GPU hattı kareleri oynatmayla kilitli işliyor.";
    startLoop();
  };
  sourceVideo.onerror = () => {
    statusLine.textContent = "Video açılamadı. MP4, WebM veya MOV deneyin.";
  };
}

function handleFile(file) {
  if (!file) return;
  const name = file.name.toLowerCase();
  if (file.type.startsWith("image/") || /\.(jpe?g|png|webp)$/.test(name)) loadImage(file);
  else loadVideo(file);
}

pickFile.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => handleFile(fileInput.files[0]));
demoBtn.addEventListener("click", startDemo);
dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.classList.add("drag");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag"));
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.classList.remove("drag");
  handleFile(event.dataTransfer.files[0]);
});

function pickMime() {
  const types = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1.4D401E,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return types.find((type) => window.MediaRecorder && MediaRecorder.isTypeSupported(type)) || "";
}

function bitrateFor(mode, width, height) {
  const pixels = width * height;
  if (mode === "fullhd" || pixels >= 1920 * 1000) return 12_000_000;
  if (mode === "hd" || pixels >= 1280 * 700) return 8_000_000;
  return Math.max(6_000_000, Math.round(pixels * 8));
}

function ensureAudioGraph(video) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !video) return null;
  try {
    audioGraph.ctx = audioGraph.ctx || new AC();
    if (audioGraph.ctx.state === "suspended") audioGraph.ctx.resume().catch(() => {});
    if (audioGraph.video !== video) {
      audioGraph.source = null;
      audioGraph.video = video;
    }
    if (!audioGraph.source) {
      audioGraph.source = audioGraph.ctx.createMediaElementSource(video);
      audioGraph.speaker = audioGraph.ctx.createGain();
      audioGraph.exportGain = audioGraph.ctx.createGain();
      audioGraph.speaker.gain.value = 0;
      audioGraph.exportGain.gain.value = 1;
      audioGraph.source.connect(audioGraph.speaker);
      audioGraph.speaker.connect(audioGraph.ctx.destination);
      audioGraph.source.connect(audioGraph.exportGain);
    }
    return audioGraph;
  } catch {
    return audioGraph.source ? audioGraph : null;
  }
}

function attachAudio(video, canvasStream) {
  const tracks = [...canvasStream.getVideoTracks()];
  const graph = ensureAudioGraph(video);
  if (graph && graph.source && graph.exportGain) {
    try {
      if (graph.dest) {
        try {
          graph.exportGain.disconnect(graph.dest);
        } catch {
          // already disconnected
        }
      }
      graph.dest = graph.ctx.createMediaStreamDestination();
      graph.exportGain.connect(graph.dest);
      graph.dest.stream.getAudioTracks().forEach((track) => tracks.push(track));
      return new MediaStream(tracks);
    } catch {
      // güvenli yedek
    }
  }
  try {
    const captured = video && (video.captureStream || video.mozCaptureStream);
    if (captured) {
      captured.call(video).getAudioTracks().forEach((track) => tracks.push(track));
    }
  } catch {
    // sessiz video
  }
  return new MediaStream(tracks);
}

function formatClock(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function setProgress(ratio, extras) {
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  progressBar.style.width = `${pct}%`;
  progressLabel.textContent = `%${pct}`;
  if (hudPct) hudPct.textContent = `%${pct}`;
  if (extras && hudTime) hudTime.textContent = extras;
}

function updateHud() {
  if (!exportHud) return;
  hudBadge.textContent = engine.backendLabel;
  hudFps.textContent = `${lastPreviewFps} FPS`;
}

async function convertFull() {
  if (converting || !sourceKind || sourceKind === "image") return;
  exportAbort = false;
  converting = true;
  convertBtn.disabled = true;
  cancelBtn.hidden = false;
  progressWrap.hidden = false;
  exportHud.hidden = false;
  resultWrap.hidden = true;
  resolutionSelect.disabled = true;
  setProgress(0, "0:00 / --:--");
  updateHud();
  statusLine.textContent = "HD Çizgi Sinema dönüştürmesi başladı…";

  const mime = pickMime();
  const fps = 30;
  const raw = currentRawSize();
  const size = AnimeSize.exportSize(raw.width, raw.height, resolutionSelect.value);
  engine.resize(size.width, size.height, true);
  animeCanvas.width = size.width;
  animeCanvas.height = size.height;
  originalCanvas.width = size.width;
  originalCanvas.height = size.height;

  const streamCanvas = animeCanvas.captureStream(fps);
  let recordStream = streamCanvas;
  let duration = 6;

  if (sourceKind === "video") {
    sourceVideo.pause();
    sourceVideo.loop = false;
    sourceVideo.currentTime = 0;
    sourceVideo.muted = false;
    duration = Math.max(0.4, sourceVideo.duration || lastMeta.duration || 1);
    recordStream = attachAudio(sourceVideo, streamCanvas);
    await sourceVideo.play().catch(() => {
      sourceVideo.muted = true;
      return sourceVideo.play();
    });
  } else if (sourceKind === "demo") {
    demoStart = performance.now();
    duration = 6;
  }

  const chunks = [];
  const recorderOptions = {
    videoBitsPerSecond: bitrateFor(resolutionSelect.value, size.width, size.height),
    audioBitsPerSecond: 160_000,
  };
  if (mime) recorderOptions.mimeType = mime;
  const recorder = new MediaRecorder(recordStream, recorderOptions);
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  };

  const done = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = () => reject(new Error("Kayıt başarısız"));
  });

  recorder.start(200);
  const started = performance.now();
  await new Promise((resolve) => {
    const tick = () => {
      if (exportAbort) {
        resolve();
        return;
      }
      const elapsed = sourceKind === "video" ? sourceVideo.currentTime : (performance.now() - started) / 1000;
      const remain = Math.max(0, duration - elapsed);
      setProgress(elapsed / duration, `${formatClock(elapsed)} / kalan ${formatClock(remain)}`);
      updateHud();
      const finished = sourceKind === "video" ? sourceVideo.ended || elapsed >= duration - 0.05 : elapsed >= duration;
      if (finished) resolve();
      else requestAnimationFrame(tick);
    };
    tick();
  });

  if (recorder.state !== "inactive") recorder.stop();
  await done;
  streamCanvas.getTracks().forEach((track) => track.stop());
  if (recordStream !== streamCanvas) {
    recordStream.getTracks().forEach((track) => {
      if (track.kind === "video") track.stop();
    });
  }
  if (sourceKind === "video") sourceVideo.pause();

  const cancelled = exportAbort;
  converting = false;
  exportAbort = false;
  cancelBtn.hidden = true;
  exportHud.hidden = true;
  resolutionSelect.disabled = false;
  convertBtn.disabled = sourceKind === "image" || !sourceKind;

  if (cancelled) {
    progressWrap.hidden = true;
    statusLine.textContent = "Dönüştürme iptal edildi.";
    if (sourceKind === "video") {
      sourceVideo.muted = true;
      sourceVideo.loop = true;
      sourceVideo.play().catch(() => {});
    }
    return;
  }

  const blob = new Blob(chunks, { type: recorder.mimeType || mime || "video/webm" });
  const url = URL.createObjectURL(blob);
  resultVideo.src = url;
  downloadVideo.href = url;
  downloadVideo.download = blob.type.includes("mp4") ? "animestudyo-hd.mp4" : "animestudyo-hd.webm";
  resultWrap.hidden = false;
  setProgress(1, `${formatClock(duration)} / kalan 0:00`);
  statusLine.textContent = `Dönüştürme tamamlandı (${even(size.width)}×${even(size.height)}). Videoyu önizleyip indirebilirsiniz.`;
  if (sourceKind === "video") {
    sourceVideo.muted = true;
    sourceVideo.loop = true;
    sourceVideo.play().catch(() => {});
  }
}

convertBtn.addEventListener("click", () => {
  convertFull().catch((error) => {
    converting = false;
    exportAbort = false;
    cancelBtn.hidden = true;
    exportHud.hidden = true;
    resolutionSelect.disabled = false;
    convertBtn.disabled = sourceKind === "image" || !sourceKind;
    statusLine.textContent = error.message || "Dönüştürme başarısız.";
  });
});

cancelBtn.addEventListener("click", () => {
  exportAbort = true;
  cancelBtn.hidden = true;
  exportHud.hidden = true;
  statusLine.textContent = "İptal isteniyor…";
});

pngBtn.addEventListener("click", () => {
  const link = document.createElement("a");
  link.download = "animestudyo-kare.png";
  link.href = animeCanvas.toDataURL("image/png");
  link.click();
});

function thumbnailDataUrl() {
  const thumb = document.createElement("canvas");
  const scale = Math.min(1, 240 / Math.max(animeCanvas.width, 1));
  thumb.width = Math.max(2, Math.round(animeCanvas.width * scale));
  thumb.height = Math.max(2, Math.round(animeCanvas.height * scale));
  thumb.getContext("2d").drawImage(animeCanvas, 0, 0, thumb.width, thumb.height);
  let quality = 0.72;
  let url = thumb.toDataURL("image/jpeg", quality);
  while (url.length > 180000 && quality > 0.4) {
    quality -= 0.08;
    url = thumb.toDataURL("image/jpeg", quality);
  }
  return url;
}

saveHistoryBtn.addEventListener("click", async () => {
  try {
    await api("/api/conversions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: lastMeta.filename || "donusum",
        style: ANIME_STYLES[currentStyle].name,
        duration: lastMeta.duration,
        width: lastMeta.width,
        height: lastMeta.height,
        settings: currentSettings(),
        thumbnail: thumbnailDataUrl(),
      }),
    });
    statusLine.textContent = "Dönüşüm geçmişe kaydedildi.";
  } catch (error) {
    statusLine.textContent = error.message;
  }
});

function renderEmpty(target, text) {
  target.replaceChildren();
  const p = document.createElement("p");
  p.className = "muted";
  p.textContent = text;
  target.append(p);
}

function styleIdFromSaved(value) {
  return (
    Object.keys(ANIME_STYLES).find((key) => ANIME_STYLES[key].name === value || key === value) ||
    ANIME_DEFAULT_STYLE ||
    "cizgi-sinema"
  );
}

async function refreshPresets() {
  try {
    const data = await api("/api/presets");
    presetList.replaceChildren();
    if (!data.items.length) {
      renderEmpty(presetList, "Henüz kayıtlı ön ayar yok.");
      return;
    }
    data.items.forEach((item) => {
      const article = document.createElement("article");
      const title = document.createElement("strong");
      title.textContent = item.name;
      const meta = document.createElement("p");
      meta.className = "muted";
      meta.textContent = `${item.style} · ${new Date(item.createdAt).toLocaleString("tr-TR")}`;
      const row = document.createElement("div");
      row.className = "row wrap";
      const load = document.createElement("button");
      load.type = "button";
      load.className = "btn";
      load.textContent = "Yükle";
      load.addEventListener("click", () => {
        const styleId = styleIdFromSaved(item.style);
        currentStyle = styleId;
        applySettings(item.settings || {});
        document.querySelectorAll(".style-btn").forEach((btn) => {
          btn.classList.toggle("active", btn.dataset.style === styleId);
        });
        showView("donustur");
      });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn ghost";
      del.textContent = "Sil";
      del.addEventListener("click", async () => {
        await api(`/api/presets/${item.id}`, { method: "DELETE" });
        refreshPresets();
      });
      row.append(load, del);
      article.append(title, meta, row);
      presetList.append(article);
    });
  } catch (error) {
    renderEmpty(presetList, error.message);
  }
}

async function refreshHistory() {
  try {
    const data = await api("/api/conversions");
    historyList.replaceChildren();
    if (!data.items.length) {
      renderEmpty(historyList, "Henüz dönüşüm kaydı yok.");
      return;
    }
    data.items.forEach((item) => {
      const article = document.createElement("article");
      if (item.thumbnail) {
        const img = document.createElement("img");
        img.src = item.thumbnail;
        img.alt = item.filename;
        article.append(img);
      }
      const title = document.createElement("strong");
      title.textContent = item.filename;
      const meta = document.createElement("p");
      meta.className = "muted";
      const res = item.width && item.height ? `${item.width}×${item.height}` : "çözünürlük yok";
      meta.textContent = `${item.style} · ${res} · ${item.duration || 0} sn · ${new Date(item.createdAt).toLocaleString("tr-TR")}`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn ghost";
      del.textContent = "Sil";
      del.addEventListener("click", async () => {
        await api(`/api/conversions/${item.id}`, { method: "DELETE" });
        refreshHistory();
      });
      article.append(title, meta, del);
      historyList.append(article);
    });
  } catch (error) {
    renderEmpty(historyList, error.message);
  }
}

presetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("/api/presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: presetName.value,
        style: currentStyle,
        settings: currentSettings(),
      }),
    });
    presetName.value = "";
    statusLine.textContent = "Ön ayar kaydedildi.";
    refreshPresets();
  } catch (error) {
    statusLine.textContent = error.message;
  }
});

async function refreshHealth() {
  try {
    const health = await api("/api/health");
    document.getElementById("storage-pill").textContent = health.storage;
  } catch {
    document.getElementById("storage-pill").textContent = "Bağlantı yok";
  }
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;
});

installBtn.addEventListener("click", async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    return;
  }
  statusLine.textContent = "Tarayıcı menüsünden “Uygulamayı yükle” veya “Ana ekrana ekle” seçeneğini kullanın.";
  showView("donustur");
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

initTheme();
applyStyle(ANIME_DEFAULT_STYLE || "cizgi-sinema");
setCompare(50);
refreshHealth();
refreshPresets();
