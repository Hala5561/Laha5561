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
    selectedDeviceId: "",
    map: null,
    markers: new Map(),
    fenceLayers: [],
    routeLine: null,
    refreshTimer: null,
    deferredPrompt: null,
    registerMode: false,
    editingDeviceId: "",
    fittedOnce: false,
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
    $("lookup-panel").classList.toggle("hidden", !user);
    $("view-giris").classList.toggle("active", !user);
    if (user) {
      showView("harita");
      startRefresh();
    } else {
      stopRefresh();
      closeDeviceModal();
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

  function compactPlate(value) {
    return String(value || "")
      .toLocaleUpperCase("tr-TR")
      .replace(/İ/g, "I")
      .replace(/[^A-Z0-9]/g, "");
  }

  function formatPlateInput(value) {
    const compact = compactPlate(value);
    const match = compact.match(/^(\d{0,2})([A-Z]{0,3})(\d{0,5}).*$/);
    if (!match) return compact;
    return [match[1], match[2], match[3]].filter(Boolean).join(" ");
  }

  function nationalMobileDigits(value) {
    let digits = String(value || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("0090")) digits = digits.slice(4);
    else if (digits.startsWith("90")) digits = digits.slice(2);
    if (digits.startsWith("0")) digits = digits.slice(1);
    return digits.slice(0, 10);
  }

  function formatPhoneInput(value) {
    const rawDigits = String(value || "").replace(/\D/g, "");
    if (!rawDigits) return "";
    const national = nationalMobileDigits(value);
    if (!national) return "0";
    let formatted = `0${national.slice(0, 3)}`;
    if (national.length > 3) formatted += ` ${national.slice(3, 6)}`;
    if (national.length > 6) formatted += ` ${national.slice(6, 8)}`;
    if (national.length > 8) formatted += ` ${national.slice(8, 10)}`;
    return formatted;
  }

  function looksLikePlate(value) {
    return /^\d{2}[A-Z]{1,3}\d{2,5}$/.test(compactPlate(value));
  }

  function looksLikePhone(value) {
    const national = nationalMobileDigits(value);
    return national.length === 10 && national.startsWith("5");
  }

  function plateBadge(device) {
    const plate = device.plate_number || device.plate;
    if (!plate) return "";
    return `<span class="plate-badge" title="Plaka">${escapeHtml(plate)}</span>`;
  }

  function phoneBadge(device) {
    if (!device.phone_number) return "";
    return `<span class="phone-badge" title="Cep telefonu">${escapeHtml(device.phone_number)}</span>`;
  }

  function identifierBadges(device) {
    return `${plateBadge(device)}${phoneBadge(device)}`;
  }

  function ensureMap() {
    if (state.map || typeof L === "undefined") return;
    state.map = L.map("map").setView([41.0082, 28.9784], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap",
    }).addTo(state.map);
  }

  function pinIcon(type, selected) {
    return L.divIcon({
      className: "",
      html: `<div class="pin${selected ? " selected" : ""}">${typeEmoji(type)}</div>`,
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
      const selected = device.id === state.selectedDeviceId;
      let marker = state.markers.get(device.id);
      if (!marker) {
        marker = L.marker(latlng, { icon: pinIcon(device.type, selected) }).addTo(state.map);
        marker.on("click", () => selectDevice(device.id, { pan: true }));
        state.markers.set(device.id, marker);
      } else {
        marker.setLatLng(latlng);
        marker.setIcon(pinIcon(device.type, selected));
      }
      marker.bindPopup(
        `<strong>${escapeHtml(device.name)}</strong><br>${escapeHtml(device.plate_number || device.phone_number || "")}<br>${escapeHtml(device.status_label)} · ${formatNum(device.last_speed, " km/s")}`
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
    if (located.length && !state.fittedOnce && !state.selectedDeviceId) {
      const bounds = L.latLngBounds(located.map((d) => [d.last_lat, d.last_lng]));
      state.map.fitBounds(bounds.pad(0.3), { maxZoom: 15 });
      state.fittedOnce = true;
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

  function liveStatusHtml(device) {
    if (!device) return "Bir cihaz seçin veya plaka / telefon ile arayın.";
    return `
      <article class="card selected-card">
        <h3>${typeEmoji(device.type)} ${escapeHtml(device.name)}</h3>
        <div class="badge-row">${identifierBadges(device)}<span class="badge ${escapeHtml(device.status)}">${escapeHtml(device.status_label)}</span></div>
        <div class="meta">
          <span>Hız: ${formatNum(device.last_speed, " km/s")}</span>
          <span>Pil: ${formatNum(device.last_battery, "%")}</span>
          <span>Son güncelleme: ${escapeHtml(formatWhen(device.last_seen))}</span>
          <span>Doğruluk: ${formatNum(device.last_accuracy, " m")}</span>
        </div>
      </article>`;
  }

  function renderLiveStatus() {
    const device = state.devices.find((item) => item.id === state.selectedDeviceId);
    $("live-status-card").innerHTML = liveStatusHtml(device);
    $("live-status-card").classList.toggle("muted", !device);
  }

  function renderMapList() {
    $("map-device-list").innerHTML = state.devices
      .map(
        (device) => `
        <article class="card ${device.id === state.selectedDeviceId ? "selected-card" : ""}" data-id="${escapeHtml(device.id)}">
          <h3>${typeEmoji(device.type)} ${escapeHtml(device.name)}</h3>
          <div class="badge-row">${identifierBadges(device)}<span class="badge ${escapeHtml(device.status)}">${escapeHtml(device.status_label)}</span></div>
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
    return `${location.origin}${device.share_path || device.share_url}`;
  }

  function ingestUrl(device) {
    return `${location.origin}/api/ingest/${device.share_token}`;
  }

  function inviteText(device) {
    return `Merhaba, KonumTakip üzerinden konumunu senin açık rızanla paylaşmanı rica ediyorum. Bağlantıyı kendi telefonunda açıp onaylarsan paylaşım başlar; ekranda her zaman "Konum paylaşımı aktif" bandı görünür. İstediğin anda durdurabilirsin: ${shareUrl(device)}`;
  }

  function inviteActions(device) {
    if (device.type !== "phone") {
      return `<button type="button" class="btn secondary copy-share" data-url="${escapeHtml(shareUrl(device))}">Linki Kopyala</button>`;
    }
    const national = nationalMobileDigits(device.phone_number || "");
    const text = encodeURIComponent(inviteText(device));
    const wa = national ? `https://wa.me/90${national}?text=${text}` : "";
    const sms = national ? `sms:+90${national}?body=${text}` : "";
    return `
      ${wa ? `<a class="btn" href="${escapeHtml(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp ile Davet Gönder</a>` : ""}
      ${sms ? `<a class="btn secondary" href="${escapeHtml(sms)}">SMS ile Davet Gönder</a>` : ""}
      <button type="button" class="btn secondary copy-share" data-url="${escapeHtml(shareUrl(device))}">Linki Kopyala</button>
    `;
  }

  function renderDevices() {
    $("device-list").innerHTML = state.devices
      .map(
        (device) => `
        <article class="card ${device.id === state.selectedDeviceId ? "selected-card" : ""}" data-id="${escapeHtml(device.id)}">
          <h3>${typeEmoji(device.type)} ${escapeHtml(device.name)}</h3>
          <div class="badge-row">${identifierBadges(device)}<span class="badge ${escapeHtml(device.status)}">${escapeHtml(device.status_label)}</span></div>
          <div class="meta">
            <span>Limit: ${formatNum(device.speed_limit, " km/s")}</span>
            <span>Hız: ${formatNum(device.last_speed, " km/s")}</span>
            <span>Pil: ${formatNum(device.last_battery, "%")}</span>
            <span>Doğruluk: ${formatNum(device.last_accuracy, " m")}</span>
            <span>Son görülme: ${escapeHtml(formatWhen(device.last_seen))}</span>
          </div>
          <p class="muted">Paylaşım: <code>${escapeHtml(shareUrl(device))}</code></p>
          <p class="muted">Webhook: <code>${escapeHtml(ingestUrl(device))}</code></p>
          ${
            device.type === "vehicle"
              ? `<p class="privacy-note">Bu plaka için GPS takip cihazı, Traccar Client veya OwnTracks’i yukarıdaki webhook adresine bağlayın.</p>`
              : `<p class="privacy-note">Davet, kişinin kendi telefonunda açık rıza vermesi içindir. Paylaşım başlayınca “Konum paylaşımı aktif” bandı görünür.</p>`
          }
          <div class="row">
            ${
              device.maps_url
                ? `<a class="btn secondary" href="${escapeHtml(device.maps_url)}" target="_blank" rel="noopener noreferrer">Google Maps</a>`
                : ""
            }
            ${inviteActions(device)}
            <button type="button" class="btn secondary edit-device" data-id="${escapeHtml(device.id)}">Düzenle</button>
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

  function selectDevice(id, { pan = false } = {}) {
    const device = state.devices.find((item) => item.id === id);
    if (!device) return;
    state.selectedDeviceId = device.id;
    state.historyDeviceId = device.id;
    if ($("history-device")) $("history-device").value = device.id;
    renderLiveStatus();
    renderMapList();
    renderDevices();
    renderMap();
    if (pan && state.map && device.last_lat != null && device.last_lng != null) {
      state.map.setView([device.last_lat, device.last_lng], 16);
      const marker = state.markers.get(device.id);
      if (marker) marker.openPopup();
    }
    refreshHistory();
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
    if (state.selectedDeviceId && !state.devices.some((d) => d.id === state.selectedDeviceId)) {
      state.selectedDeviceId = "";
    }
    fillDeviceSelects();
    renderDevices();
    renderGeofences();
    renderAlerts();
    renderMapList();
    renderLiveStatus();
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

  function syncDeviceFields() {
    const isPhone = $("device-type").value === "phone";
    $("vehicle-fields").classList.toggle("hidden", isPhone);
    $("phone-fields").classList.toggle("hidden", !isPhone);
  }

  function openDeviceModal({ device = null, type = "vehicle", plate = "", phone = "", name = "" } = {}) {
    state.editingDeviceId = device ? device.id : "";
    $("device-modal-title").textContent = device ? "Cihazı düzenle" : "Yeni araç veya telefon";
    $("device-submit").textContent = device ? "Kaydet" : "Cihaz ekle";
    $("device-name").value = device ? device.name : name;
    $("device-type").value = device ? device.type : type;
    $("device-plate").value = device ? device.plate_number || device.plate || "" : plate;
    $("device-phone").value = device ? device.phone_number || "" : phone;
    $("device-speed").value = device && device.speed_limit != null ? device.speed_limit : "";
    $("device-modal-error").textContent = "";
    syncDeviceFields();
    $("device-modal").classList.remove("hidden");
    $("device-name").focus();
  }

  function closeDeviceModal() {
    $("device-modal").classList.add("hidden");
    state.editingDeviceId = "";
    $("device-form").reset();
    $("device-modal-error").textContent = "";
  }

  function renderLookupMiss(query) {
    const plate = looksLikePlate(query);
    const phone = looksLikePhone(query);
    const formattedPlate = formatPlateInput(query);
    const formattedPhone = formatPhoneInput(query);
    $("lookup-result").classList.remove("hidden");
    $("lookup-result").innerHTML = `
      <p>Kayıtlı cihaz bulunamadı. Takip yalnızca sizin eklediğiniz plakalar ve konum paylaşımını onaylamış telefonlar için çalışır.</p>
      <div class="row">
        ${
          plate || !phone
            ? `<button type="button" class="btn" id="lookup-add-plate" data-plate="${escapeHtml(formattedPlate)}">Bu Plakayı Araç Olarak Ekle</button>`
            : ""
        }
        ${
          phone || !plate
            ? `<button type="button" class="btn secondary" id="lookup-invite-phone" data-phone="${escapeHtml(formattedPhone || query)}">Bu Numaraya Konum Daveti Gönder</button>`
            : ""
        }
      </div>`;
  }

  async function runLookup(query) {
    const q = String(query || "").trim();
    if (!q) return;
    $("lookup-result").classList.add("hidden");
    try {
      const data = await api(`/api/devices/lookup?q=${encodeURIComponent(q)}`);
      if (!data.found || !data.devices.length) {
        renderLookupMiss(q);
        return;
      }
      const device = data.devices[0];
      showView("harita");
      await refreshAll();
      selectDevice(device.id, { pan: true });
      $("lookup-result").classList.remove("hidden");
      $("lookup-result").innerHTML = `<p>${escapeHtml(device.name)} bulundu. Harita son konuma odaklandı.</p>`;
    } catch (error) {
      $("lookup-result").classList.remove("hidden");
      $("lookup-result").innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
    }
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

  $("lookup-form").addEventListener("submit", (event) => {
    event.preventDefault();
    runLookup($("lookup-query").value);
  });

  $("lookup-result").addEventListener("click", (event) => {
    const addPlate = event.target.closest("#lookup-add-plate");
    const invitePhone = event.target.closest("#lookup-invite-phone");
    if (addPlate) {
      openDeviceModal({ type: "vehicle", plate: addPlate.dataset.plate, name: addPlate.dataset.plate });
    }
    if (invitePhone) {
      openDeviceModal({
        type: "phone",
        phone: invitePhone.dataset.phone,
        name: invitePhone.dataset.phone,
      });
    }
  });

  $("add-device-btn").addEventListener("click", () => openDeviceModal());
  $("device-cancel").addEventListener("click", closeDeviceModal);
  $("device-modal").addEventListener("click", (event) => {
    if (event.target === $("device-modal")) closeDeviceModal();
  });
  $("device-type").addEventListener("change", syncDeviceFields);
  $("device-plate").addEventListener("input", () => {
    $("device-plate").value = formatPlateInput($("device-plate").value);
  });
  $("device-phone").addEventListener("input", () => {
    $("device-phone").value = formatPhoneInput($("device-phone").value);
  });

  $("device-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("device-modal-error").textContent = "";
    $("device-error").textContent = "";
    const payload = {
      name: $("device-name").value,
      type: $("device-type").value,
      plate_number: $("device-type").value === "vehicle" ? $("device-plate").value : "",
      phone_number: $("device-type").value === "phone" ? $("device-phone").value : "",
      speed_limit: $("device-speed").value,
    };
    try {
      const saved = state.editingDeviceId
        ? await api(`/api/devices/${state.editingDeviceId}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await api("/api/devices", {
            method: "POST",
            body: JSON.stringify(payload),
          });
      closeDeviceModal();
      await refreshAll();
      if (saved.device) {
        showView("cihazlar");
        selectDevice(saved.device.id, { pan: false });
      }
    } catch (error) {
      $("device-modal-error").textContent = error.message;
    }
  });

  $("device-list").addEventListener("click", async (event) => {
    const copy = event.target.closest(".copy-share");
    const rotate = event.target.closest(".rotate-token");
    const remove = event.target.closest(".delete-device");
    const edit = event.target.closest(".edit-device");
    const card = event.target.closest(".card[data-id]");
    try {
      if (copy) {
        await navigator.clipboard.writeText(copy.dataset.url);
        copy.textContent = "Kopyalandı";
        return;
      }
      if (edit) {
        const device = state.devices.find((item) => item.id === edit.dataset.id);
        if (device) openDeviceModal({ device });
        return;
      }
      if (rotate) {
        await api(`/api/devices/${rotate.dataset.id}/rotate-token`, { method: "POST", body: "{}" });
        await refreshAll();
        return;
      }
      if (remove && confirm("Bu cihaz silinsin mi?")) {
        await api(`/api/devices/${remove.dataset.id}`, { method: "DELETE" });
        await refreshAll();
        return;
      }
      if (card && !event.target.closest("a,button")) {
        showView("harita");
        selectDevice(card.dataset.id, { pan: true });
      }
    } catch (error) {
      $("device-error").textContent = error.message;
    }
  });

  $("map-device-list").addEventListener("click", (event) => {
    const card = event.target.closest(".card[data-id]");
    if (card) selectDevice(card.dataset.id, { pan: true });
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
    selectDevice(state.historyDeviceId, { pan: true });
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
      selectDevice(id, { pan: true });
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
