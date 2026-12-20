(() => {
  const state = {
    user: null,
    cameras: [],
    events: [],
    publicCameras: [],
    grid: 1,
    selectedId: null,
    players: new Map(),
    deferredInstall: null,
    hdMode: true,
    quality: "1080",
    map: null,
    markers: new Map(),
    userLatLng: null,
    watchCamera: null,
    watchPlayer: null,
  };

  const $ = (id) => document.getElementById(id);
  const authScreen = $("auth-screen");
  const appShell = $("app-shell");
  const authForm = $("auth-form");
  const authError = $("auth-error");
  const cameraForm = $("camera-form");
  const cameraError = $("camera-error");

  function toast(message) {
    const el = $("toast");
    el.hidden = false;
    el.textContent = message;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => {
      el.hidden = true;
    }, 2400);
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || "İstek başarısız.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("km-theme", theme);
  }

  function showAuth() {
    stopAllPlayers();
    stopWatchPlayer();
    authScreen.hidden = false;
    appShell.hidden = true;
  }

  function showApp() {
    authScreen.hidden = true;
    appShell.hidden = false;
    $("user-label").textContent = state.user.username;
  }

  function typeLabel(type) {
    return {
      demo: "Demo",
      webrtc: "WebRTC",
      hls: "HLS",
      mjpeg: "MJPEG",
      youtube: "YouTube HD",
      iframe: "Portal HD",
    }[type] || type;
  }

  function youtubeIdFrom(value) {
    const raw = String(value || "").trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
    try {
      const url = new URL(raw);
      const host = url.hostname.replace(/^www\./, "").toLowerCase();
      if (host === "youtu.be") {
        const id = url.pathname.split("/").filter(Boolean)[0] || "";
        return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
      }
      if (host.includes("youtube.com") || host.includes("youtube-nocookie.com")) {
        if (url.searchParams.get("v") && /^[A-Za-z0-9_-]{11}$/.test(url.searchParams.get("v"))) {
          return url.searchParams.get("v");
        }
        const parts = url.pathname.split("/").filter(Boolean);
        const marker = parts.findIndex((part) => part === "embed" || part === "live" || part === "shorts");
        if (marker >= 0 && /^[A-Za-z0-9_-]{11}$/.test(parts[marker + 1] || "")) {
          return parts[marker + 1];
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  function youtubeEmbedUrl(value) {
    const id = youtubeIdFrom(value);
    return id
    ? `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1&vq=hd1080&rel=0`
    : null;
  }

  function stopPlayer(id) {
    const player = state.players.get(id);
    if (!player) return;
    player.stop();
    state.players.delete(id);
  }

  function stopAllPlayers() {
    [...state.players.keys()].forEach(stopPlayer);
  }

  function stopWatchPlayer() {
    if (state.watchPlayer) {
      state.watchPlayer.stop();
      state.watchPlayer = null;
    }
  }

  function visibleCameras() {
    if (!state.cameras.length) return [];
    if (state.grid === 1) {
      const selected = state.cameras.find((camera) => camera.id === state.selectedId) || state.cameras[0];
      return [selected];
    }
    return state.cameras.slice(0, state.grid);
  }

  function captureSource(tile) {
    return tile.querySelector("video, img, canvas.feed");
  }

  function drawToCanvas(source, canvas) {
    const width = source.videoWidth || source.naturalWidth || source.width || 1920;
    const height = source.videoHeight || source.naturalHeight || source.height || 1080;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0, width, height);
    return canvas;
  }

  function compressJpeg(source, maxBytes = 150 * 1024) {
    const canvas = document.createElement("canvas");
    drawToCanvas(source, canvas);
    let quality = 0.86;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length * 0.75 > maxBytes && quality > 0.35) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    if (dataUrl.length * 0.75 > maxBytes) {
      canvas.width = Math.max(320, Math.round(canvas.width * 0.6));
      canvas.height = Math.max(180, Math.round(canvas.height * 0.6));
      canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL("image/jpeg", 0.7);
    }
    return dataUrl;
  }

  async function saveSnapshot(camera, tile, persist) {
    const source = captureSource(tile);
    if (!source) {
      toast("Kare alınamadı.");
      return;
    }
    const canvas = document.createElement("canvas");
    drawToCanvas(source, canvas);
    const png = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = png;
    link.download = `${camera.name.replace(/\s+/g, "-")}-anlik.png`;
    link.click();
    if (persist) {
      const thumbnail = compressJpeg(source);
      await api("/api/events", {
        method: "POST",
        body: JSON.stringify({ cameraId: camera.id, type: "snapshot", thumbnail, title: "Anlık Fotoğraf" }),
      });
      await loadEvents();
    }
    toast("Anlık fotoğraf alındı.");
  }

  function startMotion(camera, tile, player) {
    const source = () => captureSource(tile);
    const probe = document.createElement("canvas");
    const prev = document.createElement("canvas");
    let lastAlert = 0;
    probe.width = prev.width = 64;
    probe.height = prev.height = 36;
    const probeCtx = probe.getContext("2d", { willReadFrequently: true });
    const prevCtx = prev.getContext("2d", { willReadFrequently: true });
    let primed = false;

    player.motionTimer = setInterval(async () => {
      const el = source();
      if (!el || !camera.motionEnabled) return;
      try {
        probeCtx.drawImage(el, 0, 0, 64, 36);
      } catch {
        return;
      }
      const current = probeCtx.getImageData(0, 0, 64, 36).data;
      if (!primed) {
        prevCtx.putImageData(probeCtx.getImageData(0, 0, 64, 36), 0, 0);
        primed = true;
        return;
      }
      const previous = prevCtx.getImageData(0, 0, 64, 36).data;
      let diff = 0;
      for (let i = 0; i < current.length; i += 4) {
        diff += Math.abs(current[i] - previous[i]) + Math.abs(current[i + 1] - previous[i + 1]) + Math.abs(current[i + 2] - previous[i + 2]);
      }
      prevCtx.putImageData(probeCtx.getImageData(0, 0, 64, 36), 0, 0);
      const score = diff / (64 * 36 * 3);
      const threshold = Math.max(4, 42 - camera.motionSensitivity * 0.35);
      if (score > threshold) {
        tile.classList.add("motion-on");
        const now = Date.now();
        if (now - lastAlert > 8000) {
          lastAlert = now;
          try {
            const thumbnail = compressJpeg(el);
            await api("/api/events", {
              method: "POST",
              body: JSON.stringify({ cameraId: camera.id, type: "motion", thumbnail }),
            });
            loadEvents();
          } catch {
            // keep watching even if event save fails
          }
        }
      } else {
        tile.classList.remove("motion-on");
      }
    }, 700);
  }

  function showOffline(stage, message) {
    const note = document.createElement("p");
    note.className = "offline-note";
    note.textContent = message || "Uzak yayın şu anda çevrimdışı. Lütfen daha sonra yeniden deneyin.";
    stage.appendChild(note);
  }

  function startDemo(camera, stage) {
    const canvas = document.createElement("canvas");
    canvas.className = "feed";
    canvas.width = 1920;
    canvas.height = 1080;
    stage.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    let frame = 0;
    const timer = setInterval(() => {
      frame += 1;
      ctx.fillStyle = "#08202a";
      ctx.fillRect(0, 0, 1920, 1080);
      ctx.fillStyle = "#134e4a";
      ctx.fillRect(0, 750, 1920, 330);
      const x = 240 + ((frame * 6) % 1380);
      const y = 270 + Math.sin(frame / 12) * 80;
      ctx.fillStyle = "#5eead4";
      ctx.beginPath();
      ctx.arc(x, y, 54, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.fillRect(1260, 480 + Math.cos(frame / 16) * 50, 120, 120);
      ctx.fillStyle = "#e8f4f2";
      ctx.font = "48px sans-serif";
      ctx.fillText(camera.name, 48, 80);
      ctx.fillText(new Date().toLocaleString("tr-TR"), 48, 140);
      ctx.fillStyle = "#fb7185";
      ctx.fillText("DEMO CANLI · 1080p", 1420, 80);
    }, 80);
    return {
      stop() {
        clearInterval(timer);
      },
    };
  }

  function hlsSource(camera) {
    if (camera.playUrl) return camera.playUrl;
    if (String(camera.sourceUrl || "").includes(".m3u8") && /ibb\.gov\.tr|whatsupcams\.com/i.test(camera.sourceUrl)) {
      return `/api/public-hls?u=${encodeURIComponent(camera.sourceUrl)}`;
    }
    return camera.sourceUrl;
  }

  function startHls(camera, stage) {
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.controls = false;
    stage.appendChild(video);
    const source = hlsSource(camera);
    let hls = null;
    const fail = () => showOffline(stage, "Uzak HLS yayın şu anda çevrimdışı veya tarayıcıda açılamadı.");
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = source;
      video.addEventListener("error", fail, { once: true });
    } else if (window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({
        enableWorker: false,
        startLevel: state.hdMode ? -1 : 0,
        capLevelToPlayerSize: !state.hdMode,
        autoStartLoad: true,
      });
      hls.loadSource(source);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (state.hdMode && hls.levels && hls.levels.length) {
          hls.currentLevel = hls.levels.length - 1;
        }
      });
      hls.on(window.Hls.Events.ERROR, (_event, data) => {
        if (data && data.fatal) fail();
      });
    } else {
      video.src = source;
    }
    video.play().catch(() => {});
    return {
      hls,
      video,
      boostHd() {
        if (hls && hls.levels && hls.levels.length) {
          hls.currentLevel = hls.levels.length - 1;
        }
      },
      stop() {
        if (hls) hls.destroy();
        video.pause();
        video.removeAttribute("src");
        video.load();
      },
    };
  }

  function startMjpeg(camera, stage) {
    const img = document.createElement("img");
    img.alt = camera.name;
    stage.appendChild(img);
    const isSnapshot = !/\.mjpe?g|mjpg|multipart/i.test(camera.sourceUrl);
    const apply = () => {
      const join = camera.sourceUrl.includes("?") ? "&" : "?";
      img.src = isSnapshot ? `${camera.sourceUrl}${join}_ts=${Date.now()}` : camera.sourceUrl;
    };
    img.addEventListener("error", () => showOffline(stage, "Uzak görüntü akışı şu anda çevrimdışı."));
    apply();
    const timer = isSnapshot ? setInterval(apply, camera.refreshInterval * 1000) : null;
    return {
      stop() {
        if (timer) clearInterval(timer);
        img.src = "";
      },
    };
  }

  function startYoutube(camera, stage) {
    const embed = youtubeEmbedUrl(camera.sourceUrl || camera.url);
    if (!embed) {
      showOffline(stage, "YouTube yayın kimliği çözülemedi.");
      return { stop() {} };
    }
    const iframe = document.createElement("iframe");
    iframe.src = embed;
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.title = camera.name;
    stage.appendChild(iframe);
    const timer = setTimeout(() => {
      try {
        if (!iframe.contentWindow) {
          showOffline(stage, "YouTube yayını şu anda gömülemedi. Resmi sayfayı açın.");
        }
      } catch {
        // cross-origin iframe is expected when the embed loads
      }
    }, 8000);
    return {
      stop() {
        clearTimeout(timer);
        iframe.src = "";
      },
    };
  }

  function startIframe(camera, stage) {
    const iframe = document.createElement("iframe");
    iframe.src = camera.sourceUrl || camera.url;
    iframe.allow = "autoplay; fullscreen";
    iframe.referrerPolicy = "no-referrer-when-downgrade";
    iframe.title = camera.name;
    stage.appendChild(iframe);
    const fallback = document.createElement("p");
    fallback.className = "offline-note";
    fallback.hidden = true;
    fallback.textContent = "Bu resmi portal gömülü oynatmayı engelliyor olabilir. Tam izlemek için resmi portalı açın.";
    stage.appendChild(fallback);
    const timer = setTimeout(() => {
      fallback.hidden = false;
    }, 3500);
    iframe.addEventListener("load", () => {
      clearTimeout(timer);
    });
    return {
      stop() {
        clearTimeout(timer);
        iframe.src = "";
      },
    };
  }

  function startWebrtc(camera, stage) {
    const video = document.createElement("video");
    video.playsInline = true;
    video.autoplay = true;
    video.muted = true;
    stage.appendChild(video);
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${proto}://${location.host}/ws`);
    let pc = null;
    const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];

    function send(payload) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    }

    socket.addEventListener("open", () => {
      send({ type: "join", role: "viewer", cameraId: camera.id });
    });
    socket.addEventListener("message", async (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "offer") {
        if (pc) pc.close();
        pc = new RTCPeerConnection({ iceServers });
        pc.ontrack = (trackEvent) => {
          video.srcObject = trackEvent.streams[0];
          video.play().catch(() => {});
        };
        pc.onicecandidate = (ice) => {
          if (ice.candidate) send({ type: "ice", candidate: ice.candidate });
        };
        await pc.setRemoteDescription(message.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: "answer", sdp: pc.localDescription });
      } else if (message.type === "ice" && pc && message.candidate) {
        await pc.addIceCandidate(message.candidate).catch(() => {});
      }
    });
    return {
      stop() {
        if (pc) pc.close();
        socket.close();
        video.srcObject = null;
      },
    };
  }

  function startByType(camera, stage) {
    if (camera.type === "demo" || camera.streamType === "demo") return startDemo(camera, stage);
    if (camera.type === "hls" || camera.streamType === "hls") return startHls(camera, stage);
    if (camera.type === "mjpeg" || camera.streamType === "mjpeg") return startMjpeg(camera, stage);
    if (camera.type === "youtube" || camera.streamType === "youtube") return startYoutube(camera, stage);
    if (camera.type === "iframe" || camera.streamType === "iframe") return startIframe(camera, stage);
    return startWebrtc(camera, stage);
  }

  function mountPlayer(camera, tile) {
    stopPlayer(camera.id);
    const stage = tile.querySelector(".tile-stage");
    stage.innerHTML = "";
    const player = startByType(camera, stage);
    const wrapped = {
      motionTimer: null,
      boostHd: player.boostHd,
      stop() {
        if (wrapped.motionTimer) clearInterval(wrapped.motionTimer);
        player.stop();
      },
    };
    if (camera.motionEnabled) startMotion(camera, tile, wrapped);
    state.players.set(camera.id, wrapped);
  }

  function renderGrid() {
    stopAllPlayers();
    const grid = $("camera-grid");
    const empty = $("empty-grid");
    grid.className = `camera-grid grid-${state.grid}`;
    const cameras = visibleCameras();
    empty.hidden = cameras.length > 0;
    grid.innerHTML = cameras
      .map(
        (camera) => `
        <article class="camera-tile" data-id="${camera.id}">
          <div class="tile-stage"></div>
          <div class="tile-meta">
            <strong>${escapeHtml(camera.name)}</strong>
            <span class="badge">${typeLabel(camera.type)}</span>
            <span class="badge hd-badge">HD</span>
          </div>
          <div class="tile-actions">
            <button type="button" class="btn" data-snap="${camera.id}">📸 Anlık Fotoğraf</button>
            <button type="button" class="btn" data-full="${camera.id}">Tam ekran HD</button>
          </div>
        </article>`
      )
      .join("");
    cameras.forEach((camera) => {
      const tile = grid.querySelector(`[data-id="${camera.id}"]`);
      mountPlayer(camera, tile);
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function renderCameraList() {
    const list = $("camera-list");
    if (!state.cameras.length) {
      list.innerHTML = `<p class="empty">Kayıtlı kamera yok.</p>`;
      return;
    }
    list.innerHTML = state.cameras
      .map((camera) => {
        const link = camera.streamToken ? `${location.origin}/yayin/${camera.streamToken}` : "";
        return `
          <article class="camera-item" data-id="${camera.id}">
            <div class="row">
              <strong>${escapeHtml(camera.name)}</strong>
              <span class="badge">${typeLabel(camera.type)}</span>
              <span class="badge hd-badge">HD</span>
            </div>
            ${link ? `<label>Yayın bağlantısı</label><input readonly value="${escapeHtml(link)}">` : ""}
            ${camera.sourceUrl ? `<p class="muted">${escapeHtml(camera.sourceUrl)}</p>` : ""}
            <label class="row"><input type="checkbox" data-motion="${camera.id}" ${camera.motionEnabled ? "checked" : ""}> Hareket algılama</label>
            <label>Hassasiyet <input type="range" min="5" max="90" value="${camera.motionSensitivity}" data-sens="${camera.id}"></label>
            <div class="row">
              <button type="button" class="btn" data-watch="${camera.id}">İzle</button>
              ${camera.type === "webrtc" ? `<button type="button" class="btn" data-rotate="${camera.id}">Jetonu Yenile</button>` : ""}
              <button type="button" class="btn danger" data-delete="${camera.id}">Sil</button>
            </div>
          </article>`;
      })
      .join("");
  }

  function renderEvents() {
    const list = $("event-list");
    if (!state.events.length) {
      list.innerHTML = `<p class="empty">Henüz olay yok.</p>`;
      return;
    }
    list.innerHTML = state.events
      .map((event) => {
        const camera = state.cameras.find((item) => item.id === event.cameraId);
        return `
          <article class="event-card">
            ${event.thumbnail ? `<img src="${event.thumbnail}" alt="">` : `<div></div>`}
            <div>
              <strong>${escapeHtml(event.title)}</strong>
              <p class="muted">${escapeHtml(camera?.name || "Kamera")} · ${new Date(event.createdAt).toLocaleString("tr-TR")}</p>
            </div>
          </article>`;
      })
      .join("");
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const toRad = (value) => (value * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function filteredPublicCameras() {
    const query = $("public-search").value.trim().toLocaleLowerCase("tr-TR");
    const category = $("public-category").value;
    let items = state.publicCameras.filter((camera) => {
      const hay = `${camera.name} ${camera.city} ${camera.country} ${camera.category}`.toLocaleLowerCase("tr-TR");
      return (!query || hay.includes(query)) && (!category || camera.category === category);
    });
    if (state.userLatLng) {
      items = items
        .map((camera) => ({
          ...camera,
          distanceKm: haversineKm(state.userLatLng.lat, state.userLatLng.lng, camera.lat, camera.lng),
        }))
        .sort((a, b) => a.distanceKm - b.distanceKm);
    }
    return items;
  }

  function ensureMap() {
    if (state.map || !window.L) return;
    state.map = window.L.map("public-map", { worldCopyJump: true }).setView([30, 20], 2);
    window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 19,
    }).addTo(state.map);
  }

  function renderPublicMap(cameras) {
    ensureMap();
    if (!state.map) return;
    state.markers.forEach((marker) => marker.remove());
    state.markers.clear();
    cameras.forEach((camera, index) => {
      const marker = window.L.circleMarker([camera.lat, camera.lng], {
        radius: state.userLatLng && index < 3 ? 10 : 7,
        color: state.userLatLng && index < 3 ? "#fbbf24" : "#2dd4bf",
        fillColor: state.userLatLng && index < 3 ? "#f59e0b" : "#0f766e",
        fillOpacity: 0.9,
        weight: 2,
      }).addTo(state.map);
      marker.bindPopup(`<strong>${escapeHtml(camera.name)}</strong><br>${escapeHtml(camera.city)}, ${escapeHtml(camera.country)}`);
      marker.on("click", () => watchPublicCamera(camera));
      state.markers.set(camera.id, marker);
    });
    if (state.userLatLng) {
      const userMarker = window.L.circleMarker([state.userLatLng.lat, state.userLatLng.lng], {
        radius: 8,
        color: "#fb7185",
        fillColor: "#fb7185",
        fillOpacity: 0.9,
      }).addTo(state.map);
      userMarker.bindPopup("Konumunuz");
      state.markers.set("user", userMarker);
      const nearest = cameras.filter((camera) => camera.city !== "ISS").slice(0, 3);
      if (nearest.length) {
        const bounds = window.L.latLngBounds([
          [state.userLatLng.lat, state.userLatLng.lng],
          ...nearest.map((camera) => [camera.lat, camera.lng]),
        ]);
        state.map.fitBounds(bounds.pad(0.3));
      }
    }
    setTimeout(() => state.map.invalidateSize(), 80);
  }

  function renderPublicList() {
    const cameras = filteredPublicCameras();
    renderPublicMap(cameras);
    const list = $("public-list");
    if (!cameras.length) {
      list.innerHTML = `<p class="empty">Eşleşen herkese açık kamera yok.</p>`;
      return;
    }
    list.innerHTML = cameras
      .map((camera, index) => {
        const km =
          camera.distanceKm != null
            ? `<span class="km-badge">${camera.distanceKm < 10 ? camera.distanceKm.toFixed(1) : Math.round(camera.distanceKm)} km</span>`
            : "";
        return `
          <article class="public-card ${state.userLatLng && index < 3 ? "nearest" : ""}" data-public-id="${camera.id}">
            <div class="row">
              <strong>${escapeHtml(camera.name)}</strong>
              <span class="badge hd-badge">${escapeHtml(camera.quality)}</span>
              ${km}
            </div>
            <p class="muted">${escapeHtml(camera.city)}, ${escapeHtml(camera.country)} · ${escapeHtml(camera.category)}</p>
            <p class="muted">${escapeHtml(camera.attribution || "")}</p>
            <div class="row">
              <button type="button" class="btn primary" data-public-watch="${camera.id}">İzle (HD)</button>
              <button type="button" class="btn" data-public-add="${camera.id}">Izgaraya Ekle</button>
            </div>
          </article>`;
      })
      .join("");
  }

  function watchPublicCamera(camera) {
    state.watchCamera = camera;
    $("public-watch").hidden = false;
    $("public-watch-title").textContent = camera.name;
    $("public-watch-portal").href = camera.portalUrl || camera.url;
    $("public-watch-fallback").hidden = false;
    stopWatchPlayer();
    const stage = $("public-watch-stage");
    stage.innerHTML = "";
    state.watchPlayer = startByType(
      {
        ...camera,
        type: camera.streamType,
        sourceUrl: camera.url,
        name: camera.name,
      },
      stage
    );
    $("public-watch").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function addPublicCamera(camera) {
    await api("/api/cameras", {
      method: "POST",
      body: JSON.stringify({
        name: camera.name.slice(0, 60),
        type: camera.streamType,
        sourceUrl: camera.url,
      }),
    });
    await loadCameras();
    toast("Herkese açık HD kamera ızgaraya eklendi.");
  }

  async function loadPublicCameras() {
    const data = await api("/api/public-cameras");
    state.publicCameras = data.cameras || [];
    renderPublicList();
  }

  async function loadCameras() {
    const data = await api("/api/cameras");
    state.cameras = data.cameras;
    if (!state.selectedId && state.cameras[0]) state.selectedId = state.cameras[0].id;
    renderCameraList();
    renderGrid();
  }

  async function loadEvents() {
    const data = await api("/api/events");
    state.events = data.events;
    renderEvents();
  }

  async function bootApp() {
    const health = await api("/api/health");
    $("storage-pill").textContent = health.storage;
    const savedQuality = localStorage.getItem("km-quality") || "1080";
    state.quality = savedQuality;
    state.hdMode = savedQuality !== "480";
    $("grid-quality").value = savedQuality;
    showApp();
    await loadCameras();
    await loadEvents();
    await loadPublicCameras();
  }

  $("tab-login").addEventListener("click", () => {
    $("tab-login").classList.add("active");
    $("tab-register").classList.remove("active");
    $("auth-submit").textContent = "Giriş Yap";
    authForm.dataset.mode = "login";
  });
  $("tab-register").addEventListener("click", () => {
    $("tab-register").classList.add("active");
    $("tab-login").classList.remove("active");
    $("auth-submit").textContent = "Kayıt Ol";
    authForm.dataset.mode = "register";
  });

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    authError.hidden = true;
    const mode = authForm.dataset.mode === "register" ? "register" : "login";
    try {
      const data = await api(`/api/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify({
          username: $("username").value,
          password: $("password").value,
        }),
      });
      state.user = data.user;
      await bootApp();
    } catch (error) {
      authError.hidden = false;
      authError.textContent = error.message;
    }
  });

  $("logout-btn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    state.user = null;
    showAuth();
  });

  $("theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    setTheme(next);
  });

  document.querySelectorAll(".nav button").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".nav button").forEach((item) => item.classList.remove("active"));
      document.querySelectorAll(".view").forEach((view) => view.classList.remove("active"));
      button.classList.add("active");
      $(`view-${button.dataset.view}`).classList.add("active");
      if (button.dataset.view === "dunya") {
        renderPublicList();
      }
    });
  });

  document.querySelectorAll("[data-grid]").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll("[data-grid]").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      state.grid = Number(button.dataset.grid);
      renderGrid();
    });
  });

  $("grid-quality").addEventListener("change", () => {
    state.quality = $("grid-quality").value;
    state.hdMode = state.quality !== "480";
    localStorage.setItem("km-quality", state.quality);
    renderGrid();
  });

  $("camera-type").addEventListener("change", () => {
    const type = $("camera-type").value;
    $("url-fields").hidden = !(type === "hls" || type === "mjpeg" || type === "youtube" || type === "iframe");
    $("interval-fields").hidden = type !== "mjpeg";
    $("camera-url").placeholder =
      type === "youtube"
        ? "https://www.youtube.com/watch?v=........... veya video kimliği"
        : type === "iframe"
          ? "https://resmi-portal.ornek/kamera"
          : "https://ornek.local/stream.m3u8";
  });

  cameraForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    cameraError.hidden = true;
    try {
      await api("/api/cameras", {
        method: "POST",
        body: JSON.stringify({
          name: $("camera-name").value,
          type: $("camera-type").value,
          sourceUrl: $("camera-url").value,
          refreshInterval: Number($("camera-interval").value || 3),
        }),
      });
      cameraForm.reset();
      $("url-fields").hidden = true;
      $("interval-fields").hidden = true;
      await loadCameras();
      toast("Kamera eklendi.");
    } catch (error) {
      cameraError.hidden = false;
      cameraError.textContent = error.message;
    }
  });

  $("camera-list").addEventListener("click", async (event) => {
    const watch = event.target.closest("[data-watch]");
    const rotate = event.target.closest("[data-rotate]");
    const remove = event.target.closest("[data-delete]");
    try {
      if (watch) {
        state.selectedId = watch.dataset.watch;
        document.querySelector('[data-view="izle"]').click();
        state.grid = 1;
        document.querySelectorAll("[data-grid]").forEach((item) => item.classList.toggle("active", item.dataset.grid === "1"));
        renderGrid();
      }
      if (rotate) {
        await api(`/api/cameras/${rotate.dataset.rotate}/rotate-token`, { method: "POST", body: "{}" });
        await loadCameras();
        toast("Yayın jetonu yenilendi.");
      }
      if (remove) {
        await api(`/api/cameras/${remove.dataset.delete}`, { method: "DELETE" });
        await loadCameras();
        await loadEvents();
      }
    } catch (error) {
      toast(error.message);
    }
  });

  $("camera-list").addEventListener("change", async (event) => {
    const motion = event.target.closest("[data-motion]");
    const sens = event.target.closest("[data-sens]");
    try {
      if (motion) {
        await api(`/api/cameras/${motion.dataset.motion}`, {
          method: "PATCH",
          body: JSON.stringify({ motionEnabled: motion.checked }),
        });
        await loadCameras();
      }
      if (sens) {
        await api(`/api/cameras/${sens.dataset.sens}`, {
          method: "PATCH",
          body: JSON.stringify({ motionSensitivity: Number(sens.value) }),
        });
        await loadCameras();
      }
    } catch (error) {
      toast(error.message);
    }
  });

  $("camera-grid").addEventListener("click", async (event) => {
    const snap = event.target.closest("[data-snap]");
    const full = event.target.closest("[data-full]");
    if (snap) {
      const camera = state.cameras.find((item) => item.id === snap.dataset.snap);
      const tile = snap.closest(".camera-tile");
      try {
        await saveSnapshot(camera, tile, true);
      } catch (error) {
        toast(error.message);
      }
    }
    if (full) {
      const tile = full.closest(".camera-tile");
      const player = state.players.get(full.dataset.full);
      if (player && player.boostHd) player.boostHd();
      if (tile.requestFullscreen) tile.requestFullscreen().catch(() => {});
    }
  });

  $("public-search").addEventListener("input", renderPublicList);
  $("public-category").addEventListener("change", renderPublicList);
  $("nearby-btn").addEventListener("click", () => {
    const status = $("nearby-status");
    if (!navigator.geolocation) {
      status.hidden = false;
      status.textContent = "Tarayıcı konum özelliğini desteklemiyor.";
      return;
    }
    status.hidden = false;
    status.textContent = "Konum izni bekleniyor…";
    navigator.geolocation.getCurrentPosition(
      (position) => {
        state.userLatLng = { lat: position.coords.latitude, lng: position.coords.longitude };
        status.textContent = "Yakındaki herkese açık HD kameralar mesafeye göre sıralandı.";
        renderPublicList();
      },
      () => {
        status.textContent = "Konum izni verilmedi. Kameralar haritada yine de listelenir.";
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  $("public-list").addEventListener("click", async (event) => {
    const watch = event.target.closest("[data-public-watch]");
    const add = event.target.closest("[data-public-add]");
    const id = (watch || add)?.dataset.publicWatch || (watch || add)?.dataset.publicAdd;
    const camera = state.publicCameras.find((item) => item.id === id);
    if (!camera) return;
    try {
      if (watch) watchPublicCamera(camera);
      if (add) await addPublicCamera(camera);
    } catch (error) {
      toast(error.message);
    }
  });

  $("public-watch-close").addEventListener("click", () => {
    stopWatchPlayer();
    $("public-watch").hidden = true;
  });
  $("public-watch-add").addEventListener("click", async () => {
    if (!state.watchCamera) return;
    try {
      await addPublicCamera(state.watchCamera);
    } catch (error) {
      toast(error.message);
    }
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstall = event;
  });
  $("install-btn").addEventListener("click", async () => {
    if (state.deferredInstall) {
      state.deferredInstall.prompt();
      await state.deferredInstall.userChoice;
      state.deferredInstall = null;
      return;
    }
    toast("Tarayıcı menüsünden Ana ekrana ekle / Uygulamayı yükle seçeneğini kullanın.");
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  setTheme(localStorage.getItem("km-theme") || "dark");
  authForm.dataset.mode = "login";

  api("/api/auth/me")
    .then(async (data) => {
      state.user = data.user;
      await bootApp();
    })
    .catch(() => {
      showAuth();
    });
})();
