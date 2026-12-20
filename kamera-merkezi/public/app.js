(() => {
  const state = {
    user: null,
    cameras: [],
    events: [],
    grid: 1,
    selectedId: null,
    players: new Map(),
    deferredInstall: null,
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
    }[type] || type;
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
    const width = source.videoWidth || source.naturalWidth || source.width || 640;
    const height = source.videoHeight || source.naturalHeight || source.height || 360;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0, width, height);
    return canvas;
  }

  function compressJpeg(source, maxBytes = 150 * 1024) {
    const canvas = document.createElement("canvas");
    drawToCanvas(source, canvas);
    let quality = 0.82;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length * 0.75 > maxBytes && quality > 0.35) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    if (dataUrl.length * 0.75 > maxBytes) {
      canvas.width = Math.max(160, Math.round(canvas.width * 0.6));
      canvas.height = Math.max(90, Math.round(canvas.height * 0.6));
      canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL("image/jpeg", 0.6);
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

  function startDemo(camera, stage) {
    const canvas = document.createElement("canvas");
    canvas.className = "feed";
    canvas.width = 640;
    canvas.height = 360;
    stage.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    let frame = 0;
    const timer = setInterval(() => {
      frame += 1;
      ctx.fillStyle = "#08202a";
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = "#134e4a";
      ctx.fillRect(0, 250, 640, 110);
      const x = 80 + ((frame * 3) % 460);
      const y = 90 + Math.sin(frame / 12) * 28;
      ctx.fillStyle = "#5eead4";
      ctx.beginPath();
      ctx.arc(x, y, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.fillRect(420, 160 + Math.cos(frame / 16) * 20, 48, 48);
      ctx.fillStyle = "#e8f4f2";
      ctx.font = "20px sans-serif";
      ctx.fillText(camera.name, 18, 32);
      ctx.fillText(new Date().toLocaleString("tr-TR"), 18, 58);
      ctx.fillStyle = "#fb7185";
      ctx.fillText("DEMO CANLI", 500, 32);
    }, 80);
    return {
      stop() {
        clearInterval(timer);
      },
    };
  }

  function startHls(camera, stage) {
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.controls = false;
    stage.appendChild(video);
    let hls = null;
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = camera.sourceUrl;
    } else if (window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ enableWorker: false });
      hls.loadSource(camera.sourceUrl);
      hls.attachMedia(video);
    } else {
      video.src = camera.sourceUrl;
    }
    video.play().catch(() => {});
    return {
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
    apply();
    const timer = isSnapshot ? setInterval(apply, camera.refreshInterval * 1000) : null;
    return {
      stop() {
        if (timer) clearInterval(timer);
        img.src = "";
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

  function mountPlayer(camera, tile) {
    stopPlayer(camera.id);
    const stage = tile.querySelector(".tile-stage");
    stage.innerHTML = "";
    let player;
    if (camera.type === "demo") player = startDemo(camera, stage);
    else if (camera.type === "hls") player = startHls(camera, stage);
    else if (camera.type === "mjpeg") player = startMjpeg(camera, stage);
    else player = startWebrtc(camera, stage);
    const wrapped = {
      motionTimer: null,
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
          </div>
          <div class="tile-actions">
            <button type="button" class="btn" data-snap="${camera.id}">📸 Anlık Fotoğraf</button>
            <button type="button" class="btn" data-full="${camera.id}">Tam ekran</button>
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
    showApp();
    await loadCameras();
    await loadEvents();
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

  $("camera-type").addEventListener("change", () => {
    const type = $("camera-type").value;
    $("url-fields").hidden = !(type === "hls" || type === "mjpeg");
    $("interval-fields").hidden = type !== "mjpeg";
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
      if (tile.requestFullscreen) tile.requestFullscreen().catch(() => {});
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
