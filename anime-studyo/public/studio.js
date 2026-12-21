(() => {
  const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;
  const bridge = window.AnimeStudioBridge || {};
  let sharedFile = null;
  let sharedUrl = null;
  let cues = [];
  let mergeItems = [];
  let speechRec = null;
  let speechMode = null;
  let cueStartedAt = 0;
  let pollTimers = {};

  const $ = (id) => document.getElementById(id);

  function setStatus(id, text) {
    const el = $(id);
    if (el) el.textContent = text || "";
  }

  function formatStamp(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
  }

  function srtStamp(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = Math.floor(total % 60);
    const ms = Math.round((total - Math.floor(total)) * 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
  }

  function parseClock(value) {
    const raw = String(value || "").trim().replace(",", ".");
    if (!raw) return 0;
    if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
    const parts = raw.split(":");
    if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
    if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
    return 0;
  }

  function parseSrt(text) {
    return String(text || "")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n\r?\n/)
      .map((block) => {
        const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const timeLine = lines.find((line) => line.includes("-->"));
        if (!timeLine) return null;
        const [startRaw, endRaw] = timeLine.split("-->").map((part) => part.trim().split(" ")[0]);
        const textLines = lines.filter((line) => line !== timeLine && !/^\d+$/.test(line));
        const cueText = textLines.join(" ").trim();
        if (!cueText) return null;
        return { startSec: parseClock(startRaw), endSec: parseClock(endRaw), text: cueText };
      })
      .filter((cue) => cue && cue.endSec > cue.startSec);
  }

  function cuesToSrt() {
    return cues
      .map((cue, index) => `${index + 1}\n${srtStamp(cue.startSec)} --> ${srtStamp(cue.endSec)}\n${cue.text}`)
      .join("\n\n");
  }

  function cuesToPlain() {
    return cues.map((cue) => cue.text).join("\n");
  }

  function currentSharedFile() {
    return sharedFile || (bridge.getFile && bridge.getFile()) || null;
  }

  function syncStudioPlayers() {
    if (!sharedUrl) return;
    const active = document.querySelector(".view.active")?.id;
    const map = {
      "view-ses": "ses-preview",
      "view-altyazi": "sub-video",
      "view-duzenleyici": "edit-preview",
    };
    const id = map[active];
    if (!id || !$(id)) return;
    const video = $(id);
    if (video.src !== sharedUrl) video.src = sharedUrl;
    video.hidden = false;
  }

  function revokeSharedUrl() {
    if (sharedUrl) {
      URL.revokeObjectURL(sharedUrl);
      sharedUrl = null;
    }
  }

  function applySharedFile(file, announce) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatus("extract-status", "Dosya 150 MB sınırını aşıyor.");
      return;
    }
    sharedFile = file;
    revokeSharedUrl();
    sharedUrl = URL.createObjectURL(file);
    const label = `Yüklü video: ${file.name}`;
    ["ses-shared", "sub-shared", "edit-shared"].forEach((id) => {
      if ($(id)) $(id).textContent = label;
    });
    ["ses-preview", "sub-video", "edit-preview"].forEach((id) => {
      const video = $(id);
      if (!video) return;
      video.hidden = false;
    });
    syncStudioPlayers();
    const probe = $("edit-preview") || $("sub-video");
    if (probe) {
      probe.onloadedmetadata = () => {
        const duration = Number(probe.duration) || 0;
        if ($("edit-duration")) $("edit-duration").textContent = `Süre: ${duration.toFixed(1)} sn`;
        if ($("edit-end") && duration) $("edit-end").value = duration.toFixed(1);
      };
    }
    if (announce && bridge.setSharedFile && bridge.getFile && bridge.getFile() !== file) {
      bridge.setSharedFile(file);
    }
  }

  function bindPicker(buttonId, inputId) {
    const button = $(buttonId);
    const input = $(inputId);
    if (!button || !input) return;
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      if (input.files && input.files[0]) applySharedFile(input.files[0], true);
    });
  }

  async function pollJob(jobId, onProgress) {
    const deadline = Date.now() + 12 * 60 * 1000;
    while (Date.now() < deadline) {
      const response = await fetch(`/api/convert-jobs/${jobId}`);
      const job = await response.json();
      if (!response.ok) throw new Error(job.error || "İş durumu okunamadı.");
      if (typeof onProgress === "function") onProgress(job);
      if (job.status === "done") return job;
      if (job.status === "error") throw new Error(job.error || "Stüdyo işi başarısız.");
      await new Promise((resolve) => {
        pollTimers[jobId] = window.setTimeout(resolve, 400);
      });
    }
    throw new Error("İşlem zaman aşımına uğradı. Daha kısa bir video deneyin.");
  }

  function setBar(prefix, job) {
    const wrap = $(`${prefix}-progress`);
    const bar = $(`${prefix}-bar`);
    const label = $(`${prefix}-label`);
    if (wrap) wrap.hidden = false;
    const pct = Math.max(0, Math.min(100, Number(job && job.progress) || 0));
    if (bar) bar.style.width = `${pct}%`;
    if (label) {
      label.textContent =
        job && job.status === "queued"
          ? `Sırada${job.queuePosition ? ` (${job.queuePosition})` : ""}`
          : `%${pct}`;
    }
  }

  async function postJob(url, form, prefix) {
    setBar(prefix, { progress: 1, status: "queued" });
    const response = await fetch(url, { method: "POST", body: form });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.jobId) throw new Error(data.error || "İş başlatılamadı.");
    return pollJob(data.jobId, (job) => setBar(prefix, job));
  }

  function showDownload(linkId, url, filename) {
    const link = $(linkId);
    if (!link) return;
    link.hidden = false;
    link.href = url;
    link.download = filename || "";
  }

  async function shareBlob(url, filename, mime, text) {
    const response = await fetch(url);
    const blob = await response.blob();
    const file = new File([blob], filename, { type: mime || blob.type });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename, text: text || filename });
      return;
    }
    if (navigator.share) {
      await navigator.share({ title: filename, text: text || filename, url: location.origin + url });
      return;
    }
    throw new Error("Bu tarayıcı paylaşımı desteklemiyor. İndir düğmesini kullanın.");
  }

  function renderCues() {
    const list = $("cue-list");
    if (!list) return;
    list.replaceChildren();
    if (!cues.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Henüz alt yazı satırı yok.";
      list.append(empty);
      return;
    }
    cues.forEach((cue, index) => {
      const row = document.createElement("div");
      row.className = "cue-item";
      const start = document.createElement("input");
      start.type = "text";
      start.value = formatStamp(cue.startSec);
      start.setAttribute("aria-label", "Başlangıç");
      const end = document.createElement("input");
      end.type = "text";
      end.value = formatStamp(cue.endSec);
      end.setAttribute("aria-label", "Bitiş");
      const text = document.createElement("input");
      text.type = "text";
      text.value = cue.text;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn ghost";
      del.textContent = "Sil";
      const sync = () => {
        cue.startSec = parseClock(start.value);
        cue.endSec = Math.max(cue.startSec + 0.1, parseClock(end.value));
        cue.text = text.value.trim();
        updateOverlay();
      };
      start.addEventListener("change", sync);
      end.addEventListener("change", sync);
      text.addEventListener("input", sync);
      del.addEventListener("click", () => {
        cues.splice(index, 1);
        renderCues();
        updateOverlay();
      });
      row.append(start, end, text, del);
      list.append(row);
    });
  }

  function updateOverlay() {
    const overlay = $("sub-overlay");
    const video = $("sub-video");
    if (!overlay || !video) return;
    overlay.className = `sub-overlay pos-${$("sub-position").value} color-${$("sub-color").value}`;
    overlay.style.fontSize = `${$("sub-size").value}px`;
    const now = Number(video.currentTime) || 0;
    const active = cues.find((cue) => now >= cue.startSec && now <= cue.endSec);
    overlay.hidden = !active;
    overlay.textContent = active ? active.text : "";
  }

  function speechSupported() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function stopSpeech() {
    if (speechRec) {
      try {
        speechRec.stop();
      } catch {
        // already stopped
      }
    }
    speechRec = null;
    speechMode = null;
    if ($("speech-stop-btn")) $("speech-stop-btn").hidden = true;
  }

  function startSpeech(mode) {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Rec) {
      setStatus(
        "speech-status",
        "Bu tarayıcı Web Speech API desteklemiyor. Chrome veya Edge kullanın, ya da SRT yapıştırarak devam edin."
      );
      return;
    }
    stopSpeech();
    const rec = new Rec();
    rec.lang = $("speech-lang").value || "tr-TR";
    rec.continuous = true;
    rec.interimResults = true;
    speechRec = rec;
    speechMode = mode;
    cueStartedAt = mode === "video" && $("sub-video") ? $("sub-video").currentTime : 0;
    rec.onresult = (event) => {
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
      }
      finalText = finalText.trim();
      if (!finalText) return;
      const end = mode === "video" && $("sub-video") ? $("sub-video").currentTime : cueStartedAt + Math.max(1.2, finalText.split(" ").length * 0.35);
      cues.push({
        startSec: Math.max(0, cueStartedAt),
        endSec: Math.max(cueStartedAt + 0.4, end),
        text: finalText,
      });
      cueStartedAt = end;
      renderCues();
      updateOverlay();
    };
    rec.onerror = (event) => {
      setStatus("speech-status", `Konuşma tanıma durdu: ${event.error || "bilinmeyen hata"}`);
    };
    rec.onend = () => {
      if (speechRec === rec && speechMode) {
        try {
          rec.start();
        } catch {
          stopSpeech();
        }
      }
    };
    try {
      rec.start();
      $("speech-stop-btn").hidden = false;
      setStatus("speech-status", mode === "video" ? "Video oynuyor, konuşma satırları yakalanıyor…" : "Mikrofona konuşun…");
      if (mode === "video" && $("sub-video")) $("sub-video").play().catch(() => {});
    } catch (error) {
      setStatus("speech-status", error.message || "Konuşma tanıma başlatılamadı.");
    }
  }

  function renderMergeList() {
    const list = $("merge-list");
    if (!list) return;
    list.replaceChildren();
    mergeItems.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "merge-item";
      const name = document.createElement("strong");
      name.textContent = `${index + 1}. ${item.file.name}`;
      const up = document.createElement("button");
      up.type = "button";
      up.className = "btn ghost";
      up.textContent = "Yukarı";
      up.disabled = index === 0;
      up.addEventListener("click", () => {
        [mergeItems[index - 1], mergeItems[index]] = [mergeItems[index], mergeItems[index - 1]];
        renderMergeList();
      });
      const down = document.createElement("button");
      down.type = "button";
      down.className = "btn ghost";
      down.textContent = "Aşağı";
      down.disabled = index === mergeItems.length - 1;
      down.addEventListener("click", () => {
        [mergeItems[index + 1], mergeItems[index]] = [mergeItems[index], mergeItems[index + 1]];
        renderMergeList();
      });
      row.append(name, up, down);
      list.append(row);
    });
  }

  bindPicker("ses-pick", "ses-file");
  bindPicker("sub-pick", "sub-file");
  bindPicker("edit-pick", "edit-file");

  window.addEventListener("anime-file", (event) => {
    if (event.detail && event.detail.file) applySharedFile(event.detail.file, false);
  });

  window.addEventListener("anime-view", () => {
    const file = currentSharedFile();
    if (file && !sharedFile) applySharedFile(file, false);
    syncStudioPlayers();
    updateOverlay();
  });

  if ($("orig-vol")) {
    $("orig-vol").addEventListener("input", () => {
      $("orig-vol-val").textContent = `${$("orig-vol").value}%`;
    });
  }
  if ($("added-vol")) {
    $("added-vol").addEventListener("input", () => {
      $("added-vol-val").textContent = `${$("added-vol").value}%`;
    });
  }
  if ($("edit-vol")) {
    $("edit-vol").addEventListener("input", () => {
      $("edit-vol-val").textContent = `${$("edit-vol").value}%`;
    });
  }
  if ($("sub-size")) {
    $("sub-size").addEventListener("input", () => {
      $("sub-size-val").textContent = $("sub-size").value;
      updateOverlay();
    });
  }
  ["sub-position", "sub-color"].forEach((id) => {
    if ($(id)) $(id).addEventListener("change", updateOverlay);
  });
  if ($("sub-video")) {
    $("sub-video").addEventListener("timeupdate", updateOverlay);
  }

  if (!speechSupported()) {
    setStatus(
      "speech-status",
      "Bu tarayıcı Web Speech API (konuşma tanıma) desteklemiyor. Chrome/Edge kullanın veya SRT içe aktarın."
    );
  }

  $("extract-btn")?.addEventListener("click", async () => {
    const file = currentSharedFile();
    if (!file) {
      setStatus("extract-status", "Önce bir video yükleyin.");
      return;
    }
    try {
      setStatus("extract-status", "Ses çıkarılıyor…");
      const form = new FormData();
      form.append("video", file, file.name);
      form.append("format", $("extract-format").value);
      const job = await postJob("/api/studio/extract-audio", form, "extract");
      const url = `${job.downloadUrl}?inline=1`;
      $("extract-player").hidden = false;
      $("extract-player").src = url;
      showDownload("extract-download", job.downloadUrl, job.filename);
      $("extract-share").hidden = false;
      $("extract-share").onclick = () =>
        shareBlob(job.downloadUrl, job.filename, job.mime).catch((error) => setStatus("extract-status", error.message));
      setStatus("extract-status", "Ses hazır. Dinleyebilir, indirebilir veya paylaşabilirsiniz.");
    } catch (error) {
      setStatus("extract-status", error.message);
    }
  });

  $("replace-btn")?.addEventListener("click", async () => {
    const file = currentSharedFile();
    const source = $("replace-source").files && $("replace-source").files[0];
    if (!file) {
      setStatus("replace-status", "Önce ana videoyu yükleyin.");
      return;
    }
    if (!source) {
      setStatus("replace-status", "Eklenecek video veya ses dosyasını seçin.");
      return;
    }
    try {
      setStatus("replace-status", "Ses uygulanıyor…");
      const form = new FormData();
      form.append("video", file, file.name);
      form.append("source", source, source.name);
      form.append("mode", document.querySelector('input[name="replace-mode"]:checked')?.value || "replace");
      form.append("originalVolume", String(Number($("orig-vol").value) / 100));
      form.append("addedVolume", String(Number($("added-vol").value) / 100));
      form.append("loop", $("replace-loop").checked ? "1" : "0");
      const job = await postJob("/api/studio/replace-audio", form, "replace");
      $("replace-result").hidden = false;
      $("replace-result").src = `${job.downloadUrl}?inline=1`;
      showDownload("replace-download", job.downloadUrl, job.filename);
      setStatus("replace-status", "Yeni sesli HD MP4 hazır.");
    } catch (error) {
      setStatus("replace-status", error.message);
    }
  });

  $("speech-video-btn")?.addEventListener("click", () => startSpeech("video"));
  $("speech-mic-btn")?.addEventListener("click", () => startSpeech("mic"));
  $("speech-stop-btn")?.addEventListener("click", () => {
    stopSpeech();
    setStatus("speech-status", "Yakalama durduruldu.");
  });

  $("cue-add")?.addEventListener("click", () => {
    const video = $("sub-video");
    const start = video && Number.isFinite(video.currentTime) ? video.currentTime : cues.length * 2;
    cues.push({ startSec: start, endSec: start + 2.5, text: "Yeni alt yazı" });
    renderCues();
  });

  $("srt-import-btn")?.addEventListener("click", () => $("srt-file").click());
  $("srt-file")?.addEventListener("change", async () => {
    const file = $("srt-file").files && $("srt-file").files[0];
    if (!file) return;
    cues = parseSrt(await file.text());
    renderCues();
    setStatus("sub-status", `${cues.length} satır içe aktarıldı.`);
  });
  $("srt-parse-btn")?.addEventListener("click", () => {
    cues = parseSrt($("srt-paste").value);
    renderCues();
    setStatus("sub-status", `${cues.length} satır yüklendi.`);
  });

  $("sub-copy")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(cuesToPlain() || cuesToSrt());
      setStatus("sub-status", "Alt yazı metni kopyalandı.");
    } catch {
      setStatus("sub-status", "Kopyalama başarısız. Metni elle seçin.");
    }
  });
  $("sub-srt")?.addEventListener("click", () => {
    const blob = new Blob([cuesToSrt() || ""], { type: "application/x-subrip;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "altyazi.srt";
    link.click();
    URL.revokeObjectURL(url);
  });
  $("sub-whatsapp")?.addEventListener("click", () => {
    const text = encodeURIComponent(cuesToPlain() || "Alt yazı");
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener");
  });
  $("sub-share")?.addEventListener("click", async () => {
    const text = cuesToPlain() || cuesToSrt();
    try {
      if (navigator.share) await navigator.share({ title: "Alt yazı", text });
      else {
        await navigator.clipboard.writeText(text);
        setStatus("sub-status", "Paylaşım yok, metin kopyalandı.");
      }
    } catch (error) {
      setStatus("sub-status", error.message || "Paylaşım iptal edildi.");
    }
  });

  async function exportEdited(withSubs) {
    const file = currentSharedFile();
    if (!file) throw new Error("Önce bir video yükleyin.");
    const form = new FormData();
    form.append("video", file, file.name);
    form.append("startSec", withSubs ? "0" : $("edit-start").value || "0");
    if (!withSubs) form.append("endSec", $("edit-end").value || "");
    form.append("speed", withSubs ? "1" : $("edit-speed").value);
    form.append("aspect", withSubs ? "original" : $("edit-aspect").value);
    form.append("quality", withSubs ? "720p" : $("edit-quality").value);
    form.append("mute", !withSubs && $("edit-mute").checked ? "1" : "0");
    form.append("volume", withSubs ? "1" : String(Number($("edit-vol").value) / 100));
    form.append("style", withSubs ? "none" : $("edit-style").value);
    form.append("title", withSubs ? "" : $("edit-title").value || "");
    form.append("titlePosition", $("edit-title-pos") ? $("edit-title-pos").value : "top");
    form.append("titleColor", $("edit-title-color") ? $("edit-title-color").value : "white");
    form.append("subtitles", JSON.stringify(cues));
    form.append("subtitlePosition", $("sub-position").value);
    form.append("subtitleSize", $("sub-size").value);
    form.append("subtitleColor", $("sub-color").value);
    return postJob("/api/studio/edit-video", form, withSubs ? "sub" : "edit");
  }

  $("sub-burn")?.addEventListener("click", async () => {
    try {
      if (!cues.length) throw new Error("Önce alt yazı satırı ekleyin veya SRT yükleyin.");
      setStatus("sub-status", "Alt yazı videoya gömülüyor…");
      const job = await exportEdited(true);
      $("sub-result").hidden = false;
      $("sub-result").src = `${job.downloadUrl}?inline=1`;
      showDownload("sub-download", job.downloadUrl, job.filename);
      setStatus("sub-status", "Altyazılı HD MP4 hazır.");
    } catch (error) {
      setStatus("sub-status", error.message);
    }
  });

  $("edit-export")?.addEventListener("click", async () => {
    try {
      setStatus("edit-status", "Video düzenleniyor…");
      const job = await exportEdited(false);
      $("edit-result").hidden = false;
      $("edit-result").src = `${job.downloadUrl}?inline=1`;
      showDownload("edit-download", job.downloadUrl, job.filename);
      setStatus("edit-status", "Düzenlenen HD MP4 hazır.");
    } catch (error) {
      setStatus("edit-status", error.message);
    }
  });

  $("merge-files")?.addEventListener("change", () => {
    mergeItems = [...($("merge-files").files || [])].slice(0, 5).map((file) => ({ file }));
    renderMergeList();
  });

  $("merge-btn")?.addEventListener("click", async () => {
    try {
      if (mergeItems.length < 2) throw new Error("Birleştirmek için en az 2 video seçin.");
      setStatus("merge-status", "Videolar birleştiriliyor…");
      const form = new FormData();
      mergeItems.forEach((item) => form.append("videos", item.file, item.file.name));
      form.append("aspect", $("merge-aspect").value);
      form.append("quality", $("merge-quality").value);
      const job = await postJob("/api/studio/merge", form, "merge");
      $("merge-result").hidden = false;
      $("merge-result").src = `${job.downloadUrl}?inline=1`;
      showDownload("merge-download", job.downloadUrl, job.filename);
      setStatus("merge-status", "Birleşik HD MP4 hazır.");
    } catch (error) {
      setStatus("merge-status", error.message);
    }
  });

  renderCues();
})();
