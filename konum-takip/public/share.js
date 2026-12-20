(() => {
  const token = location.pathname.split("/").filter(Boolean).pop();
  const statusEl = document.getElementById("share-status");
  const errorEl = document.getElementById("share-error");
  const banner = document.getElementById("share-banner");
  const startBtn = document.getElementById("start-share");
  const stopBtn = document.getElementById("stop-share");
  const nameEl = document.getElementById("share-device-name");

  let watchId = null;
  let wakeLock = null;
  let map = null;
  let marker = null;
  let batteryLevel = null;

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("konumtakip-theme", theme);
  }

  applyTheme(localStorage.getItem("konumtakip-theme") === "dark" ? "dark" : "light");
  document.getElementById("theme-toggle").addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });

  function ensureMap() {
    if (map || typeof L === "undefined") return;
    map = L.map("share-map").setView([41.0082, 28.9784], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap",
    }).addTo(map);
  }

  async function readBattery() {
    try {
      if (navigator.getBattery) {
        const battery = await navigator.getBattery();
        batteryLevel = Math.round(battery.level * 100);
      }
    } catch {
      batteryLevel = null;
    }
  }

  async function requestWakeLock() {
    try {
      if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    } catch {
      wakeLock = null;
    }
  }

  async function sendPosition(position) {
    const coords = position.coords;
    const payload = {
      lat: coords.latitude,
      lng: coords.longitude,
      accuracy: coords.accuracy,
      heading: coords.heading,
      altitude: coords.altitude,
      speed: coords.speed == null ? null : Math.round(coords.speed * 3.6 * 10) / 10,
      battery: batteryLevel,
      timestamp: new Date(position.timestamp).toISOString(),
    };
    const response = await fetch(`/api/ingest/${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Konum gönderilemedi.");
    }
    ensureMap();
    const latlng = [payload.lat, payload.lng];
    if (!marker) marker = L.marker(latlng).addTo(map);
    else marker.setLatLng(latlng);
    map.setView(latlng, Math.max(map.getZoom(), 15));
    statusEl.textContent = `Son gönderim: ${new Date().toLocaleTimeString("tr-TR")} · ±${Math.round(payload.accuracy || 0)} m`;
  }

  async function startShare() {
    errorEl.textContent = "";
    if (!navigator.geolocation) {
      errorEl.textContent = "Bu tarayıcı konum paylaşımını desteklemiyor.";
      return;
    }
    await readBattery();
    await requestWakeLock();
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        sendPosition(position).catch((error) => {
          errorEl.textContent = error.message;
        });
      },
      (error) => {
        errorEl.textContent = error.message || "Konum izni verilmedi.";
        stopShare();
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 }
    );
    banner.classList.remove("hidden");
    startBtn.classList.add("hidden");
    statusEl.textContent = "Konum izleniyor…";
  }

  function stopShare() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
    banner.classList.add("hidden");
    startBtn.classList.remove("hidden");
    statusEl.textContent = "Paylaşım durduruldu.";
  }

  startBtn.addEventListener("click", startShare);
  stopBtn.addEventListener("click", stopShare);
  banner.addEventListener("click", (event) => {
    if (event.target === stopBtn || event.target.closest("#stop-share")) return;
  });

  async function boot() {
    ensureMap();
    try {
      const response = await fetch(`/api/share/${encodeURIComponent(token)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Bağlantı geçersiz.");
      nameEl.textContent = data.device.name;
      document.title = `${data.device.name} · Konum paylaşımı`;
    } catch (error) {
      errorEl.textContent = error.message;
      startBtn.disabled = true;
    }
  }

  boot();
})();
