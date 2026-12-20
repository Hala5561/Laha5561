(() => {
  const state = {
    user: null,
    devices: [],
    geofences: [],
    alerts: [],
    unread: 0,
    view: "giris",
    hours: 1,
    historyDeviceId: "",
    map: null,
    markers: new Map(),
    fenceLayers: [],
    routeLine: null,
    refreshTimer: null,
    deferredPrompt: null,
    registerMode: false,
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("konumtakip-theme", theme);
  }

  function initTheme() {
    const saved = localStorage.getItem("konumtakip-theme");
    applyTheme(saved === "dark" ? "dark" : "light");
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "include",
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

  function showView(name) {
    state.view = name;
    document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
    const view = $(`view-${name}`);
    if (view) view.classList.add("active");
    document.querySelectorAll("#app-nav button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === name);
    });
    if (name === "harita") {
      ensureMap();
      setTimeout(() => state.map && state.map.invalidateSize(), 50);
      refreshHistory();
    }
  }

  function setAuthed(user) {
    state.user = user;
    $("app-nav").classList.toggle("hidden", !user);
    $("logout-btn").classList.toggle("hidden", !user);
    $("view-giris").classList.toggle("active", !user);
    if (user) {
      showView("harita");
      startRefresh();
    } else {
      stopRefresh();
      showView("giris");
    }
  }

  function typeEmoji(type) {
    return type === "phone" ? "📱" : "🚗";
  }

  function formatWhen(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("tr-TR");
  }

  function formatNum(value, suffix = "") {
    if (value == null || value === "") return "—";
    const num = Number(value);
    if (!Number.isFinite(num)) return "—";
    return `${Math.round(num * 10) / 10}${suffix}`;
  }

  function ensureMap() {
    if (state.map || typeof L === "undefined") return;
    state.map = L.map("map").setView([41.0082, 28.9784], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap",
    }).addTo(state.map);
  }

  function pinIcon(type) {
    return L.divIcon({
      className: "",
      html: `<div class="pin">${typeEmoji(type)}</div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });
  }

  function renderMap() {
    ensureMap();
    if (!state.map) return;
    const seen = new Set();
    state.devices.forEach((device) => {
      if (device.last_lat == null || device.last_lng == null) return;
      seen.add(device.id);
      const latlng = [device.last_lat, device.last_lng];
      let marker = state.markers.get(device.id);
      if (!marker) {
        marker = L.marker(latlng, { icon: pinIcon(device.type) }).addTo(state.map);
        state.markers.set(device.id, marker);
      } else {
        marker.setLatLng(latlng);
      }
      marker.bindPopup(
        `<strong>${escapeHtml(device.name)}</strong><br>${escapeHtml(device.status_label)} · ${formatNum(device.last_speed, " km/s")}`
      );
    });
    [...state.markers.keys()].forEach((id) => {
      if (!seen.has(id)) {
        state.map.removeLayer(state.markers.get(id));
        state.markers.delete(id);
      }
    });

    state.fenceLayers.forEach((layer) => state.map.removeLayer(layer));
    state.fenceLayers = state.geofences.map((fence) =>
      L.circle([fence.lat, fence.lng], {
        radius: Number(fence.radius_m),
        color: "#1d6fb8",
        fillOpacity: 0.12,
      })
        .bindPopup(escapeHtml(fence.name))
        .addTo(state.map)
    );

    const located = state.devices.filter((d) => d.last_lat != null);
    if (located.length && !state.routeLine) {
      const bounds = L.latLngBounds(located.map((d) => [d.last_lat, d.last_lng]));
      state.map.fitBounds(bounds.pad(0.3), { maxZoom: 15 });
    }
  }

  function fillDeviceSelects() {
    const options = state.devices
      .map((device) => `<option value="${escapeHtml(device.id)}">${escapeHtml(device.name)}</option>`)
      .join("");
    $("history-device").innerHTML = options || `<option value="">Cihaz yok</option>`;
    if (state.historyDeviceId && state.devices.some((d) => d.id === state.historyDeviceId)) {
      $("history-device").value = state.historyDeviceId;
    } else if (state.devices[0]) {
      state.historyDeviceId = state.devices[0].id;
      $("history-device").value = state.historyDeviceId;
    }
    $("fence-device").innerHTML = `<option value="">Tüm cihazlar</option>${options}`;
  }

  function renderMapList() {
    $("map-device-list").innerHTML = state.devices
      .map(
        (device) => `
        <article class="card">
          <h3>${typeEmoji(device.type)} ${escapeHtml(device.name)}</h3>
          <span class="badge ${escapeHtml(device.status)}">${escapeHtml(device.status_label)}</span>
          <div class="meta">
            <span>Hız: ${formatNum(device.last_speed, " km/s")}</span>
            <span>Pil: ${formatNum(device.last_battery, "%")}</span>
            <span>Doğruluk: ${formatNum(device.last_accuracy, " m")}</span>
            <span>Son: ${escapeHtml(formatWhen(device.last_seen))}</span>
          </div>
          ${
            device.maps_url
              ? `<p><a href="${escapeHtml(device.maps_url)}" target="_blank" rel="noopener noreferrer">Google Maps'te aç</a></p>`
              : ""
          }
        </article>`
      )
      .join("") || `<p class="muted">Henüz cihaz yok. Cihazlar sekmesinden ekleyin.</p>`;
  }

  function shareUrl(device) {
    return `${location.origin}${device.share_path}`;
  }

  function ingestUrl(device) {
    return `${location.origin}/api/ingest/${device.share_token}`;
  }

  function renderDevices() {
    $("device-list").innerHTML = state.devices
      .map(
        (device) => `
        <article class="card" data-id="${escapeHtml(device.id)}">
          <h3>${typeEmoji(device.type)} ${escapeHtml(device.name)}</h3>
          <span class="badge ${escapeHtml(device.status)}">${escapeHtml(device.status_label)}</span>
          <div class="meta">
            <span>Plaka: ${escapeHtml(device.plate || "—")}</span>
            <span>Limit: ${formatNum(device.speed_limit, " km/s")}</span>
            <span>Hız: ${formatNum(device.last_speed, " km/s")}</span>
            <span>Pil: ${formatNum(device.last_battery, "%")}</span>
            <span>Doğruluk: ${formatNum(device.last_accuracy, " m")}</span>
            <span>Son görülme: ${escapeHtml(formatWhen(device.last_seen))}</span>
          </div>
          <p class="muted">Paylaşım: <code>${escapeHtml(shareUrl(device))}</code></p>
          <p class="muted">Webhook: <code>${escapeHtml(ingestUrl(device))}</code></p>
          <div class="row">
            ${
              device.maps_url
                ? `<a class="btn secondary" href="${escapeHtml(device.maps_url)}" target="_blank" rel="noopener noreferrer">Google Maps</a>`
                : ""
            }
            <button type="button" class="btn secondary copy-share" data-url="${escapeHtml(shareUrl(device))}">Bağlantıyı kopyala</button>
            <button type="button" class="btn secondary rotate-token" data-id="${escapeHtml(device.id)}">Anahtarı yenile</button>
            <button type="button" class="btn danger delete-device" data-id="${escapeHtml(device.id)}">Sil</button>
          </div>
        </article>`
      )
      .join("") || `<p class="muted">Kayıtlı cihaz yok.</p>`;
  }

  function renderGeofences() {
    $("geofence-list").innerHTML = state.geofences
      .map(
        (fence) => `
        <article class="card">
          <h3>${escapeHtml(fence.name)}</h3>
          <p class="muted">${Number(fence.lat).toFixed(5)}, ${Number(fence.lng).toFixed(5)} · ${Math.round(fence.radius_m)} m</p>
          <button type="button" class="btn danger delete-fence" data-id="${escapeHtml(fence.id)}">Sil</button>
        </article>`
      )
      .join("") || `<p class="muted">Henüz güvenli bölge yok.</p>`;
  }

  function renderAlerts() {
    const count = $("alert-count");
    count.textContent = String(state.unread);
    count.classList.toggle("show", state.unread > 0);
    $("alert-list").innerHTML = state.alerts
      .map(
        (alert) => `
        <article class="card alert-item ${alert.read ? "" : "unread"}">
          <h3>${escapeHtml(alert.message)}</h3>
          <p class="muted">${escapeHtml(formatWhen(alert.created_at))}</p>
          ${
            alert.read
              ? ""
              : `<button type="button" class="btn secondary read-alert" data-id="${escapeHtml(alert.id)}">Okundu</button>`
          }
        </article>`
      )
      .join("") || `<p class="muted">Uyarı yok.</p>`;
  }

  function updateGuide() {
    const sample = state.devices[0];
    const token = sample ? sample.share_token : "PAYLASIM_ANAHTARI";
    $("guide-owntracks").textContent = `${location.origin}/api/ingest/${token}`;
    $("guide-osmand").textContent = `${location.origin}/api/ingest/${token}?lat=%LAT&lon=%LON&speed=%SPEED&bearing=%BEARING&altitude=%ALTITUDE&accuracy=%ACCURACY&batt=%BATT&timestamp=%TIME`;
  }

  async function refreshAll() {
    if (!state.user) return;
    const [devices, fences, alerts] = await Promise.all([
      api("/api/devices"),
      api("/api/geofences"),
      api("/api/alerts"),
    ]);
    state.devices = devices.devices || [];
    state.geofences = fences.geofences || [];
    state.alerts = alerts.alerts || [];
    state.unread = alerts.unread || 0;
    fillDeviceSelects();
    renderDevices();
    renderGeofences();
    renderAlerts();
    renderMapList();
    renderMap();
    updateGuide();
    if (state.view === "harita") refreshHistory();
  }

  async function refreshHistory() {
    const id = $("history-device").value;
    if (!id || !state.map) {
      $("route-summary").textContent = "Henüz rota yok.";
      return;
    }
    try {
      const data = await api(`/api/devices/${id}/history?hours=${state.hours}`);
      if (state.routeLine) {
        state.map.removeLayer(state.routeLine);
        state.routeLine = null;
      }
      const latlngs = (data.points || []).map((point) => [point.lat, point.lng]);
      if (latlngs.length) {
        state.routeLine = L.polyline(latlngs, { color: "#0f4c81", weight: 4 }).addTo(state.map);
      }
      $("route-summary").textContent = `${data.points.length} nokta · ${data.total_km} km · en yüksek hız ${data.max_speed} km/s`;
    } catch (error) {
      $("route-summary").textContent = error.message;
    }
  }

  function startRefresh() {
    stopRefresh();
    refreshAll().catch((error) => console.warn(error.message));
    state.refreshTimer = setInterval(() => {
      refreshAll().catch(() => {});
    }, 6000);
  }

  function stopRefresh() {
    if (state.refreshTimer) clearInterval(state.refreshTimer);
    state.refreshTimer = null;
  }

  async function boot() {
    initTheme();
    try {
      const health = await api("/api/health");
      $("storage-pill").textContent = health.storage;
    } catch {
      $("storage-pill").textContent = "Sunucu yok";
    }
    try {
      const me = await api("/api/auth/me");
      setAuthed(me.user || null);
    } catch {
      setAuthed(null);
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }

  $("theme-toggle").addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });

  $("auth-switch").addEventListener("click", () => {
    state.registerMode = !state.registerMode;
    $("auth-title").textContent = state.registerMode ? "Hesap oluştur" : "Giriş yap";
    $("auth-submit").textContent = state.registerMode ? "Kayıt ol" : "Giriş yap";
    $("auth-switch").textContent = state.registerMode ? "Zaten hesabım var" : "Hesap oluştur";
    $("password").autocomplete = state.registerMode ? "new-password" : "current-password";
    $("auth-error").textContent = "";
  });

  $("auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("auth-error").textContent = "";
    try {
      const payload = {
        username: $("username").value,
        password: $("password").value,
      };
      const path = state.registerMode ? "/api/auth/register" : "/api/auth/login";
      const data = await api(path, { method: "POST", body: JSON.stringify(payload) });
      setAuthed(data.user);
    } catch (error) {
      $("auth-error").textContent = error.message;
    }
  });

  $("logout-btn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    setAuthed(null);
  });

  $("app-nav").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-view]");
    if (btn) showView(btn.dataset.view);
  });

  $("device-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("device-error").textContent = "";
    try {
      await api("/api/devices", {
        method: "POST",
        body: JSON.stringify({
          name: $("device-name").value,
          type: $("device-type").value,
          plate: $("device-plate").value,
          speed_limit: $("device-speed").value,
        }),
      });
      event.target.reset();
      await refreshAll();
    } catch (error) {
      $("device-error").textContent = error.message;
    }
  });

  $("device-list").addEventListener("click", async (event) => {
    const copy = event.target.closest(".copy-share");
    const rotate = event.target.closest(".rotate-token");
    const remove = event.target.closest(".delete-device");
    try {
      if (copy) {
        await navigator.clipboard.writeText(copy.dataset.url);
        copy.textContent = "Kopyalandı";
      }
      if (rotate) {
        await api(`/api/devices/${rotate.dataset.id}/rotate-token`, { method: "POST", body: "{}" });
        await refreshAll();
      }
      if (remove && confirm("Bu cihaz silinsin mi?")) {
        await api(`/api/devices/${remove.dataset.id}`, { method: "DELETE" });
        await refreshAll();
      }
    } catch (error) {
      $("device-error").textContent = error.message;
    }
  });

  $("geofence-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("fence-error").textContent = "";
    try {
      await api("/api/geofences", {
        method: "POST",
        body: JSON.stringify({
          name: $("fence-name").value,
          device_id: $("fence-device").value || null,
          lat: Number($("fence-lat").value),
          lng: Number($("fence-lng").value),
          radius_m: Number($("fence-radius").value),
        }),
      });
      await refreshAll();
    } catch (error) {
      $("fence-error").textContent = error.message;
    }
  });

  $("geofence-list").addEventListener("click", async (event) => {
    const btn = event.target.closest(".delete-fence");
    if (!btn) return;
    await api(`/api/geofences/${btn.dataset.id}`, { method: "DELETE" });
    await refreshAll();
  });

  $("alert-list").addEventListener("click", async (event) => {
    const btn = event.target.closest(".read-alert");
    if (!btn) return;
    await api(`/api/alerts/${btn.dataset.id}/read`, { method: "POST", body: "{}" });
    await refreshAll();
  });

  $("read-all-btn").addEventListener("click", async () => {
    await api("/api/alerts/read-all", { method: "POST", body: "{}" });
    await refreshAll();
  });

  document.querySelectorAll(".history-range").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.hours = Number(btn.dataset.hours);
      document.querySelectorAll(".history-range").forEach((el) => el.classList.toggle("active", el === btn));
      refreshHistory();
    });
  });

  $("history-device").addEventListener("change", () => {
    state.historyDeviceId = $("history-device").value;
    refreshHistory();
  });

  $("test-location-btn").addEventListener("click", async () => {
    const id = $("history-device").value || state.devices[0]?.id;
    if (!id) {
      $("route-summary").textContent = "Önce bir cihaz ekleyin.";
      return;
    }
    $("test-location-btn").disabled = true;
    try {
      await api(`/api/devices/${id}/test-location`, { method: "POST", body: "{}" });
      await refreshAll();
    } catch (error) {
      $("route-summary").textContent = error.message;
    } finally {
      $("test-location-btn").disabled = false;
    }
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredPrompt = event;
  });

  $("install-btn").addEventListener("click", async () => {
    if (state.deferredPrompt) {
      state.deferredPrompt.prompt();
      await state.deferredPrompt.userChoice;
      state.deferredPrompt = null;
      return;
    }
    alert("Tarayıcı menüsünden “Ana ekrana ekle” veya “Uygulamayı yükle” seçeneğini kullanın.");
  });

  boot();
})();
