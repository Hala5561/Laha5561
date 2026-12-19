const EMOJIS = [
  "😀","😁","😂","🤣","😊","😍","😘","😜","🤗","🤔","😎","🥳","😢","😭","😡","😴",
  "👍","👎","👏","🙏","💪","🔥","✨","🎉","❤️","🧡","💛","💚","💙","💜","🤍","💯",
  "🌹","🌸","☀️","🌙","⭐","☕","🍀","🎁","🏠","👨‍👩‍👧‍👦","🫶","✅","📌","📷","📎","🎵",
];

const TRANSLATE_LANGS = [
  { id: "tr", label: "Türkçe" },
  { id: "en", label: "İngilizce" },
  { id: "de", label: "Almanca" },
  { id: "ar", label: "Arapça" },
  { id: "fr", label: "Fransızca" },
  { id: "ru", label: "Rusça" },
  { id: "es", label: "İspanyolca" },
  { id: "it", label: "İtalyanca" },
  { id: "nl", label: "Hollandaca" },
];

const PHOTO_LIMIT = 10 * 1024 * 1024;
const VIDEO_LIMIT = 25 * 1024 * 1024;
const AUDIO_LIMIT = 10 * 1024 * 1024;
const FILE_LIMIT = 8 * 1024 * 1024;

const state = {
  user: null,
  token: localStorage.getItem("sohbet_token") || "",
  chats: [],
  users: [],
  activeChatId: null,
  messages: [],
  replyTo: null,
  file: null,
  previewUrl: null,
  typing: {},
  socket: null,
  theme: localStorage.getItem("sohbet_theme") || "light",
  colorTheme: localStorage.getItem("sohbet_color") || "klasik",
  wallpaper: localStorage.getItem("sohbet_wallpaper") || "varsayilan",
  authTab: "login",
  needsSetup: false,
  demoEnabled: false,
  vibrate: localStorage.getItem("sohbet_vibrate") !== "0",
  sound: localStorage.getItem("sohbet_sound") !== "0",
  autoSpeak: localStorage.getItem("sohbet_autospeak") === "1",
  translateLang: localStorage.getItem("sohbet_translate_lang") || "tr",
  myStickers: [],
  customStickerCache: {},
  translations: {},
  sending: false,
  speakingId: null,
  deferredInstall: null,
  offline: typeof navigator !== "undefined" ? navigator.onLine === false : false,
  flushingOutbox: false,
  pushReady: false,
  appLocked: false,
  pinBuffer: "",
  lockMode: "app",
  pendingChatId: null,
  unlockedChats: new Set(),
};

const PIN_SALT_KEY = "sohbet_pin_salt";
const PIN_HASH_KEY = "sohbet_pin_hash";
const APP_LOCK_KEY = "sohbet_app_lock";
const LOCKED_CHATS_KEY = "sohbet_locked_chats";
let lockWaiter = null;

const recorder = {
  media: null,
  recorder: null,
  chunks: [],
  startedAt: 0,
  timer: null,
};

const $ = (sel) => document.querySelector(sel);
const authScreen = $("#auth-screen");
const messenger = $("#messenger");

function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2600);
}

function haptic(pattern) {
  if (!state.vibrate) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

const COLOR_THEMES = [
  { id: "klasik", label: "Klasik Yeşil", swatch: "#0f766e" },
  { id: "okyanus", label: "Okyanus Mavisi", swatch: "#0369a1" },
  { id: "mor", label: "Gece Moru", swatch: "#6d28d9" },
  { id: "gul", label: "Gül Kurusu", swatch: "#be123c" },
  { id: "gunbatimi", label: "Gün Batımı", swatch: "#c2410c" },
  { id: "amoled", label: "Koyu Gece (AMOLED)", swatch: "#000000" },
];

const WALLPAPERS = [
  { id: "varsayilan", label: "Varsayılan" },
  { id: "desen", label: "Klasik Desen" },
  { id: "gecis", label: "Yumuşak Geçiş" },
  { id: "yildiz", label: "Yıldızlı Gece" },
];

const STICKER_SHAPES = [
  { id: "round", label: "Yuvarlak" },
  { id: "square", label: "Kare" },
  { id: "heart", label: "Kalp" },
  { id: "star", label: "Yıldız" },
];

const STICKER_ANIMS = [
  { id: "bounce", label: "Zıpla" },
  { id: "pulse", label: "Nabız" },
  { id: "shake", label: "Sallan" },
  { id: "spin", label: "Dön" },
  { id: "glow", label: "Parla" },
  { id: "rainbow", label: "Gökkuşağı" },
];

const STICKER_GRADIENTS = [
  { from: "#0f766e", to: "#115e59", label: "Yeşil" },
  { from: "#0369a1", to: "#0ea5e9", label: "Mavi" },
  { from: "#6d28d9", to: "#a78bfa", label: "Mor" },
  { from: "#be123c", to: "#fb7185", label: "Gül" },
  { from: "#c2410c", to: "#f59e0b", label: "Gün batımı" },
  { from: "#0f172a", to: "#334155", label: "Gece" },
];

function applyTheme() {
  if (state.colorTheme === "amoled") state.theme = "dark";
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.color = state.colorTheme;
  document.documentElement.dataset.wallpaper = state.wallpaper;
  localStorage.setItem("sohbet_theme", state.theme);
  localStorage.setItem("sohbet_color", state.colorTheme);
  localStorage.setItem("sohbet_wallpaper", state.wallpaper);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && accent) meta.setAttribute("content", accent);
}

function playTone(freq = 880, duration = 0.12) {
  if (!state.sound) return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const t = ctx.currentTime;
    gain.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.start();
    osc.stop(t + duration + 0.02);
    osc.onended = () => ctx.close().catch(() => {});
    ctx.resume().catch(() => {});
  } catch { /* autoplay may be blocked */ }
}

function customStickerId(sticker) {
  return sticker?.id ? `custom:${sticker.id}` : "";
}

function findCustomSticker(stickerId, fallback) {
  if (fallback) return fallback;
  const id = String(stickerId || "").startsWith("custom:") ? String(stickerId).slice(7) : stickerId;
  return state.customStickerCache[id]
    || state.myStickers.find((item) => item.id === id)
    || null;
}

function rememberCustomSticker(sticker) {
  if (sticker?.id) state.customStickerCache[sticker.id] = sticker;
}

function initials(name) {
  return String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toLocaleUpperCase("tr-TR"))
    .join("");
}

function avatarHtml(person, sizeClass = "") {
  const name = person?.displayName || person?.name || "?";
  const color = person?.avatarColor || "#0f766e";
  const cls = sizeClass ? `avatar ${sizeClass}` : "avatar";
  if (person?.avatarUrl) {
    return `<span class="${cls}" style="background:${color}"><img src="${person.avatarUrl}" alt=""></span>`;
  }
  return `<span class="${cls}" style="background:${color}">${escapeHtml(initials(name))}</span>`;
}

function paintAvatar(el, person) {
  if (!el) return;
  const name = person?.displayName || person?.name || "?";
  el.style.background = person?.avatarColor || "#0f766e";
  if (person?.avatarUrl) {
    el.innerHTML = `<img src="${person.avatarUrl}" alt="">`;
  } else {
    el.textContent = initials(name);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

function formatDay(ts) {
  const date = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Bugün";
  if (date.toDateString() === yesterday.toDateString()) return "Dün";
  return date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
}

function formatLastSeen(ts) {
  if (!ts) return "Son görülme bilinmiyor";
  const date = new Date(ts);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `Son görülme bugün ${formatTime(ts)}`;
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Son görülme dün ${formatTime(ts)}`;
  return `Son görülme ${date.toLocaleDateString("tr-TR")} ${formatTime(ts)}`;
}

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function receiptLabel(receipt) {
  if (receipt === "read") return "✓✓";
  if (receipt === "delivered") return "✓✓";
  return "✓";
}

function makeClientId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `c-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isNetworkFailure(err) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const text = String(err?.message || err || "");
  return err?.name === "TypeError" || /failed to fetch|networkerror|load failed|offline|internet/i.test(text);
}

function sanitizePhone(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const plus = raw.startsWith("+") ? "+" : "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return "";
  return `${plus}${digits}`;
}

function telHref(phone) {
  const sanitized = sanitizePhone(phone);
  return sanitized ? `tel:${sanitized}` : "";
}

function peerPhone(chat = activeChat()) {
  return sanitizePhone(chat?.peer?.phone || "");
}

function isMissedCallMessage(msg) {
  return msg?.type === "call" && /Cevapsız/.test(String(msg.body || ""));
}

function missedCallKind(msg) {
  return /görüntülü/i.test(String(msg?.body || "")) ? "video" : "audio";
}

const OfflineStore = (() => {
  const DB_NAME = "sohbet-offline";
  const DB_VERSION = 1;
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(() => null);
    return dbPromise;
  }

  async function withStore(storeName, mode, fn) {
    const db = await openDb();
    if (!db) return fn(null);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      Promise.resolve(fn(store)).then((value) => {
        tx.oncomplete = () => resolve(value);
      }, reject);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  return {
    async get(key) {
      try {
        return await withStore("kv", "readonly", (store) => (store ? reqToPromise(store.get(key)) : null));
      } catch {
        try { return JSON.parse(localStorage.getItem(`sohbet_cache_${key}`) || "null"); } catch { return null; }
      }
    },
    async set(key, value) {
      try {
        await withStore("kv", "readwrite", (store) => {
          if (store) store.put(value, key);
        });
      } catch { /* ignore quota */ }
      try { localStorage.setItem(`sohbet_cache_${key}`, JSON.stringify(value)); } catch { /* ignore */ }
    },
    async remove(key) {
      try {
        await withStore("kv", "readwrite", (store) => {
          if (store) store.delete(key);
        });
      } catch { /* ignore */ }
      localStorage.removeItem(`sohbet_cache_${key}`);
    },
    async listOutbox() {
      try {
        const rows = await withStore("outbox", "readonly", (store) => (store ? reqToPromise(store.getAll()) : []));
        return (rows || []).sort((a, b) => a.createdAt - b.createdAt);
      } catch {
        try { return JSON.parse(localStorage.getItem("sohbet_outbox") || "[]"); } catch { return []; }
      }
    },
    async putOutbox(item) {
      try {
        await withStore("outbox", "readwrite", (store) => {
          if (store) store.put(item);
        });
      } catch { /* ignore */ }
      const rows = await this.listOutbox();
      const next = rows.filter((row) => row.id !== item.id).concat(item).sort((a, b) => a.createdAt - b.createdAt);
      try { localStorage.setItem("sohbet_outbox", JSON.stringify(next)); } catch { /* ignore */ }
    },
    async deleteOutbox(id) {
      try {
        await withStore("outbox", "readwrite", (store) => {
          if (store) store.delete(id);
        });
      } catch { /* ignore */ }
      const rows = (await this.listOutbox()).filter((row) => row.id !== id);
      try { localStorage.setItem("sohbet_outbox", JSON.stringify(rows)); } catch { /* ignore */ }
    },
    async clearAll() {
      try {
        const db = await openDb();
        if (db) {
          await new Promise((resolve) => {
            const tx = db.transaction(["kv", "outbox"], "readwrite");
            tx.objectStore("kv").clear();
            tx.objectStore("outbox").clear();
            tx.oncomplete = resolve;
            tx.onerror = resolve;
          });
        }
      } catch { /* ignore */ }
      Object.keys(localStorage).filter((key) => key.startsWith("sohbet_cache_")).forEach((key) => localStorage.removeItem(key));
      localStorage.removeItem("sohbet_outbox");
    },
  };
})();

function pendingFromOutbox(item) {
  return {
    id: item.id,
    clientId: item.id,
    chatId: item.chatId,
    senderId: state.user?.id,
    senderName: state.user?.displayName || "",
    type: item.type,
    body: item.type === "sticker" ? item.stickerId : item.body,
    stickerId: item.stickerId || null,
    customSticker: findCustomSticker(item.stickerId),
    pending: true,
    createdAt: item.createdAt,
    replyTo: item.replyTo || null,
  };
}

async function mergeOutboxMessages(chatId, messages) {
  const outbox = (await OfflineStore.listOutbox()).filter((item) => item.chatId === chatId);
  const merged = [...messages];
  for (const item of outbox) {
    if (!merged.some((msg) => msg.clientId === item.id || msg.id === item.id)) {
      merged.push(pendingFromOutbox(item));
    }
  }
  return merged.sort((a, b) => a.createdAt - b.createdAt);
}

function updateOfflineUi() {
  state.offline = navigator.onLine === false;
  const banner = $("#offline-banner");
  if (banner) banner.hidden = !state.offline;
  updateCallFallbackUi();
}

function updateCallFallbackUi() {
  const chat = activeChat();
  const phone = peerPhone(chat);
  const tel = telHref(phone);
  const pstn = $("#pstn-call-btn");
  if (pstn) {
    const show = Boolean(chat && chat.type === "direct" && tel);
    pstn.hidden = !show;
    pstn.classList.toggle("prominent", Boolean(show && (state.offline || chat?.peer?.online === false)));
    pstn.onclick = () => {
      if (tel) window.location.href = tel;
    };
  }
  const bar = $("#call-fallback-bar");
  if (!bar) return;
  const localOffline = state.offline || navigator.onLine === false;
  const peerOffline = Boolean(chat?.type === "direct" && chat.peer && chat.peer.online === false);
  if (!chat || chat.type !== "direct" || (!localOffline && !peerOffline)) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  if (tel) {
    const note = localOffline
      ? "İnternet yok. Uygulama içi arama yapılamaz."
      : "Kişi çevrimdışı. Bildirimle uyandırabilir veya normal hattan arayabilirsiniz.";
    bar.innerHTML = `<span>${note}</span><a class="btn primary" id="fallback-tel-btn" href="${tel}">Normal Hattan Ara</a>`;
    return;
  }
  bar.innerHTML = `<span>${localOffline
    ? "Uygulama içi arama için internet gerekli. Bu kişinin telefon numarası yok; Profil veya Ayarlar’dan eklenebilir."
    : "Kişi çevrimdışı. Telefon numarası kayıtlı değil; Profil veya Ayarlar’dan eklenebilir."}</span>`;
}

function promptOfflineCall(kind) {
  const chat = activeChat();
  const tel = telHref(chat?.peer?.phone);
  const kindLabel = kind === "video" ? "görüntülü" : "sesli";
  openModal("İnternet gerekli", `
    <div class="offline-call-prompt">
      <p>Uygulama içi ${kindLabel} arama için internet bağlantısı gerekli.</p>
      ${tel
        ? `<a class="btn primary" id="offline-tel-btn" href="${tel}">Normal Hattan Ara</a>`
        : `<p>Bu kişinin telefon numarası kayıtlı değil. Aile üyesi Profil veya Ayarlar’dan Telefon Numarası ekleyebilir.</p>`}
    </div>
  `);
}

function reportAppState() {
  if (!state.socket) return;
  state.socket.emit("app:state", {
    visible: document.visibilityState === "visible",
    chatId: state.activeChatId,
  });
}

function previewLabel(msg) {
  if (!msg) return "";
  if (msg.deleted) return "Bu mesaj silindi";
  if (msg.type === "image") return "Fotoğraf";
  if (msg.type === "video") return "Video";
  if (msg.type === "audio") return "🎤 Sesli mesaj";
  if (msg.type === "sticker") return "Sticker";
  if (msg.type === "file") return msg.attachment?.name || "Dosya";
  if (msg.type === "call") return msg.body || "Arama";
  return msg.body || "";
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, { credentials: "include", ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Bir hata oluştu.");
  return data;
}

function setAuthError(id, message) {
  const el = $(id);
  el.hidden = !message;
  el.textContent = message || "";
}

function showAuth() {
  authScreen.hidden = false;
  messenger.hidden = true;
  disconnectSocket();
}

function showMessenger() {
  authScreen.hidden = true;
  messenger.hidden = false;
  const isAdmin = Boolean(state.user?.isAdmin);
  $("#rail-admin").hidden = !isAdmin;
  $("#sidebar-admin").hidden = !isAdmin;
  renderRailAvatar();
  updateLockButtons();
}

function paintProfileButton(btn) {
  if (!btn) return;
  btn.innerHTML = state.user?.avatarUrl
    ? `<img src="${state.user.avatarUrl}" alt="">`
    : escapeHtml(initials(state.user?.displayName));
  btn.style.background = state.user?.avatarColor || "#0f766e";
}

function renderRailAvatar() {
  paintProfileButton($("#open-profile"));
  paintProfileButton($("#sidebar-profile"));
}

function activeChat() {
  return state.chats.find((chat) => chat.id === state.activeChatId) || null;
}

function typingInfo(chatId) {
  return state.typing[chatId] || null;
}

function typingText(chat, info) {
  if (!info) return "";
  if (info.kind === "recording") {
    return chat?.type === "group" ? `${info.displayName} ses kaydediyor...` : "ses kaydediyor...";
  }
  return chat?.type === "group" ? `${info.displayName} yazıyor...` : "yazıyor...";
}

function pinEnabled() {
  return Boolean(localStorage.getItem(PIN_HASH_KEY) && localStorage.getItem(PIN_SALT_KEY));
}

function appLockEnabled() {
  return pinEnabled() && localStorage.getItem(APP_LOCK_KEY) !== "0";
}

function lockedChatIds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCKED_CHATS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function persistLockedChats(ids) {
  localStorage.setItem(LOCKED_CHATS_KEY, JSON.stringify([...new Set(ids.map(String))]));
}

function isChatLocked(chatId) {
  return lockedChatIds().includes(String(chatId)) && !state.unlockedChats.has(String(chatId));
}

function disappearingText(seconds) {
  if (Number(seconds) === 86400) return "24 saat";
  if (Number(seconds) === 604800) return "7 gün";
  return "Kapalı";
}

function visibleMessages(list) {
  const stamp = Date.now();
  return (list || []).filter((msg) => !msg.expiresAt || msg.expiresAt > stamp);
}

async function hashPin(pin, salt) {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(salt), iterations: 120000, hash: "SHA-256" },
    material,
    256
  );
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function savePin(pin) {
  const salt = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const hash = await hashPin(pin, salt);
  localStorage.setItem(PIN_SALT_KEY, salt);
  localStorage.setItem(PIN_HASH_KEY, hash);
  localStorage.setItem(APP_LOCK_KEY, "1");
}

async function verifyPin(pin) {
  const salt = localStorage.getItem(PIN_SALT_KEY);
  const expected = localStorage.getItem(PIN_HASH_KEY);
  if (!salt || !expected || !/^\d{4}$/.test(pin)) return false;
  return (await hashPin(pin, salt)) === expected;
}

function clearPin() {
  localStorage.removeItem(PIN_SALT_KEY);
  localStorage.removeItem(PIN_HASH_KEY);
  localStorage.removeItem(APP_LOCK_KEY);
  localStorage.removeItem(LOCKED_CHATS_KEY);
  state.unlockedChats = new Set();
}

function updateLockButtons() {
  const show = Boolean(state.user) && appLockEnabled();
  const rail = $("#rail-lock");
  const sidebar = $("#sidebar-lock");
  if (rail) rail.hidden = !show;
  if (sidebar) sidebar.hidden = !show;
}

function renderPinDots() {
  const dots = $("#lock-dots");
  if (!dots) return;
  [...dots.querySelectorAll("i")].forEach((dot, index) => {
    dot.classList.toggle("filled", index < state.pinBuffer.length);
  });
}

function setLockError(message) {
  const el = $("#lock-error");
  if (!el) return;
  el.hidden = !message;
  el.textContent = message || "";
}

function hideLockOverlay() {
  const overlay = $("#lock-overlay");
  if (overlay) overlay.hidden = true;
  state.pinBuffer = "";
  state.appLocked = false;
  renderPinDots();
  setLockError("");
}

function showLockOverlay({ title, copy, cancelable = false, mode = "app" } = {}) {
  state.lockMode = mode;
  state.pinBuffer = "";
  $("#lock-title").textContent = title || "Sohbet Kilitli";
  $("#lock-copy").textContent = copy || "Devam etmek için 4 haneli PIN kodunuzu girin.";
  $("#lock-cancel").hidden = !cancelable;
  $("#lock-overlay").hidden = false;
  setLockError("");
  renderPinDots();
  if (mode === "app") state.appLocked = true;
}

function waitForPin(options) {
  return new Promise((resolve) => {
    lockWaiter = resolve;
    showLockOverlay(options);
  });
}

async function finishPinEntry(success) {
  const waiter = lockWaiter;
  lockWaiter = null;
  hideLockOverlay();
  if (waiter) waiter(success);
}

async function handlePinDigit(value) {
  if ($("#lock-overlay").hidden) return;
  if (value === "cancel") {
    await finishPinEntry(false);
    return;
  }
  if (value === "back") {
    state.pinBuffer = state.pinBuffer.slice(0, -1);
    renderPinDots();
    return;
  }
  if (!/^\d$/.test(value) || state.pinBuffer.length >= 4) return;
  state.pinBuffer += value;
  renderPinDots();
  if (state.pinBuffer.length < 4) return;
  const ok = await verifyPin(state.pinBuffer);
  if (!ok) {
    state.pinBuffer = "";
    renderPinDots();
    setLockError("PIN hatalı. Lütfen tekrar deneyin.");
    haptic([40, 40, 40]);
    return;
  }
  if (state.lockMode === "chat" && state.pendingChatId) {
    state.unlockedChats.add(String(state.pendingChatId));
  }
  await finishPinEntry(true);
}

async function requirePin(options) {
  if (!pinEnabled()) {
    toast("Önce Ayarlar’dan 4 haneli bir PIN oluşturun.");
    return false;
  }
  return waitForPin(options);
}

async function lockApp() {
  if (!appLockEnabled() || !state.user) return;
  if (state.appLocked && !$("#lock-overlay").hidden) return;
  state.unlockedChats = new Set();
  closeModal();
  await waitForPin({
    title: "Sohbet Kilitli",
    copy: "Devam etmek için 4 haneli PIN kodunuzu girin.",
    cancelable: false,
    mode: "app",
  });
}

async function toggleChatLock(chatId) {
  const id = String(chatId || "");
  if (!id) return;
  if (!pinEnabled()) {
    toast("Sohbeti kilitlemek için önce Ayarlar’dan PIN oluşturun.");
    openSettings();
    return;
  }
  const locked = lockedChatIds().includes(id);
  const ok = await requirePin({
    title: locked ? "Sohbet Kilidini Aç" : "Sohbeti Kilitle",
    copy: locked ? "Kilidi kaldırmak için PIN girin." : "Bu sohbeti kilitlemek için PIN girin.",
    cancelable: true,
    mode: "verify",
  });
  if (!ok) return;
  if (locked) {
    persistLockedChats(lockedChatIds().filter((item) => item !== id));
    state.unlockedChats.delete(id);
    toast("Sohbet kilidi açıldı.");
  } else {
    persistLockedChats([...lockedChatIds(), id]);
    state.unlockedChats.delete(id);
    toast("Sohbet kilitlendi.");
    if (state.activeChatId === id) {
      state.activeChatId = null;
      renderConversation();
    }
  }
  renderChatList();
}

async function downloadBackup(scope) {
  const path = scope === "family" ? "/api/backup/export?scope=family" : "/api/backup/export";
  const headers = {};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { credentials: "include", headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Yedek indirilemedi.");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = scope === "family" ? "sohbet-aile-yedek.json" : "sohbet-yedek.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderChatList() {
  const q = $("#chat-search").value.trim().toLocaleLowerCase("tr-TR");
  const list = $("#chat-list");
  const chats = state.chats.filter((chat) => {
    if (!q) return true;
    const preview = isChatLocked(chat.id) ? "" : (chat.lastMessage?.body || "");
    return `${chat.name} ${preview} ${chat.peer?.handle || ""}`
      .toLocaleLowerCase("tr-TR")
      .includes(q);
  });
  const people = q
    ? state.users.filter((user) =>
        `${user.displayName} ${user.handle}`.toLocaleLowerCase("tr-TR").includes(q)
      )
    : [];

  if (!chats.length && !people.length) {
    list.innerHTML = `<p class="hero-copy" style="padding:1rem">Sonuç yok. Yeni bir sohbet başlatabilirsiniz.</p>`;
    return;
  }

  const chatHtml = chats.map((chat) => {
    const typing = typingInfo(chat.id);
    const locked = isChatLocked(chat.id);
    const preview = locked
      ? "🔒 Kilitli sohbet"
      : typing
        ? typingText(chat, typing)
        : chat.lastMessage
          ? `${chat.lastMessage.senderId === state.user.id ? "Siz: " : ""}${chat.lastMessage.body}`
          : "Henüz mesaj yok";
    const person = chat.peer || { displayName: chat.name, avatarColor: "#0f766e" };
    return `
      <button type="button" class="chat-item ${chat.id === state.activeChatId ? "active" : ""} ${locked ? "locked" : ""}" data-chat-id="${chat.id}">
        ${avatarHtml(person)}
        <span class="meta">
          <strong>${escapeHtml(chat.name)}</strong>
          <p class="${typing ? "typing-preview" : ""}">${escapeHtml(preview)}</p>
        </span>
        <span class="chat-side">
          <div>${chat.lastMessage ? formatTime(chat.lastMessage.createdAt) : ""}</div>
          ${chat.unread ? `<span class="badge">${chat.unread}</span>` : ""}
        </span>
      </button>`;
  }).join("");

  const peopleHtml = people.length
    ? `<p class="eyebrow" style="padding:0.8rem 0.6rem 0.3rem">Kişiler</p>` +
      people.map((user) => `
        <button type="button" class="user-row" data-user-id="${user.id}">
          ${avatarHtml(user)}
          <span class="meta">
            <strong>${escapeHtml(user.displayName)}</strong>
            <p>@${escapeHtml(user.handle)}</p>
          </span>
        </button>`).join("")
    : "";

  list.innerHTML = chatHtml + peopleHtml;
}

function chatStatusText(chat) {
  if (!chat) return "";
  const typing = typingInfo(chat.id);
  if (typing) return typingText(chat, typing);
  if (chat.type === "group") return `${chat.members.length} üye`;
  if (chat.peer?.online) return "Çevrimiçi";
  return formatLastSeen(chat.peer?.lastSeen);
}

function mediaSrc(msg) {
  return msg.localUrl || msg.attachment?.url || "";
}

function renderMedia(msg) {
  if (msg.deleted) return `<p><em>Bu mesaj silindi</em></p>`;
  if (msg.type === "sticker") {
    const stickerId = msg.stickerId || msg.body;
    if (String(stickerId || "").startsWith("custom:") || msg.customSticker) {
      const custom = findCustomSticker(stickerId, msg.customSticker);
      if (custom) rememberCustomSticker(custom);
      const html = custom ? window.SohbetStickers?.renderCustom(custom) : "";
      return `<div class="sticker-bubble" title="${escapeHtml(custom?.caption || "Özel çıkartma")}">${html || "✨"}</div>`;
    }
    return `<div class="sticker-bubble" title="${escapeHtml(window.SohbetStickers?.label(stickerId) || "Sticker")}">${window.SohbetStickers?.render(stickerId) || ""}</div>`;
  }
  if (msg.type === "image" && (msg.attachment || msg.localUrl)) {
    return `<img class="inline-image" src="${mediaSrc(msg)}" alt="${escapeHtml(msg.attachment?.name || "Fotoğraf")}">${msg.pending ? `<p class="upload-state">Gönderiliyor...</p>` : ""}`;
  }
  if (msg.type === "video" && (msg.attachment || msg.localUrl)) {
    return `<div class="video-wrap">
      <video class="inline-video" src="${mediaSrc(msg)}" controls playsinline preload="metadata"></video>
      <button type="button" class="media-expand" data-video-src="${mediaSrc(msg)}">Büyüt</button>
      ${msg.pending ? `<p class="upload-state">Gönderiliyor...</p>` : ""}
    </div>`;
  }
  if (msg.type === "audio" && (msg.attachment || msg.localUrl)) {
    return `<div class="voice-player" data-audio-src="${mediaSrc(msg)}">
      <button type="button" class="voice-play" aria-label="Oynat">▶</button>
      <input class="voice-seek" type="range" min="0" max="100" value="0" />
      <span class="voice-time">0:00</span>
      <audio preload="metadata" src="${mediaSrc(msg)}"></audio>
      ${msg.pending ? `<p class="upload-state">Gönderiliyor...</p>` : ""}
    </div>`;
  }
  if (msg.attachment) {
    return `<a class="file-card" href="${msg.attachment.url}" target="_blank" rel="noopener">📎 ${escapeHtml(msg.attachment.name || "Dosya")}</a>`;
  }
  return "";
}

function renderConversation() {
  const chat = activeChat();
  $("#empty-state").hidden = Boolean(chat);
  $("#chat-pane").hidden = !chat;
  messenger.classList.toggle("chat-open", Boolean(chat));
  window.SohbetCalls?.updateHeaderButtons();
  if (!chat) return;

  $("#chat-title").textContent = chat.name;
  $("#chat-status").textContent = chatStatusText(chat);
  const person = chat.peer || { displayName: chat.name, avatarColor: "#0f766e" };
  paintAvatar($("#chat-avatar"), person);
  updateCallFallbackUi();
  const disappearBadge = $("#chat-disappear-badge");
  if (disappearBadge) {
    const seconds = Number(chat.disappearingSeconds) || 0;
    disappearBadge.hidden = !seconds;
    disappearBadge.textContent = seconds ? `⏱️ Kaybolan mesajlar: ${disappearingText(seconds)}` : "";
  }
  const lockBtn = $("#chat-lock-btn");
  if (lockBtn) {
    const locked = lockedChatIds().includes(String(chat.id));
    lockBtn.title = locked ? "Sohbet Kilidini Aç" : "Sohbeti Kilitle";
    lockBtn.setAttribute("aria-label", lockBtn.title);
  }

  const list = $("#message-list");
  let lastDay = "";
  state.messages = visibleMessages(state.messages);
  list.innerHTML = state.messages.map((msg) => {
    const day = formatDay(msg.createdAt);
    const chip = day !== lastDay ? `<div class="day-chip">${escapeHtml(day)}</div>` : "";
    lastDay = day;
    if (msg.type === "system") {
      return `${chip}<div class="bubble-row system"><div class="bubble system">${escapeHtml(msg.body)}</div></div>`;
    }
    if (msg.type === "call") {
      const missed = isMissedCallMessage(msg);
      const callback = missed
        ? `<button type="button" class="btn primary missed-callback" data-callback-kind="${missedCallKind(msg)}">Geri Ara</button>`
        : "";
      return `${chip}<div class="bubble-row system"><div class="bubble system call-log ${missed ? "missed-call-card" : ""}"><span>${escapeHtml(msg.body)}</span>${callback}</div></div>`;
    }
    const mine = msg.senderId === state.user.id;
    const quote = msg.replyTo
      ? `<div class="quote"><strong>${escapeHtml(msg.replyTo.senderName)}</strong><p>${escapeHtml(previewLabel(msg.replyTo))}</p></div>`
      : "";
    let content = renderMedia(msg);
    if (!msg.deleted && msg.body && msg.type !== "sticker") content += `<p>${escapeHtml(msg.body)}</p>`;
    const tools = !msg.deleted && msg.type === "text" && msg.body
      ? `<div class="bubble-tools">
          <button type="button" class="speak-btn" data-speak="${msg.id}" title="${state.speakingId === msg.id ? "Durdur" : "Dinle"}">${state.speakingId === msg.id ? "⏹ Durdur" : "🔊 Dinle"}</button>
          <button type="button" class="translate-btn" data-translate="${msg.id}">🌐 Çevir</button>
        </div>`
      : "";
    const translated = state.translations[msg.id];
    const translationHtml = translated && !translated.hidden
      ? `<div class="translation-box">
          <small>Çeviri · ${escapeHtml(TRANSLATE_LANGS.find((item) => item.id === translated.lang)?.label || translated.lang)}</small>
          <p>${escapeHtml(translated.text)}</p>
          <div class="bubble-tools">
            <button type="button" class="translate-btn" data-translate-hide="${msg.id}">Gizle</button>
            <select data-translate-lang="${msg.id}">
              ${TRANSLATE_LANGS.map((item) => `<option value="${item.id}" ${item.id === translated.lang ? "selected" : ""}>${item.label}</option>`).join("")}
            </select>
          </div>
        </div>`
      : translated?.hidden
        ? `<button type="button" class="translate-btn" data-translate="${msg.id}">Çeviriyi göster</button>`
        : "";
    const checks = mine && !msg.deleted && msg.pending
      ? `<span class="checks pending" title="Bekliyor">🕒 Bekliyor</span>`
      : mine && !msg.deleted && !msg.pending
        ? `<span class="checks ${msg.receipt === "read" ? "read" : ""}" title="${msg.receipt === "read" ? "Okundu" : msg.receipt === "delivered" ? "İletildi" : "Gönderildi"}">${receiptLabel(msg.receipt)}</span>`
        : "";
    const actions = msg.deleted || msg.pending
      ? ""
      : `<div class="msg-actions">
          <button type="button" data-reply="${msg.id}">Yanıtla</button>
          ${mine ? `<button type="button" data-delete="${msg.id}">Sil</button>` : ""}
        </div>`;
    const stickerClass = msg.type === "sticker" ? " sticker-wrap" : "";
    return `${chip}
      <div class="bubble-row ${mine ? "mine" : ""}">
        <div class="bubble${stickerClass}">
          ${!mine && chat.type === "group" ? `<div class="sender-name">${escapeHtml(msg.senderName)}</div>` : ""}
          ${quote}
          ${content}
          ${tools}
          ${translationHtml}
          <div class="bubble-meta"><span>${formatTime(msg.createdAt)}</span>${checks}</div>
          ${actions}
        </div>
      </div>`;
  }).join("");
  list.scrollTop = list.scrollHeight;
  bindVoicePlayers();

  const typing = typingInfo(chat.id);
  $("#typing-bar").hidden = !typing;
  $("#typing-label").textContent = typing ? typingText(chat, typing) : "";
}

function renderReplyBar() {
  const bar = $("#reply-bar");
  if (!state.replyTo) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $("#reply-name").textContent = state.replyTo.senderName;
  $("#reply-text").textContent = previewLabel(state.replyTo);
}

function revokePreview() {
  if (state.previewUrl) {
    URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
  }
}

function renderAttachPreview() {
  const box = $("#attach-preview");
  if (!state.file) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  const kind = classifyLocalFile(state.file);
  let preview = `<p>${escapeHtml(state.file.name)}</p>`;
  if (kind === "image" && state.previewUrl) preview = `<img src="${state.previewUrl}" alt=""><p>${escapeHtml(state.file.name)}</p>`;
  if (kind === "video" && state.previewUrl) preview = `<video src="${state.previewUrl}" muted playsinline preload="metadata"></video><p>${escapeHtml(state.file.name)}</p>`;
  box.innerHTML = `${preview}<button type="button" class="icon-btn" id="clear-file">Kaldır</button>`;
  $("#clear-file").onclick = () => {
    state.file = null;
    revokePreview();
    $("#file-input").value = "";
    renderAttachPreview();
  };
}

function upsertChat(chat) {
  const idx = state.chats.findIndex((item) => item.id === chat.id);
  if (idx >= 0) state.chats[idx] = chat;
  else state.chats.unshift(chat);
  state.chats.sort((a, b) => (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt));
  renderChatList();
  if (state.activeChatId === chat.id) renderConversation();
  OfflineStore.set("chats", state.chats).catch(() => {});
}

async function loadChats() {
  try {
    const data = await api("/api/chats");
    state.chats = data.chats;
    await OfflineStore.set("chats", data.chats);
  } catch (err) {
    const cached = await OfflineStore.get("chats");
    if (cached) state.chats = cached;
    else if (!isNetworkFailure(err)) throw err;
  }
  renderChatList();
}

async function loadUsers() {
  try {
    const data = await api("/api/users");
    state.users = data.users;
    await OfflineStore.set("users", data.users);
  } catch (err) {
    const cached = await OfflineStore.get("users");
    if (cached) state.users = cached;
    else if (!isNetworkFailure(err)) throw err;
  }
}

async function openChat(chatId) {
  if (isChatLocked(chatId)) {
    state.pendingChatId = chatId;
    const ok = await requirePin({
      title: "Sohbet Kilitli",
      copy: "Bu sohbeti açmak için PIN kodunuzu girin.",
      cancelable: true,
      mode: "chat",
    });
    state.pendingChatId = null;
    if (!ok) return;
  }
  state.activeChatId = chatId;
  state.replyTo = null;
  state.file = null;
  revokePreview();
  $("#emoji-picker").hidden = true;
  $("#sticker-picker").hidden = true;
  $("#message-search-wrap").hidden = true;
  $("#message-search").value = "";
  renderReplyBar();
  renderAttachPreview();
  try {
    const data = await api(`/api/chats/${chatId}/messages`);
    state.messages = visibleMessages(await mergeOutboxMessages(chatId, data.messages));
    await OfflineStore.set(`messages:${chatId}`, data.messages);
    await api(`/api/chats/${chatId}/read`, { method: "POST" }).catch(() => {});
    state.socket?.emit("chat:read", { chatId });
  } catch (err) {
    const cached = await OfflineStore.get(`messages:${chatId}`);
    if (!cached && !isNetworkFailure(err)) throw err;
    state.messages = visibleMessages(await mergeOutboxMessages(chatId, cached || []));
  }
  renderChatList();
  renderConversation();
  updateCallFallbackUi();
  reportAppState();
}

async function startDirect(userId) {
  const data = await api("/api/chats/direct", { method: "POST", body: { userId } });
  upsertChat(data.chat);
  closeModal();
  await openChat(data.chat.id);
}

function speechSupported() {
  return typeof window.speechSynthesis !== "undefined" && typeof window.SpeechSynthesisUtterance !== "undefined";
}

function pickTurkishVoice() {
  if (!speechSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return voices.find((voice) => voice.lang === "tr-TR")
    || voices.find((voice) => String(voice.lang || "").toLowerCase().startsWith("tr"))
    || null;
}

function stopSpeech() {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
  state.speakingId = null;
}

function speakText(text, messageId) {
  if (!speechSupported()) {
    toast("Bu cihazda sesli okuma desteklenmiyor.");
    return;
  }
  if (state.speakingId === messageId) {
    stopSpeech();
    renderConversation();
    return;
  }
  stopSpeech();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "tr-TR";
  const voice = pickTurkishVoice();
  if (voice) utter.voice = voice;
  utter.onend = () => {
    if (state.speakingId === messageId) {
      state.speakingId = null;
      renderConversation();
    }
  };
  utter.onerror = () => {
    state.speakingId = null;
  };
  state.speakingId = messageId;
  window.speechSynthesis.speak(utter);
  renderConversation();
}

function maybeAutoSpeak(message) {
  if (!state.autoSpeak || message.senderId === state.user.id) return;
  if (message.chatId !== state.activeChatId) return;
  if (message.type !== "text" || !message.body || message.deleted) return;
  speakText(`${message.senderName}: ${message.body}`, message.id);
}

function connectSocket() {
  disconnectSocket();
  state.socket = io({ auth: { token: state.token } });
  window.SohbetCalls?.bindSocket(state.socket);
  state.socket.on("connect", () => {
    reportAppState();
    flushOutbox().catch(() => {});
    loadChats().catch(() => {});
  });
  state.socket.on("message:new", async (message) => {
    if (message.chatId === state.activeChatId) {
      if (message.clientId) {
        state.messages = state.messages.filter((item) => item.clientId !== message.clientId && item.id !== message.clientId);
      } else if (message.senderId === state.user.id) {
        state.messages = state.messages.filter((item) => !(item.pending && item.type === message.type && !item.clientId));
      }
      if (!state.messages.some((item) => item.id === message.id)) state.messages.push(message);
      state.messages = visibleMessages(state.messages);
      renderConversation();
      OfflineStore.get(`messages:${message.chatId}`).then((cached) => {
        const next = [...(cached || []).filter((item) => item.id !== message.id), message];
        OfflineStore.set(`messages:${message.chatId}`, next);
      }).catch(() => {});
      if (message.senderId !== state.user.id) {
        haptic([60]);
        playTone(880, 0.12);
        maybeAutoSpeak(message);
        await api(`/api/chats/${message.chatId}/read`, { method: "POST" }).catch(() => {});
      }
    } else {
      if (message.senderId !== state.user.id) {
        haptic([40]);
        playTone(740, 0.1);
      }
      OfflineStore.get(`messages:${message.chatId}`).then((cached) => {
        if (!cached) return;
        if (!cached.some((item) => item.id === message.id)) {
          OfflineStore.set(`messages:${message.chatId}`, [...cached, message]);
        }
      }).catch(() => {});
    }
  });
  state.socket.on("message:deleted", (message) => {
    state.messages = state.messages.map((item) => (item.id === message.id ? message : item));
    if (message.chatId === state.activeChatId) renderConversation();
  });
  state.socket.on("receipt", ({ messageId, chatId, receipt }) => {
    if (chatId !== state.activeChatId) return;
    state.messages = state.messages.map((item) => (item.id === messageId ? { ...item, receipt } : item));
    renderConversation();
  });
  state.socket.on("typing", ({ chatId, displayName, isTyping, kind }) => {
    if (isTyping) state.typing[chatId] = { displayName, kind: kind === "recording" ? "recording" : "typing" };
    else delete state.typing[chatId];
    renderChatList();
    if (chatId === state.activeChatId) renderConversation();
  });
  state.socket.on("presence", ({ userId, online, lastSeen }) => {
    state.users = state.users.map((user) => (user.id === userId ? { ...user, online, lastSeen } : user));
    state.chats = state.chats.map((chat) => {
      if (chat.peer?.id === userId) return { ...chat, peer: { ...chat.peer, online, lastSeen } };
      return {
        ...chat,
        members: chat.members.map((member) => (member.id === userId ? { ...member, online, lastSeen } : member)),
      };
    });
    renderChatList();
    renderConversation();
  });
  state.socket.on("chat:upsert", (chat) => {
    upsertChat(chat);
    OfflineStore.set("chats", state.chats).catch(() => {});
  });
  state.socket.on("chat:disappearing", ({ chatId, disappearingSeconds }) => {
    state.chats = state.chats.map((chat) => (
      chat.id === chatId ? { ...chat, disappearingSeconds } : chat
    ));
    if (state.activeChatId === chatId) renderConversation();
    renderChatList();
  });
  state.socket.on("messages:expired", ({ chatId, messageIds }) => {
    const ids = new Set(messageIds || []);
    if (chatId === state.activeChatId) {
      state.messages = state.messages.filter((msg) => !ids.has(msg.id));
      renderConversation();
    }
    OfflineStore.get(`messages:${chatId}`).then((cached) => {
      if (!cached) return;
      OfflineStore.set(`messages:${chatId}`, cached.filter((msg) => !ids.has(msg.id)));
    }).catch(() => {});
  });
  state.socket.on("session:ended", (payload) => {
    toast(payload.reason || "Oturum sona erdi.");
    logout(false);
  });
}

function disconnectSocket() {
  stopSpeech();
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
}

function closeModal() {
  $("#modal-root").innerHTML = "";
}

function openModal(title, bodyHtml) {
  $("#modal-root").innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="icon-btn" id="modal-close">Kapat</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>`;
  $("#modal-close").onclick = closeModal;
  $("#modal-backdrop").addEventListener("click", (event) => {
    if (event.target.id === "modal-backdrop") closeModal();
  });
}

async function openNewChat() {
  await loadUsers();
  openModal("Yeni Sohbet", `
    <label class="search-box" style="padding:0">Kişi ara
      <input id="user-search" type="search" placeholder="Ad veya kullanıcı adı">
    </label>
    <div id="user-pick-list"></div>
  `);
  const render = () => {
    const q = $("#user-search").value.trim().toLocaleLowerCase("tr-TR");
    const users = state.users.filter((user) => `${user.displayName} ${user.handle}`.toLocaleLowerCase("tr-TR").includes(q));
    $("#user-pick-list").innerHTML = users.map((user) => `
      <button type="button" class="user-row" data-user-id="${user.id}">
        ${avatarHtml(user)}
        <span class="meta"><strong>${escapeHtml(user.displayName)}</strong><p>@${escapeHtml(user.handle)}</p></span>
      </button>`).join("") || "<p>Kişi bulunamadı.</p>";
  };
  $("#user-search").oninput = render;
  $("#user-pick-list").onclick = (event) => {
    const btn = event.target.closest("[data-user-id]");
    if (btn) startDirect(btn.dataset.userId).catch((err) => toast(err.message));
  };
  render();
}

async function openNewGroup() {
  await loadUsers();
  openModal("Yeni Grup", `
    <form id="group-form" class="stack-form">
      <label>Grup adı<input name="name" required maxlength="60" placeholder="ör. Aile Grubu"></label>
      <div class="member-pick">
        ${state.users.map((user) => `
          <label><input type="checkbox" name="member" value="${user.id}"> ${avatarHtml(user)} <span>${escapeHtml(user.displayName)}</span></label>
        `).join("")}
      </div>
      <button class="btn primary" type="submit">Grubu Oluştur</button>
    </form>
  `);
  $("#group-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    const memberIds = [...form.querySelectorAll("input[name=member]:checked")].map((el) => el.value);
    try {
      const data = await api("/api/chats/group", {
        method: "POST",
        body: { name: form.name.value, memberIds },
      });
      upsertChat(data.chat);
      closeModal();
      await openChat(data.chat.id);
    } catch (err) {
      toast(err.message);
    }
  };
}

function pushPermission() {
  if (!("Notification" in window)) return "unsupported";
  return Notification.permission;
}

function pushStatusText() {
  if (isIos() && !isStandalone()) return "iPhone'da bildirimler için önce Ana Ekrana Ekle'yi kullan";
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return "Bu tarayıcı kapalıyken bildirimleri desteklemiyor.";
  }
  if (Notification.permission === "denied") return "Bildirim izni kapalı. Tarayıcı ayarlarından Sohbet için izin verin.";
  if (Notification.permission === "granted" && state.pushReady) return "Bildirimler açık. Uygulama kapalıyken de haberin olur.";
  return "Uygulama kapalıyken yeni mesaj ve aramaları kaçırmamak için bildirimleri açın.";
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

async function currentPushSubscription() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function refreshPushState() {
  try {
    const sub = await currentPushSubscription();
    state.pushReady = Boolean(sub) && Notification.permission === "granted";
  } catch {
    state.pushReady = false;
  }
}

async function enablePush() {
  if (isIos() && !isStandalone()) {
    toast("iPhone'da bildirimler için önce Ana Ekrana Ekle'yi kullan");
    return false;
  }
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    toast("Bu tarayıcı kapalıyken bildirimleri desteklemiyor.");
    return false;
  }
  const permission = await Notification.requestPermission();
  if (permission === "denied") {
    toast("Bildirim izni verilmedi. İstersen tarayıcı ayarlarından açabilirsin.");
    return false;
  }
  if (permission !== "granted") {
    toast("Bildirim izni henüz verilmedi.");
    return false;
  }
  try {
    const { publicKey } = await api("/api/push/public-key");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await api("/api/push/subscribe", { method: "POST", body: { subscription: sub.toJSON() } });
    state.pushReady = true;
    localStorage.setItem("sohbet_push", "1");
    $("#notify-banner").hidden = true;
    toast("Bildirimler açıldı.");
    return true;
  } catch (err) {
    toast(err.message || "Bildirimler açılamadı.");
    return false;
  }
}

async function disablePush() {
  try {
    const sub = await currentPushSubscription();
    if (sub) {
      await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
  } catch { /* ignore */ }
  state.pushReady = false;
  localStorage.setItem("sohbet_push", "0");
  toast("Bildirimler kapatıldı.");
}

function maybeShowNotifyBanner() {
  const banner = $("#notify-banner");
  if (!banner || !state.user) return;
  if (localStorage.getItem("sohbet_notify_dismissed") === "1") {
    banner.hidden = true;
    return;
  }
  if (isIos() && !isStandalone()) {
    banner.hidden = false;
    banner.querySelector("span").textContent = "iPhone'da bildirimler için önce Ana Ekrana Ekle'yi kullan";
    return;
  }
  if (!("Notification" in window) || Notification.permission !== "default") {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
}

function persistPref(key, value) {
  localStorage.setItem(key, value);
}

async function loadMyStickers() {
  if (!state.user) return;
  try {
    const data = await api("/api/stickers");
    state.myStickers = data.stickers || [];
    state.myStickers.forEach(rememberCustomSticker);
  } catch {
    state.myStickers = state.myStickers || [];
  }
}

function cropImageToSticker(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const min = Math.min(img.width, img.height);
      const sx = (img.width - min) / 2;
      const sy = (img.height - min) / 2;
      ctx.drawImage(img, sx, sy, min, min, 0, 0, size, size);
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(url);
        if (!blob) reject(new Error("Görsel işlenemedi."));
        else resolve(blob);
      }, "image/png");
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Görsel okunamadı."));
    };
    img.src = url;
  });
}

function makerDraftFromForm() {
  return {
    source: $("#maker-source")?.value || "emoji",
    emoji: $("#maker-emoji")?.value || "❤️",
    bgFrom: $("#maker-from")?.value || "#0f766e",
    bgTo: $("#maker-to")?.value || "#115e59",
    caption: $("#maker-caption")?.value || "",
    captionPos: $("#maker-caption-pos")?.value || "bottom",
    shape: $("#maker-shape")?.value || "round",
    animation: $("#maker-anim")?.value || "bounce",
    imageUrl: state.makerPreviewUrl || null,
  };
}

function paintMakerPreview() {
  const preview = $("#sticker-maker-preview");
  if (!preview) return;
  preview.innerHTML = window.SohbetStickers.renderCustom(makerDraftFromForm());
}

function openStickerMaker() {
  if (state.makerPreviewUrl) {
    URL.revokeObjectURL(state.makerPreviewUrl);
    state.makerPreviewUrl = null;
  }
  state.makerBlob = null;
  openModal("Çıkartma Yap", `
    <form id="sticker-maker-form" class="stack-form maker-layout">
      <div class="maker-preview" id="sticker-maker-preview"></div>
      <input type="hidden" id="maker-source" value="emoji">
      <input type="hidden" id="maker-emoji" value="❤️">
      <input type="hidden" id="maker-from" value="#0f766e">
      <input type="hidden" id="maker-to" value="#115e59">
      <input type="hidden" id="maker-caption-pos" value="bottom">
      <input type="hidden" id="maker-shape" value="round">
      <input type="hidden" id="maker-anim" value="bounce">
      <div class="chip-row" id="maker-source-row">
        <button type="button" class="active" data-maker-source="emoji">Emoji</button>
        <button type="button" data-maker-source="photo">Fotoğraf</button>
      </div>
      <div id="maker-emoji-pane">
        <div class="maker-emoji-grid" id="maker-emoji-grid">
          ${EMOJIS.map((emoji) => `<button type="button" data-maker-emoji="${emoji}" class="${emoji === "❤️" ? "active" : ""}">${emoji}</button>`).join("")}
        </div>
        <p class="eyebrow" style="margin-top:0.5rem">Arka plan</p>
        <div class="chip-row" id="maker-gradient-row">
          ${STICKER_GRADIENTS.map((item, idx) => `<button type="button" class="${idx === 0 ? "active" : ""}" data-from="${item.from}" data-to="${item.to}">${item.label}</button>`).join("")}
        </div>
      </div>
      <div id="maker-photo-pane" hidden>
        <label>Galeriden veya kameradan seç
          <input id="maker-photo" type="file" accept="image/*" capture="environment">
        </label>
      </div>
      <label>Yazı (isteğe bağlı)
        <input id="maker-caption" maxlength="40" placeholder="ör. Seni seviyorum">
      </label>
      <div class="chip-row" id="maker-caption-row">
        <button type="button" data-caption-pos="top">Üst yazı</button>
        <button type="button" class="active" data-caption-pos="bottom">Alt yazı</button>
      </div>
      <p class="eyebrow">Şekil</p>
      <div class="chip-row" id="maker-shape-row">
        ${STICKER_SHAPES.map((item, idx) => `<button type="button" class="${idx === 0 ? "active" : ""}" data-shape="${item.id}">${item.label}</button>`).join("")}
      </div>
      <p class="eyebrow">Animasyon</p>
      <div class="chip-row" id="maker-anim-row">
        ${STICKER_ANIMS.map((item, idx) => `<button type="button" class="${idx === 0 ? "active" : ""}" data-anim="${item.id}">${item.label}</button>`).join("")}
      </div>
      <button class="btn primary" type="submit">Çıkartmayı Kaydet</button>
    </form>
  `);
  paintMakerPreview();

  const setActive = (row, btn) => {
    row.querySelectorAll("button").forEach((el) => el.classList.toggle("active", el === btn));
  };

  $("#maker-source-row").onclick = (event) => {
    const btn = event.target.closest("[data-maker-source]");
    if (!btn) return;
    setActive($("#maker-source-row"), btn);
    $("#maker-source").value = btn.dataset.makerSource;
    $("#maker-emoji-pane").hidden = btn.dataset.makerSource !== "emoji";
    $("#maker-photo-pane").hidden = btn.dataset.makerSource !== "photo";
    paintMakerPreview();
  };
  $("#maker-emoji-grid").onclick = (event) => {
    const btn = event.target.closest("[data-maker-emoji]");
    if (!btn) return;
    $("#maker-emoji-grid").querySelectorAll("button").forEach((el) => el.classList.toggle("active", el === btn));
    $("#maker-emoji").value = btn.dataset.makerEmoji;
    paintMakerPreview();
  };
  $("#maker-gradient-row").onclick = (event) => {
    const btn = event.target.closest("[data-from]");
    if (!btn) return;
    setActive($("#maker-gradient-row"), btn);
    $("#maker-from").value = btn.dataset.from;
    $("#maker-to").value = btn.dataset.to;
    paintMakerPreview();
  };
  $("#maker-caption").oninput = paintMakerPreview;
  $("#maker-caption-row").onclick = (event) => {
    const btn = event.target.closest("[data-caption-pos]");
    if (!btn) return;
    setActive($("#maker-caption-row"), btn);
    $("#maker-caption-pos").value = btn.dataset.captionPos;
    paintMakerPreview();
  };
  $("#maker-shape-row").onclick = (event) => {
    const btn = event.target.closest("[data-shape]");
    if (!btn) return;
    setActive($("#maker-shape-row"), btn);
    $("#maker-shape").value = btn.dataset.shape;
    paintMakerPreview();
  };
  $("#maker-anim-row").onclick = (event) => {
    const btn = event.target.closest("[data-anim]");
    if (!btn) return;
    setActive($("#maker-anim-row"), btn);
    $("#maker-anim").value = btn.dataset.anim;
    paintMakerPreview();
  };
  $("#maker-photo").onchange = async () => {
    const file = $("#maker-photo").files[0];
    if (!file) return;
    try {
      const blob = await cropImageToSticker(file);
      if (state.makerPreviewUrl) URL.revokeObjectURL(state.makerPreviewUrl);
      state.makerBlob = blob;
      state.makerPreviewUrl = URL.createObjectURL(blob);
      $("#maker-source").value = "photo";
      paintMakerPreview();
    } catch (err) {
      toast(err.message);
    }
  };
  $("#sticker-maker-form").onsubmit = async (event) => {
    event.preventDefault();
    const draft = makerDraftFromForm();
    if (draft.source === "photo" && !state.makerBlob) {
      toast("Önce bir fotoğraf seçin.");
      return;
    }
    const fd = new FormData();
    fd.append("emoji", draft.source === "emoji" ? draft.emoji : "");
    fd.append("bgFrom", draft.bgFrom);
    fd.append("bgTo", draft.bgTo);
    fd.append("caption", draft.caption);
    fd.append("captionPos", draft.captionPos);
    fd.append("shape", draft.shape);
    fd.append("animation", draft.animation);
    if (draft.source === "photo" && state.makerBlob) {
      fd.append("image", state.makerBlob, "cikartma.png");
    }
    try {
      const data = await api("/api/stickers", { method: "POST", body: fd });
      rememberCustomSticker(data.sticker);
      state.myStickers = [data.sticker, ...state.myStickers.filter((item) => item.id !== data.sticker.id)];
      closeModal();
      toast("Çıkartma kaydedildi.");
      renderStickerPicker("mine");
      $("#sticker-picker").hidden = false;
    } catch (err) {
      toast(err.message);
    }
  };
}

function openSettings() {
  const pushOn = state.pushReady && pushPermission() === "granted";
  openModal("Ayarlar", `
    <div class="settings-modal">
      <section class="settings-section">
        <h3>Görünüm ve Temalar</h3>
        <label class="toggle-row"><input type="checkbox" id="settings-dark" ${state.theme === "dark" ? "checked" : ""}> Koyu görünüm</label>
        <div class="theme-grid" id="settings-themes">
          ${COLOR_THEMES.map((item) => `
            <button type="button" class="theme-swatch ${item.id === state.colorTheme ? "active" : ""}" data-theme-id="${item.id}">
              <span class="theme-dot" style="background:${item.swatch}"></span>${item.label}
            </button>`).join("")}
        </div>
        <p class="eyebrow">Sohbet Arka Planı (Duvar Kağıdı)</p>
        <div class="wallpaper-grid" id="settings-wallpapers">
          ${WALLPAPERS.map((item) => `
            <button type="button" class="wallpaper-swatch ${item.id === state.wallpaper ? "active" : ""}" data-wallpaper-id="${item.id}">${item.label}</button>
          `).join("")}
        </div>
      </section>
      <section class="settings-section">
        <h3>Bildirimler ve Titreşim</h3>
        <div class="push-box">
          <strong>Uygulama Kapalıyken Bildirim</strong>
          <p id="push-status">${escapeHtml(pushStatusText())}</p>
          <button type="button" class="btn ${pushOn ? "ghost" : "primary"}" id="push-toggle">${pushOn ? "Bildirimleri Kapat" : "🔔 Bildirimleri Aç"}</button>
        </div>
        <label class="toggle-row"><input type="checkbox" id="settings-vibrate" ${state.vibrate ? "checked" : ""}> Titreşim</label>
        <label class="toggle-row"><input type="checkbox" id="settings-sound" ${state.sound ? "checked" : ""}> Mesaj ve arama sesi</label>
      </section>
      <section class="settings-section">
        <h3>Sesli Okuma ve Çeviri</h3>
        <label class="toggle-row"><input type="checkbox" id="settings-autospeak" ${state.autoSpeak ? "checked" : ""}> Gelen mesajları otomatik sesli oku</label>
        <label>Tercih edilen çeviri dili
          <select id="settings-translate-lang">
            ${TRANSLATE_LANGS.map((item) => `<option value="${item.id}" ${item.id === state.translateLang ? "selected" : ""}>${item.label}</option>`).join("")}
          </select>
        </label>
      </section>
      <section class="settings-section" id="settings-security">
        <h3>Güvenlik ve Yedekleme</h3>
        <p class="trust-badge">🛡️ Mesajlar sunucuda AES-256 ile şifreli saklanır</p>
        <p class="settings-hint">PIN bu cihazda tuzlanmış özet olarak saklanır; düz metin tutulmaz.</p>
        <div class="pin-grid">
          ${pinEnabled() ? `<label>Mevcut PIN<input id="pin-current" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="••••"></label>` : ""}
          <label>${pinEnabled() ? "Yeni PIN" : "4 haneli PIN"}<input id="pin-new" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="••••"></label>
          <label>PIN tekrar<input id="pin-confirm" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="••••"></label>
          <button type="button" class="btn primary" id="pin-save">${pinEnabled() ? "PIN Değiştir" : "PIN Oluştur"}</button>
          ${pinEnabled() ? `<button type="button" class="btn ghost" id="pin-disable">PIN Kilidini Kapat</button>` : ""}
        </div>
        <button type="button" class="btn ghost" id="backup-export">💾 Sohbet Yedeği İndir</button>
        ${state.user?.isAdmin ? `
          <button type="button" class="btn ghost" id="backup-family-export">Aile Yedeğini İndir</button>
          <div class="file-pick-row">
            <input id="backup-import-file" type="file" accept="application/json,.json" hidden>
            <button type="button" class="btn ghost" id="backup-file-btn">Yedek Dosyası Seç</button>
            <p class="settings-hint" id="backup-file-name">Dosya seçilmedi</p>
          </div>
          <button type="button" class="btn primary" id="backup-import">Yedekten Geri Yükle</button>
        ` : ""}
        <p class="backup-status" id="backup-status">Yedekleriniz bu cihaza JSON olarak iner. Geri yükleme yalnızca aile yöneticisi içindir.</p>
      </section>
      <section class="settings-section">
        <h3>Hesap ve Uygulama</h3>
        <label>Telefon Numarası
          <input id="settings-phone" name="phone" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="ör. 05551234567" value="${escapeHtml(state.user.phone || "")}">
        </label>
        <p class="settings-hint">İnternet yokken aile üyeleri sizi normal hattan arayabilsin diye kaydedilir.</p>
        <button type="button" class="btn primary" id="settings-phone-save">Telefonu Kaydet</button>
        <button type="button" class="btn ghost" id="settings-profile">Profili Düzenle</button>
        <button type="button" class="btn ghost" id="settings-install">Uygulamayı Yükle</button>
        <button type="button" class="btn danger" id="settings-logout">Çıkış Yap</button>
      </section>
    </div>
  `);

  $("#settings-dark").onchange = () => {
    state.theme = $("#settings-dark").checked ? "dark" : "light";
    if (state.colorTheme === "amoled" && state.theme === "light") state.colorTheme = "klasik";
    applyTheme();
    openSettings();
  };
  $("#settings-themes").onclick = (event) => {
    const btn = event.target.closest("[data-theme-id]");
    if (!btn) return;
    state.colorTheme = btn.dataset.themeId;
    applyTheme();
    openSettings();
  };
  $("#settings-wallpapers").onclick = (event) => {
    const btn = event.target.closest("[data-wallpaper-id]");
    if (!btn) return;
    state.wallpaper = btn.dataset.wallpaperId;
    applyTheme();
    openSettings();
  };
  $("#push-toggle").onclick = async () => {
    if (state.pushReady && pushPermission() === "granted") await disablePush();
    else await enablePush();
    openSettings();
  };
  $("#settings-vibrate").onchange = () => {
    state.vibrate = $("#settings-vibrate").checked;
    persistPref("sohbet_vibrate", state.vibrate ? "1" : "0");
  };
  $("#settings-sound").onchange = () => {
    state.sound = $("#settings-sound").checked;
    persistPref("sohbet_sound", state.sound ? "1" : "0");
  };
  $("#settings-autospeak").onchange = () => {
    state.autoSpeak = $("#settings-autospeak").checked;
    persistPref("sohbet_autospeak", state.autoSpeak ? "1" : "0");
  };
  $("#settings-translate-lang").onchange = () => {
    state.translateLang = $("#settings-translate-lang").value || "tr";
    persistPref("sohbet_translate_lang", state.translateLang);
  };
  $("#settings-phone-save").onclick = async () => {
    try {
      await saveProfilePhone($("#settings-phone").value);
      toast("Telefon numarası kaydedildi.");
      openSettings();
    } catch (err) {
      toast(err.message);
    }
  };
  $("#settings-profile").onclick = () => openProfile();
  $("#settings-install").onclick = () => promptInstall();
  $("#settings-logout").onclick = () => logout();
  $("#pin-save").onclick = async () => {
    const next = String($("#pin-new").value || "").trim();
    const confirmPin = String($("#pin-confirm").value || "").trim();
    const current = $("#pin-current") ? String($("#pin-current").value || "").trim() : "";
    try {
      if (!/^\d{4}$/.test(next)) throw new Error("PIN 4 haneli olmalı.");
      if (next !== confirmPin) throw new Error("PIN kodları eşleşmiyor.");
      if (pinEnabled() && !(await verifyPin(current))) throw new Error("Mevcut PIN hatalı.");
      await savePin(next);
      updateLockButtons();
      toast(current ? "PIN güncellendi." : "PIN oluşturuldu. Uygulama kilidi hazır.");
      openSettings();
    } catch (err) {
      toast(err.message);
    }
  };
  if ($("#pin-disable")) {
    $("#pin-disable").onclick = async () => {
      const current = String($("#pin-current")?.value || "").trim();
      if (!(await verifyPin(current))) {
        toast("Mevcut PIN hatalı.");
        return;
      }
      clearPin();
      updateLockButtons();
      toast("PIN kilidi kapatıldı.");
      openSettings();
    };
  }
  $("#backup-export").onclick = async () => {
    const status = $("#backup-status");
    try {
      await downloadBackup("user");
      if (status) status.textContent = "Sohbet yedeğiniz indirildi.";
      toast("Sohbet yedeği indirildi.");
    } catch (err) {
      if (status) status.textContent = err.message;
      toast(err.message);
    }
  };
  if ($("#backup-family-export")) {
    $("#backup-family-export").onclick = async () => {
      const status = $("#backup-status");
      try {
        await downloadBackup("family");
        if (status) status.textContent = "Aile yedeği indirildi.";
        toast("Aile yedeği indirildi.");
      } catch (err) {
        if (status) status.textContent = err.message;
        toast(err.message);
      }
    };
  }
  if ($("#backup-file-btn")) {
    $("#backup-file-btn").onclick = () => $("#backup-import-file")?.click();
    $("#backup-import-file").onchange = () => {
      const file = $("#backup-import-file").files?.[0];
      const name = $("#backup-file-name");
      if (name) name.textContent = file ? file.name : "Dosya seçilmedi";
    };
  }
  if ($("#backup-import")) {
    $("#backup-import").onclick = async () => {
      const status = $("#backup-status");
      const file = $("#backup-import-file")?.files?.[0];
      if (!file) {
        toast("Geri yüklenecek yedek dosyasını seçin.");
        return;
      }
      if (!window.confirm("Aile yedeği geri yüklensin mi? Hesaplar ve sohbetler yedekteki kayıtlarla güncellenir.")) return;
      try {
        const payload = JSON.parse(await file.text());
        const data = await api("/api/backup/import", { method: "POST", body: payload });
        await Promise.all([loadChats(), loadUsers(), loadMyStickers()]);
        if (status) status.textContent = data.message || "Yedek geri yüklendi.";
        toast(data.message || "Yedek geri yüklendi.");
      } catch (err) {
        const message = err.message || "Yedek geri yüklenemedi.";
        if (status) status.textContent = message;
        toast(message);
      }
    };
  }
}

async function saveProfilePhone(phone) {
  const data = await api("/api/me", {
    method: "PATCH",
    body: {
      displayName: state.user.displayName,
      bio: state.user.bio || "",
      phone,
    },
  });
  state.user = data.user;
  await OfflineStore.set("user", state.user);
  await loadChats().catch(() => {});
  return data.user;
}

function openProfile() {
  const pushOn = state.pushReady && pushPermission() === "granted";
  openModal("Profil", `
    <form id="profile-form" class="stack-form">
      <div style="display:flex;gap:0.8rem;align-items:center">
        ${avatarHtml(state.user)}
        <div>
          <strong>${escapeHtml(state.user.displayName)}</strong>
          <p style="margin:0.2rem 0 0;color:var(--muted)">@${escapeHtml(state.user.handle)}${state.user.isAdmin ? " · Yönetici" : ""}</p>
        </div>
      </div>
      <label>Görünen ad<input name="displayName" value="${escapeHtml(state.user.displayName)}" maxlength="40"></label>
      <label>Hakkımda<textarea name="bio" maxlength="140" rows="3">${escapeHtml(state.user.bio || "")}</textarea></label>
      <label>Telefon Numarası<input name="phone" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="ör. 05551234567" value="${escapeHtml(state.user.phone || "")}"></label>
      <label>Avatar yükle<input name="avatar" type="file" accept="image/*"></label>
      <label class="toggle-row"><input type="checkbox" name="vibrate" ${state.vibrate ? "checked" : ""}> Titreşim</label>
      <label class="toggle-row"><input type="checkbox" name="autoSpeak" ${state.autoSpeak ? "checked" : ""}> Gelen mesajları otomatik sesli oku</label>
      <label>Çeviri hedef dili
        <select name="translateLang">
          ${TRANSLATE_LANGS.map((item) => `<option value="${item.id}" ${item.id === state.translateLang ? "selected" : ""}>${item.label}</option>`).join("")}
        </select>
      </label>
      <div class="push-box">
        <strong>Uygulama Kapalıyken Bildirim</strong>
        <p id="push-status">${escapeHtml(pushStatusText())}</p>
        <button type="button" class="btn ${pushOn ? "ghost" : "primary"}" id="push-toggle">${pushOn ? "Bildirimleri Kapat" : "🔔 Bildirimleri Aç"}</button>
      </div>
      <button class="btn primary" type="submit">Kaydet</button>
    </form>
  `);
  $("#push-toggle").onclick = async () => {
    if (state.pushReady && pushPermission() === "granted") await disablePush();
    else await enablePush();
    const status = $("#push-status");
    const btn = $("#push-toggle");
    if (status) status.textContent = pushStatusText();
    if (btn) {
      const on = state.pushReady && pushPermission() === "granted";
      btn.textContent = on ? "Bildirimleri Kapat" : "🔔 Bildirimleri Aç";
      btn.className = `btn ${on ? "ghost" : "primary"}`;
    }
  };
  $("#profile-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    try {
      const data = await api("/api/me", {
        method: "PATCH",
        body: { displayName: form.displayName.value, bio: form.bio.value, phone: form.phone.value },
      });
      state.user = data.user;
      await OfflineStore.set("user", state.user);
      await loadChats().catch(() => {});
      state.vibrate = form.vibrate.checked;
      state.autoSpeak = form.autoSpeak.checked;
      state.translateLang = form.translateLang.value || "tr";
      localStorage.setItem("sohbet_vibrate", state.vibrate ? "1" : "0");
      localStorage.setItem("sohbet_autospeak", state.autoSpeak ? "1" : "0");
      localStorage.setItem("sohbet_translate_lang", state.translateLang);
      if (form.avatar.files[0]) {
        const fd = new FormData();
        fd.append("avatar", form.avatar.files[0]);
        const uploaded = await api("/api/me/avatar", { method: "POST", body: fd });
        state.user = uploaded.user;
      }
      renderRailAvatar();
      closeModal();
      toast("Profil güncellendi.");
    } catch (err) {
      toast(err.message);
    }
  };
}

function openChatInfo() {
  const chat = activeChat();
  if (!chat) return;
  const members = chat.members.map((member) => `
    <div class="member-row">
      <div style="display:flex;gap:0.6rem;align-items:center">
        ${avatarHtml(member)}
        <div>
          <strong>${escapeHtml(member.displayName)}</strong>
          <p>@${escapeHtml(member.handle)} · ${member.online ? "Çevrimiçi" : formatLastSeen(member.lastSeen)}</p>
          ${member.phone ? `<p>${escapeHtml(member.phone)}</p>` : ""}
          ${member.bio ? `<p>${escapeHtml(member.bio)}</p>` : ""}
        </div>
      </div>
    </div>`).join("");
  const canAdd = chat.type === "group" && (chat.myRole === "admin" || state.user.isAdmin);
  const tel = telHref(chat.peer?.phone);
  const locked = lockedChatIds().includes(String(chat.id));
  const seconds = Number(chat.disappearingSeconds) || 0;
  openModal(chat.type === "group" ? "Grup Bilgisi" : "Kişi Bilgisi", `
    <div>${members}</div>
    ${tel ? `<a class="btn primary" href="${tel}">Normal Hattan Ara</a>` : ""}
    <p class="trust-badge">🛡️ Mesajlar sunucuda AES-256 ile şifreli saklanır</p>
    <label>⏱️ Kaybolan Mesajlar
      <select id="disappearing-select">
        <option value="0" ${seconds === 0 ? "selected" : ""}>Kapalı</option>
        <option value="86400" ${seconds === 86400 ? "selected" : ""}>24 saat</option>
        <option value="604800" ${seconds === 604800 ? "selected" : ""}>7 gün</option>
      </select>
    </label>
    <button type="button" class="btn ghost" id="chat-lock-toggle">${locked ? "Sohbet Kilidini Aç" : "Sohbeti Kilitle"}</button>
    ${canAdd ? `<button type="button" class="btn ghost" id="add-member-btn">Üye Ekle</button>` : ""}
  `);
  $("#disappearing-select").onchange = async () => {
    try {
      const data = await api(`/api/chats/${chat.id}/disappearing`, {
        method: "PATCH",
        body: { seconds: Number($("#disappearing-select").value) },
      });
      upsertChat(data.chat);
      toast(Number(data.chat.disappearingSeconds)
        ? `Kaybolan mesajlar: ${disappearingText(data.chat.disappearingSeconds)}`
        : "Kaybolan mesajlar kapatıldı.");
    } catch (err) {
      toast(err.message);
    }
  };
  $("#chat-lock-toggle").onclick = () => toggleChatLock(chat.id).catch((err) => toast(err.message));
  if (canAdd) {
    $("#add-member-btn").onclick = async () => {
      await loadUsers();
      const existing = new Set(chat.members.map((m) => m.id));
      const candidates = state.users.filter((user) => !existing.has(user.id));
      openModal("Üye Ekle", `
        <form id="add-member-form" class="stack-form">
          <div class="member-pick">
            ${candidates.map((user) => `
              <label><input type="checkbox" name="member" value="${user.id}"> ${escapeHtml(user.displayName)}</label>
            `).join("") || "<p>Eklenecek kişi yok.</p>"}
          </div>
          <button class="btn primary" type="submit">Ekle</button>
        </form>
      `);
      $("#add-member-form").onsubmit = async (event) => {
        event.preventDefault();
        const userIds = [...event.target.querySelectorAll("input[name=member]:checked")].map((el) => el.value);
        try {
          const data = await api(`/api/chats/${chat.id}/members`, { method: "POST", body: { userIds } });
          upsertChat(data.chat);
          closeModal();
        } catch (err) {
          toast(err.message);
        }
      };
    };
  }
}

function inviteStatusLabel(status) {
  if (status === "revoked") return "İptal edildi";
  if (status === "exhausted") return "Kullanıldı";
  return "Aktif";
}

async function openAdmin() {
  const data = await api("/api/admin/overview");
  const active = data.activeInvites;
  openModal("Aile Yönetimi", `
    <section>
      <h3>Davet Kodları</h3>
      <p style="color:var(--muted);margin-top:0">Aktif kodlar yeni aile üyelerinin kayıt olması için kullanılır.</p>
      <div class="choice-row" style="margin:0.6rem 0">
        ${active.map((invite) => `<span class="status-pill">${escapeHtml(invite.code)}</span>`).join("") || "<span>Aktif davet kodu yok.</span>"}
      </div>
      <form id="invite-form" class="stack-form">
        <div class="choice-row">
          <label><input type="radio" name="kind" value="multi" checked> Çok kullanımlık</label>
          <label><input type="radio" name="kind" value="single"> Tek kullanımlık</label>
        </div>
        <button class="btn primary" type="submit">Yeni Davet Kodu Oluştur</button>
      </form>
      <div id="invite-list" style="display:grid;gap:0.45rem;margin-top:0.8rem">
        ${data.invites.map((invite) => `
          <div class="invite-row">
            <div>
              <div class="invite-code">${escapeHtml(invite.code)}</div>
              <p>${invite.kind === "single" ? "Tek kullanımlık" : "Çok kullanımlık"} · ${invite.useCount}${invite.maxUses ? ` / ${invite.maxUses}` : ""} kullanım</p>
            </div>
            <div style="display:grid;gap:0.35rem;justify-items:end">
              <span class="status-pill ${invite.status}">${inviteStatusLabel(invite.status)}</span>
              ${invite.status === "active" ? `<button type="button" class="btn ghost" data-revoke="${invite.id}">İptal Et</button>` : ""}
            </div>
          </div>`).join("")}
      </div>
    </section>
    <section>
      <h3>Aile Üyeleri</h3>
      <div id="member-list" style="display:grid;gap:0.45rem">
        ${data.members.map((member) => `
          <div class="member-row">
            <div style="display:flex;gap:0.6rem;align-items:center">
              ${avatarHtml(member)}
              <div>
                <strong>${escapeHtml(member.displayName)}</strong>
                <p>@${escapeHtml(member.handle)} · ${member.isAdmin ? "Yönetici" : "Üye"}</p>
              </div>
            </div>
            ${member.isAdmin ? "" : `<button type="button" class="btn danger" data-remove="${member.id}">Kaldır</button>`}
          </div>`).join("")}
      </div>
    </section>
  `);

  $("#invite-form").onsubmit = async (event) => {
    event.preventDefault();
    const kind = event.target.kind.value;
    try {
      await api("/api/admin/invites", { method: "POST", body: { kind } });
      toast("Yeni davet kodu oluşturuldu.");
      openAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
  $("#invite-list").onclick = async (event) => {
    const btn = event.target.closest("[data-revoke]");
    if (!btn) return;
    try {
      await api(`/api/admin/invites/${btn.dataset.revoke}/revoke`, { method: "POST" });
      toast("Davet kodu iptal edildi.");
      openAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
  $("#member-list").onclick = async (event) => {
    const btn = event.target.closest("[data-remove]");
    if (!btn) return;
    if (!confirm("Bu üyeyi aileden kaldırmak istiyor musunuz?")) return;
    try {
      await api(`/api/admin/members/${btn.dataset.remove}`, { method: "DELETE" });
      toast("Üye kaldırıldı.");
      await loadUsers();
      await loadChats();
      openAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
}

function classifyLocalFile(file) {
  const mime = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  if (mime.startsWith("image/") || /\.(jpe?g|png|gif|webp)$/.test(name)) return "image";
  if (mime.startsWith("audio/") || /\.(m4a|mp3|ogg|wav|aac|opus)$/.test(name) || name.includes("sesli")) return "audio";
  if (mime.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/.test(name)) return "video";
  return "file";
}

function validateLocalFile(file) {
  const kind = classifyLocalFile(file);
  if (kind === "image" && file.size > PHOTO_LIMIT) return "Fotoğraf en fazla 10 MB olabilir.";
  if (kind === "video" && file.size > VIDEO_LIMIT) return "Video en fazla 25 MB olabilir.";
  if (kind === "audio" && file.size > AUDIO_LIMIT) return "Sesli mesaj en fazla 10 MB olabilir.";
  if (kind === "file" && file.size > FILE_LIMIT) return "Dosya en fazla 8 MB olabilir.";
  if (kind === "file" && !/\.(pdf|txt|docx?|xlsx?)$/i.test(file.name)) return "Bu dosya türü desteklenmiyor.";
  return null;
}

function replacePending(tempId, message, localUrl) {
  state.messages = state.messages.filter((item) => item.id !== tempId && item.clientId !== tempId);
  if (!state.messages.some((item) => item.id === message.id)) state.messages.push(message);
  if (localUrl) URL.revokeObjectURL(localUrl);
  renderConversation();
}

async function postChatPayload(chat, fd, temp) {
  const localUrl = temp?.localUrl || null;
  try {
    const data = await api(`/api/chats/${chat.id}/messages`, { method: "POST", body: fd });
    if (temp) replacePending(temp.id, data.message, localUrl);
    else if (!state.messages.some((item) => item.id === data.message.id)) {
      state.messages.push(data.message);
      renderConversation();
    }
    const cached = (await OfflineStore.get(`messages:${chat.id}`)) || [];
    await OfflineStore.set(`messages:${chat.id}`, [...cached.filter((item) => item.id !== data.message.id), data.message]);
    return data.message;
  } catch (err) {
    if (temp && !temp.keepOnFail) {
      state.messages = state.messages.filter((item) => item.id !== temp.id);
      if (localUrl) URL.revokeObjectURL(localUrl);
      renderConversation();
    }
    throw err;
  }
}

async function enqueueOutbox(item) {
  await OfflineStore.putOutbox(item);
  if (state.activeChatId === item.chatId) {
    if (!state.messages.some((msg) => msg.id === item.id || msg.clientId === item.id)) {
      state.messages.push(pendingFromOutbox(item));
      renderConversation();
    }
  }
  const chat = state.chats.find((entry) => entry.id === item.chatId);
  if (chat) {
    chat.lastMessage = {
      id: item.id,
      body: item.type === "sticker" ? "Sticker" : item.body,
      senderName: state.user.displayName,
      senderId: state.user.id,
      createdAt: item.createdAt,
      type: item.type,
    };
    upsertChat(chat);
  }
}

async function flushOutbox() {
  if (state.flushingOutbox || !state.user || navigator.onLine === false) return;
  state.flushingOutbox = true;
  try {
    const items = await OfflineStore.listOutbox();
    for (const item of items) {
      const fd = new FormData();
      fd.append("clientId", item.id);
      if (item.replyToId) fd.append("replyToId", item.replyToId);
      if (item.type === "sticker") fd.append("stickerId", item.stickerId);
      else fd.append("body", item.body);
      try {
        const data = await api(`/api/chats/${item.chatId}/messages`, { method: "POST", body: fd });
        await OfflineStore.deleteOutbox(item.id);
        if (state.activeChatId === item.chatId) replacePending(item.id, data.message);
      } catch (err) {
        if (isNetworkFailure(err)) break;
        await OfflineStore.deleteOutbox(item.id);
        if (state.activeChatId === item.chatId) {
          state.messages = state.messages.filter((msg) => msg.id !== item.id);
          renderConversation();
        }
        toast(err.message);
      }
    }
  } finally {
    state.flushingOutbox = false;
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const chat = activeChat();
  if (!chat || state.sending) return;
  const input = $("#message-input");
  const body = input.value.trim();
  if (!body && !state.file) return;
  if (state.file) {
    const error = validateLocalFile(state.file);
    if (error) {
      toast(error);
      return;
    }
  }
  if (state.file && (navigator.onLine === false || state.offline)) {
    toast("Dosya göndermek için internet gerekli. Metin ve sticker çevrimdışı kuyruğa alınabilir.");
    return;
  }
  const clientId = makeClientId();
  const fd = new FormData();
  fd.append("body", body);
  fd.append("clientId", clientId);
  if (state.replyTo) fd.append("replyToId", state.replyTo.id);
  const file = state.file;
  if (file) fd.append("file", file);

  const kind = file ? classifyLocalFile(file) : "text";
  const replyTo = state.replyTo;
  let temp = null;
  if (file && (kind === "image" || kind === "video" || kind === "audio")) {
    const localUrl = URL.createObjectURL(file);
    temp = {
      id: clientId,
      clientId,
      chatId: chat.id,
      senderId: state.user.id,
      senderName: state.user.displayName,
      type: kind,
      body,
      pending: true,
      localUrl,
      createdAt: Date.now(),
      replyTo,
    };
    state.messages.push(temp);
  }

  input.value = "";
  state.replyTo = null;
  state.file = null;
  revokePreview();
  $("#file-input").value = "";
  $("#emoji-picker").hidden = true;
  renderReplyBar();
  renderAttachPreview();
  renderConversation();
  emitActivity(false);

  if (!file && (navigator.onLine === false || state.offline)) {
    await enqueueOutbox({
      id: clientId,
      chatId: chat.id,
      type: "text",
      body,
      replyToId: replyTo?.id || null,
      replyTo,
      createdAt: Date.now(),
    });
    return;
  }

  if (!file) {
    temp = {
      id: clientId,
      clientId,
      chatId: chat.id,
      senderId: state.user.id,
      senderName: state.user.displayName,
      type: "text",
      body,
      pending: true,
      createdAt: Date.now(),
      replyTo,
      keepOnFail: true,
    };
    state.messages.push(temp);
    renderConversation();
  }

  state.sending = true;
  try {
    await postChatPayload(chat, fd, temp);
  } catch (err) {
    if (!file && isNetworkFailure(err)) {
      await enqueueOutbox({
        id: clientId,
        chatId: chat.id,
        type: "text",
        body,
        replyToId: replyTo?.id || null,
        replyTo,
        createdAt: temp?.createdAt || Date.now(),
      });
    } else {
      if (temp) {
        state.messages = state.messages.filter((item) => item.id !== temp.id);
        renderConversation();
      }
      toast(err.message);
    }
  } finally {
    state.sending = false;
  }
}

async function sendSticker(stickerId) {
  const chat = activeChat();
  if (!chat) return;
  const clientId = makeClientId();
  const custom = findCustomSticker(stickerId);
  const temp = {
    id: clientId,
    clientId,
    chatId: chat.id,
    senderId: state.user.id,
    senderName: state.user.displayName,
    type: "sticker",
    body: stickerId,
    stickerId,
    customSticker: custom,
    pending: true,
    createdAt: Date.now(),
    keepOnFail: true,
  };
  state.messages.push(temp);
  $("#sticker-picker").hidden = true;
  renderConversation();
  if (navigator.onLine === false || state.offline) {
    await enqueueOutbox({
      id: clientId,
      chatId: chat.id,
      type: "sticker",
      stickerId,
      body: stickerId,
      createdAt: temp.createdAt,
    });
    return;
  }
  const fd = new FormData();
  fd.append("stickerId", stickerId);
  fd.append("clientId", clientId);
  try {
    await postChatPayload(chat, fd, temp);
  } catch (err) {
    if (isNetworkFailure(err)) {
      await enqueueOutbox({
        id: clientId,
        chatId: chat.id,
        type: "sticker",
        stickerId,
        body: stickerId,
        createdAt: temp.createdAt,
      });
    } else {
      state.messages = state.messages.filter((item) => item.id !== clientId);
      renderConversation();
      toast(err.message);
    }
  }
}

function pickRecorderMime() {
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
  if (!window.MediaRecorder) return "";
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function emitActivity(isTyping, kind = "typing") {
  const chat = activeChat();
  if (!chat || !state.socket) return;
  state.socket.emit("typing", { chatId: chat.id, isTyping, kind });
}

async function startRecording() {
  const chat = activeChat();
  if (!chat) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    toast("Bu tarayıcı ses kaydını desteklemiyor.");
    return;
  }
  try {
    haptic([20]);
    recorder.media = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickRecorderMime();
    recorder.chunks = [];
    recorder.recorder = mimeType ? new MediaRecorder(recorder.media, { mimeType }) : new MediaRecorder(recorder.media);
    recorder.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) recorder.chunks.push(event.data);
    };
    recorder.recorder.start();
    recorder.startedAt = Date.now();
    $("#composer").hidden = true;
    $("#record-bar").hidden = false;
    $("#record-timer").textContent = "0:00";
    recorder.timer = setInterval(() => {
      $("#record-timer").textContent = formatClock((Date.now() - recorder.startedAt) / 1000);
    }, 250);
    emitActivity(true, "recording");
  } catch (err) {
    toast(err?.name === "NotAllowedError" ? "Mikrofon izni verilmedi." : "Ses kaydı başlatılamadı.");
    stopRecordingTracks();
  }
}

function stopRecordingTracks() {
  clearInterval(recorder.timer);
  recorder.timer = null;
  recorder.media?.getTracks().forEach((track) => track.stop());
  recorder.media = null;
  recorder.recorder = null;
  $("#record-bar").hidden = true;
  $("#composer").hidden = false;
  emitActivity(false, "recording");
}

function cancelRecording() {
  try { recorder.recorder?.stop(); } catch { /* ignore */ }
  recorder.chunks = [];
  stopRecordingTracks();
}

function finishRecording(send) {
  const rec = recorder.recorder;
  if (!rec) {
    stopRecordingTracks();
    return;
  }
  rec.onstop = async () => {
    const mime = rec.mimeType || pickRecorderMime() || "audio/webm";
    const blob = new Blob(recorder.chunks, { type: mime.split(";")[0] });
    stopRecordingTracks();
    if (!send || !blob.size) return;
    haptic([20]);
    const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
    const file = new File([blob], `sesli-mesaj.${ext}`, { type: blob.type });
    const chat = activeChat();
    if (!chat) return;
    const localUrl = URL.createObjectURL(file);
    const temp = {
      id: makeClientId(),
      chatId: chat.id,
      senderId: state.user.id,
      senderName: state.user.displayName,
      type: "audio",
      body: "",
      pending: true,
      localUrl,
      createdAt: Date.now(),
    };
    temp.clientId = temp.id;
    state.messages.push(temp);
    renderConversation();
    if (navigator.onLine === false || state.offline) {
      state.messages = state.messages.filter((item) => item.id !== temp.id);
      URL.revokeObjectURL(localUrl);
      renderConversation();
      toast("Sesli mesaj göndermek için internet gerekli.");
      return;
    }
    const fd = new FormData();
    fd.append("file", file);
    fd.append("clientId", temp.id);
    try {
      await postChatPayload(chat, fd, temp);
    } catch (err) {
      toast(err.message);
    }
  };
  try { rec.stop(); } catch { stopRecordingTracks(); }
}

function bindVoicePlayers() {
  document.querySelectorAll(".voice-player").forEach((player) => {
    const audio = player.querySelector("audio");
    const play = player.querySelector(".voice-play");
    const seek = player.querySelector(".voice-seek");
    const time = player.querySelector(".voice-time");
    if (!audio || play.dataset.bound) return;
    play.dataset.bound = "1";
    const sync = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      seek.max = duration || 100;
      seek.value = audio.currentTime || 0;
      time.textContent = formatClock(audio.paused && !audio.currentTime ? duration : audio.currentTime);
      play.textContent = audio.paused ? "▶" : "❚❚";
    };
    play.onclick = () => {
      stopSpeech();
      document.querySelectorAll(".voice-player audio").forEach((other) => {
        if (other !== audio) other.pause();
      });
      if (audio.paused) audio.play().catch(() => toast("Ses oynatılamadı."));
      else audio.pause();
    };
    seek.oninput = () => {
      audio.currentTime = Number(seek.value) || 0;
    };
    audio.addEventListener("loadedmetadata", sync);
    audio.addEventListener("timeupdate", sync);
    audio.addEventListener("ended", sync);
    audio.addEventListener("play", sync);
    audio.addEventListener("pause", sync);
  });
}

async function translateMessage(messageId, targetLang = state.translateLang) {
  const msg = state.messages.find((item) => item.id === messageId);
  if (!msg?.body) return;
  const existing = state.translations[messageId];
  if (existing && existing.lang === targetLang && existing.hidden) {
    existing.hidden = false;
    renderConversation();
    return;
  }
  if (existing && existing.lang === targetLang && !existing.hidden) {
    existing.hidden = true;
    renderConversation();
    return;
  }
  try {
    const data = await api("/api/translate", {
      method: "POST",
      body: { text: msg.body, targetLang, sourceLang: "auto" },
    });
    state.translations[messageId] = { text: data.translatedText, lang: targetLang, hidden: false };
    renderConversation();
  } catch (err) {
    toast(err.message);
  }
}

async function translateDraft() {
  const input = $("#message-input");
  const text = input.value.trim();
  if (!text) {
    toast("Çevirmek için bir metin yazın.");
    return;
  }
  const current = state.translateLang || "tr";
  openModal("Metni çevir", `
    <form id="draft-translate-form" class="stack-form">
      <label>Hedef dil
        <select name="targetLang">
          ${TRANSLATE_LANGS.map((item) => `<option value="${item.id}" ${item.id === current ? "selected" : ""}>${item.label}</option>`).join("")}
        </select>
      </label>
      <button class="btn primary" type="submit">Çevir</button>
    </form>
  `);
  $("#draft-translate-form").onsubmit = async (event) => {
    event.preventDefault();
    const targetLang = event.target.targetLang.value;
    try {
      const data = await api("/api/translate", {
        method: "POST",
        body: { text, targetLang, sourceLang: "auto" },
      });
      input.value = data.translatedText;
      closeModal();
      toast("Metin çevrildi. Göndermeden önce kontrol edin.");
    } catch (err) {
      toast(err.message);
    }
  };
}

function renderStickerPicker(activeTab) {
  const root = $("#sticker-picker");
  const catalog = window.SohbetStickers;
  if (!catalog) return;
  const startTab = activeTab || catalog.categories[0].id;
  root.innerHTML = `
    <button type="button" class="btn primary sticker-make-btn" id="sticker-make-btn">✨ Çıkartma Yap</button>
    <div class="sticker-tabs">
      ${catalog.categories.map((cat) => `<button type="button" class="sticker-tab ${cat.id === startTab ? "active" : ""}" data-sticker-tab="${cat.id}">${escapeHtml(cat.title)}</button>`).join("")}
      <button type="button" class="sticker-tab ${startTab === "mine" ? "active" : ""}" data-sticker-tab="mine">Benim Çıkartmalarım</button>
    </div>
    <div class="sticker-grid" id="sticker-grid"></div>`;
  const show = (id) => {
    if (id === "mine") {
      const items = state.myStickers || [];
      $("#sticker-grid").innerHTML = items.length
        ? items.map((sticker) => `
          <div class="custom-sticker-cell">
            <button type="button" class="sticker-choice" data-sticker-id="${customStickerId(sticker)}" title="${escapeHtml(sticker.caption || "Özel çıkartma")}">
              ${catalog.renderCustom(sticker)}
            </button>
            <button type="button" class="sticker-delete" data-delete-sticker="${sticker.id}" title="Sil" aria-label="Çıkartmayı sil">×</button>
          </div>`).join("")
        : `<p class="hero-copy" style="grid-column:1/-1;padding:0.6rem">Henüz özel çıkartman yok. ✨ Çıkartma Yap ile ilkini oluştur.</p>`;
      return;
    }
    const cat = catalog.categories.find((item) => item.id === id) || catalog.categories[0];
    $("#sticker-grid").innerHTML = cat.ids.map((stickerId) => `
      <button type="button" class="sticker-choice" data-sticker-id="${stickerId}" title="${escapeHtml(catalog.label(stickerId))}">
        ${catalog.render(stickerId)}
      </button>`).join("");
  };
  $("#sticker-make-btn").onclick = () => openStickerMaker();
  root.querySelectorAll("[data-sticker-tab]").forEach((btn) => {
    btn.onclick = () => {
      root.querySelectorAll(".sticker-tab").forEach((el) => el.classList.toggle("active", el === btn));
      show(btn.dataset.stickerTab);
    };
  });
  $("#sticker-grid").onclick = async (event) => {
    const del = event.target.closest("[data-delete-sticker]");
    if (del) {
      event.preventDefault();
      event.stopPropagation();
      try {
        await api(`/api/stickers/${del.dataset.deleteSticker}`, { method: "DELETE" });
        state.myStickers = state.myStickers.filter((item) => item.id !== del.dataset.deleteSticker);
        toast("Çıkartma silindi.");
        show("mine");
      } catch (err) {
        toast(err.message);
      }
      return;
    }
    const btn = event.target.closest("[data-sticker-id]");
    if (btn) sendSticker(btn.dataset.stickerId);
  };
  show(startTab);
}

function openLightbox({ image, video }) {
  const box = $("#lightbox");
  const img = $("#lightbox-image");
  const vid = $("#lightbox-video");
  img.hidden = !image;
  vid.hidden = !video;
  if (image) img.src = image;
  if (video) {
    vid.src = video;
    vid.play().catch(() => {});
  } else {
    vid.removeAttribute("src");
    vid.load();
  }
  box.hidden = false;
}

function closeLightbox() {
  const vid = $("#lightbox-video");
  vid.pause();
  vid.removeAttribute("src");
  $("#lightbox").hidden = true;
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function showInstallUi() {
  if (isStandalone()) return;
  $("#rail-install").hidden = false;
  $("#sidebar-install").hidden = false;
  if (!localStorage.getItem("sohbet_install_dismissed")) $("#install-banner").hidden = false;
}

async function promptInstall() {
  if (state.deferredInstall) {
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice.catch(() => {});
    state.deferredInstall = null;
    $("#install-banner").hidden = true;
    return;
  }
  if (isIos()) {
    openModal("Ana Ekrana Ekle", `
      <p>iPhone’da Sohbet’i uygulama gibi kullanmak için:</p>
      <ol>
        <li>Alttaki <strong>Paylaş</strong> düğmesine dokunun.</li>
        <li><strong>Ana Ekrana Ekle</strong> seçeneğini seçin.</li>
        <li><strong>Ekle</strong> ile onaylayın.</li>
      </ol>
    `);
    return;
  }
  toast("Tarayıcı menüsünden Uygulamayı Yükle seçeneğini kullanabilirsiniz.");
}

function setupPwa() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
    navigator.serviceWorker.addEventListener("message", (event) => {
      const data = event.data || {};
      if (data.type === "open-chat" && data.conversationId && state.user) {
        openChat(data.conversationId).catch((err) => toast(err.message));
      }
    });
  }
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstall = event;
    showInstallUi();
  });
  if (isIos() && !isStandalone()) showInstallUi();
  $("#rail-install").onclick = () => promptInstall();
  $("#sidebar-install").onclick = () => promptInstall();
  $("#install-banner-btn").onclick = () => promptInstall();
  $("#install-banner-close").onclick = () => {
    $("#install-banner").hidden = true;
    localStorage.setItem("sohbet_install_dismissed", "1");
  };
  $("#notify-banner-btn").onclick = () => enablePush().then(() => maybeShowNotifyBanner());
  $("#notify-banner-close").onclick = () => {
    $("#notify-banner").hidden = true;
    localStorage.setItem("sohbet_notify_dismissed", "1");
  };
}

function setupConnectivity() {
  updateOfflineUi();
  window.addEventListener("online", () => {
    updateOfflineUi();
    if (state.user) {
      connectSocket();
      loadChats().catch(() => {});
      flushOutbox().catch(() => {});
      toast("Bağlantı geldi. Bekleyen mesajlar gönderiliyor.");
    }
  });
  window.addEventListener("offline", () => {
    updateOfflineUi();
  });
  document.addEventListener("visibilitychange", () => {
    reportAppState();
    if (document.hidden && appLockEnabled() && state.user) lockApp().catch(() => {});
  });
  window.addEventListener("focus", reportAppState);
  window.addEventListener("blur", reportAppState);
}

async function openChatFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const chatId = params.get("chat");
  if (!chatId || !state.user) return;
  if (!state.chats.some((chat) => chat.id === chatId)) {
    await loadChats().catch(() => {});
  }
  if (state.chats.some((chat) => chat.id === chatId)) {
    await openChat(chatId);
  }
}

let typingTimer = null;
function handleTyping() {
  const chat = activeChat();
  if (!chat || !state.socket) return;
  emitActivity(true, "typing");
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => emitActivity(false, "typing"), 1200);
}

async function afterLogin(payload) {
  state.user = payload.user;
  state.token = payload.token || state.token;
  if (payload.token) localStorage.setItem("sohbet_token", payload.token);
  await OfflineStore.set("user", state.user);
  showMessenger();
  updateOfflineUi();
  if (navigator.onLine !== false) connectSocket();
  if (appLockEnabled()) lockApp().catch(() => {});
  await Promise.all([loadChats(), loadUsers(), loadMyStickers()]);
  renderStickerPicker();
  await refreshPushState();
  maybeShowNotifyBanner();
  reportAppState();
  if (navigator.onLine !== false) flushOutbox().catch(() => {});
}

async function logout(callApi = true) {
  stopSpeech();
  cancelRecording();
  window.SohbetCalls?.hangup();
  try {
    const sub = await currentPushSubscription();
    if (sub && callApi) {
      await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {});
    }
  } catch { /* ignore */ }
  if (callApi) await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  state.user = null;
  state.token = "";
  state.chats = [];
  state.activeChatId = null;
  state.pushReady = false;
  state.unlockedChats = new Set();
  hideLockOverlay();
  localStorage.removeItem("sohbet_token");
  await OfflineStore.clearAll();
  $("#notify-banner").hidden = true;
  showAuth();
}

function renderDemoBox() {
  const root = $("#demo-box-root");
  if (!root) return;
  if (!state.demoEnabled) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = `
    <aside class="demo-box">
      <h2>Test hesapları</h2>
      <p>Aile yöneticisi ve örnek üyeler. Şifrelerin tümü <strong>demo123</strong>.</p>
      <div class="demo-grid">
        <button type="button" class="demo-chip" data-demo="ayse">
          <span>Ayşe Yılmaz</span>
          <small>Yönetici · ayse</small>
        </button>
        <button type="button" class="demo-chip" data-demo="mehmet">
          <span>Mehmet Kaya</span>
          <small>Üye · mehmet</small>
        </button>
        <button type="button" class="demo-chip" data-demo="zeynep">
          <span>Zeynep Demir</span>
          <small>Üye · zeynep</small>
        </button>
        <button type="button" class="demo-chip" data-demo="05551234567">
          <span>Can Öztürk</span>
          <small>Üye · 05551234567</small>
        </button>
      </div>
      <p class="demo-note">Yeni üye kaydı için örnek davet kodu: <code>AILE-SOHBET</code></p>
    </aside>
  `;
  root.querySelectorAll("[data-demo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelector('[data-auth-tab="login"]').click();
      $("#login-form").handle.value = btn.dataset.demo;
      $("#login-form").password.value = "demo123";
      $("#login-form").requestSubmit();
    });
  });
}

async function boot() {
  applyTheme();
  setupPwa();
  setupConnectivity();
  $("#emoji-picker").innerHTML = EMOJIS.map((emoji) => `<button type="button" data-emoji="${emoji}">${emoji}</button>`).join("");
  renderStickerPicker();
  if (speechSupported()) window.speechSynthesis.getVoices();
  try {
    const status = await api("/api/auth/status");
    state.needsSetup = status.needsSetup;
    state.demoEnabled = status.demoEnabled === true;
    if (state.needsSetup) {
      $("#invite-field").hidden = true;
      $("#invite-hint").hidden = false;
      $("#invite-hint").textContent = "İlk kayıt olan kişi Aile Yöneticisi olur, davet kodu gerekmez.";
      document.querySelector('[data-auth-tab="register"]').click();
    }
  } catch {
    // ignore
  }
  renderDemoBox();

  if (state.token) {
    try {
      const data = await api("/api/me");
      await afterLogin({ user: data.user, token: state.token });
      await openChatFromQuery();
      return;
    } catch (err) {
      if (isNetworkFailure(err)) {
        const cached = await OfflineStore.get("user");
        if (cached) {
          await afterLogin({ user: cached, token: state.token });
          await openChatFromQuery();
          return;
        }
      }
      localStorage.removeItem("sohbet_token");
      state.token = "";
    }
  }
  showAuth();
}

window.SohbetApp = {
  state,
  toast,
  haptic,
  playTone,
  avatarHtml,
  escapeHtml,
  activeChat,
  stopSpeech,
  telHref,
  promptOfflineCall,
  updateCallFallbackUi,
};

document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.authTab = btn.dataset.authTab;
    document.querySelectorAll("[data-auth-tab]").forEach((el) => el.classList.toggle("active", el === btn));
    $("#login-form").hidden = state.authTab !== "login";
    $("#register-form").hidden = state.authTab !== "register";
  });
});

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthError("#login-error", "");
  const form = event.target;
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: { handle: form.handle.value, password: form.password.value },
    });
    await afterLogin(data);
  } catch (err) {
    setAuthError("#login-error", err.message);
  }
});

$("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthError("#register-error", "");
  const form = event.target;
  try {
    const data = await api("/api/auth/register", {
      method: "POST",
      body: {
        handle: form.handle.value,
        displayName: form.displayName.value,
        password: form.password.value,
        inviteCode: form.inviteCode.value,
      },
    });
    await afterLogin(data);
  } catch (err) {
    setAuthError("#register-error", err.message);
  }
});

$("#chat-search").addEventListener("input", renderChatList);
$("#chat-list").addEventListener("click", (event) => {
  const chatBtn = event.target.closest("[data-chat-id]");
  const userBtn = event.target.closest("[data-user-id]");
  if (chatBtn) openChat(chatBtn.dataset.chatId).catch((err) => toast(err.message));
  if (userBtn) startDirect(userBtn.dataset.userId).catch((err) => toast(err.message));
});

$("#new-chat-btn").onclick = () => openNewChat().catch((err) => toast(err.message));
$("#rail-new-chat").onclick = () => openNewChat().catch((err) => toast(err.message));
$("#new-group-btn").onclick = () => openNewGroup().catch((err) => toast(err.message));
$("#open-profile").onclick = openProfile;
$("#sidebar-profile").onclick = openProfile;
$("#rail-settings").onclick = openSettings;
$("#sidebar-settings").onclick = openSettings;
$("#rail-lock").onclick = () => lockApp().catch((err) => toast(err.message));
$("#sidebar-lock").onclick = () => lockApp().catch((err) => toast(err.message));
$("#chat-lock-btn").onclick = () => {
  const chat = activeChat();
  if (chat) toggleChatLock(chat.id).catch((err) => toast(err.message));
};
$("#lock-keypad").onclick = (event) => {
  const btn = event.target.closest("[data-pin]");
  if (btn) handlePinDigit(btn.dataset.pin).catch((err) => toast(err.message));
};
document.addEventListener("keydown", (event) => {
  if ($("#lock-overlay").hidden) return;
  if (/^\d$/.test(event.key)) handlePinDigit(event.key).catch(() => {});
  if (event.key === "Backspace") handlePinDigit("back").catch(() => {});
  if (event.key === "Escape" && !$("#lock-cancel").hidden) handlePinDigit("cancel").catch(() => {});
});
$("#rail-admin").onclick = () => openAdmin().catch((err) => toast(err.message));
$("#sidebar-admin").onclick = () => openAdmin().catch((err) => toast(err.message));
function toggleTheme() {
  state.theme = state.theme === "dark" ? "light" : "dark";
  if (state.theme === "light" && state.colorTheme === "amoled") state.colorTheme = "klasik";
  applyTheme();
}
$("#theme-toggle").onclick = toggleTheme;
$("#sidebar-theme").onclick = toggleTheme;
$("#logout-btn").onclick = () => logout();
$("#sidebar-logout").onclick = () => logout();
$("#back-btn").onclick = () => {
  state.activeChatId = null;
  renderConversation();
  renderChatList();
  reportAppState();
};
$("#chat-info-btn").onclick = openChatInfo;
$("#chat-peer-btn").onclick = openChatInfo;
$("#voice-call-btn").onclick = () => {
  stopSpeech();
  window.SohbetCalls?.startCall("audio");
};
$("#video-call-btn").onclick = () => {
  stopSpeech();
  window.SohbetCalls?.startCall("video");
};
$("#pstn-call-btn").onclick = () => {
  const tel = telHref(activeChat()?.peer?.phone);
  if (tel) window.location.href = tel;
  else toast("Bu kişinin telefon numarası kayıtlı değil.");
};
$("#chat-search-btn").onclick = () => {
  const wrap = $("#message-search-wrap");
  wrap.hidden = !wrap.hidden;
  if (!wrap.hidden) $("#message-search").focus();
};
$("#message-search").addEventListener("input", async () => {
  const chat = activeChat();
  if (!chat) return;
  const q = $("#message-search").value.trim();
  try {
    const data = await api(`/api/chats/${chat.id}/messages?q=${encodeURIComponent(q)}`);
    state.messages = visibleMessages(data.messages);
  } catch (err) {
    const cached = (await OfflineStore.get(`messages:${chat.id}`)) || [];
    const needle = q.toLocaleLowerCase("tr-TR");
    state.messages = needle
      ? cached.filter((msg) => String(msg.body || "").toLocaleLowerCase("tr-TR").includes(needle))
      : await mergeOutboxMessages(chat.id, cached);
    if (!cached.length && !isNetworkFailure(err)) toast(err.message);
  }
  renderConversation();
});
$("#composer").addEventListener("submit", sendMessage);
$("#message-input").addEventListener("input", handleTyping);
$("#message-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});
$("#emoji-btn").onclick = () => {
  $("#sticker-picker").hidden = true;
  $("#emoji-picker").hidden = !$("#emoji-picker").hidden;
};
$("#sticker-btn").onclick = async () => {
  $("#emoji-picker").hidden = true;
  const picker = $("#sticker-picker");
  picker.hidden = !picker.hidden;
  if (!picker.hidden) {
    await loadMyStickers().catch(() => {});
    renderStickerPicker();
  }
};
$("#emoji-picker").onclick = (event) => {
  const btn = event.target.closest("[data-emoji]");
  if (!btn) return;
  const input = $("#message-input");
  input.value += btn.dataset.emoji;
  input.focus();
};
$("#attach-btn").onclick = () => $("#file-input").click();
$("#file-input").onchange = () => {
  const file = $("#file-input").files[0] || null;
  if (file) {
    const error = validateLocalFile(file);
    if (error) {
      toast(error);
      $("#file-input").value = "";
      return;
    }
  }
  revokePreview();
  state.file = file;
  if (file && ["image", "video"].includes(classifyLocalFile(file))) {
    state.previewUrl = URL.createObjectURL(file);
  }
  renderAttachPreview();
};
$("#mic-btn").onclick = () => startRecording();
$("#translate-draft-btn").onclick = () => translateDraft();
$("#record-cancel").onclick = () => cancelRecording();
$("#record-send").onclick = () => finishRecording(true);
$("#cancel-reply").onclick = () => {
  state.replyTo = null;
  renderReplyBar();
};
$("#message-list").addEventListener("click", async (event) => {
  const replyId = event.target.dataset.reply;
  const deleteId = event.target.dataset.delete;
  const speakId = event.target.closest("[data-speak]")?.dataset.speak;
  const translateId = event.target.closest("[data-translate]")?.dataset.translate;
  const hideId = event.target.closest("[data-translate-hide]")?.dataset.translateHide;
  const image = event.target.closest(".inline-image");
  const expand = event.target.closest("[data-video-src]");
  const callbackKind = event.target.closest("[data-callback-kind]")?.dataset.callbackKind;
  if (speakId) {
    const msg = state.messages.find((item) => item.id === speakId);
    if (msg?.body) speakText(msg.body, msg.id);
  }
  if (translateId) translateMessage(translateId);
  if (hideId && state.translations[hideId]) {
    state.translations[hideId].hidden = true;
    renderConversation();
  }
  if (replyId) {
    state.replyTo = state.messages.find((msg) => msg.id === replyId);
    renderReplyBar();
  }
  if (deleteId) {
    try {
      const data = await api(`/api/messages/${deleteId}`, { method: "DELETE" });
      state.messages = state.messages.map((msg) => (msg.id === deleteId ? data.message : msg));
      renderConversation();
    } catch (err) {
      toast(err.message);
    }
  }
  if (image) openLightbox({ image: image.src });
  if (expand) openLightbox({ video: expand.dataset.videoSrc });
  if (callbackKind) {
    stopSpeech();
    window.SohbetCalls?.startCall(callbackKind === "video" ? "video" : "audio");
  }
});
$("#message-list").addEventListener("change", (event) => {
  const select = event.target.closest("[data-translate-lang]");
  if (!select) return;
  translateMessage(select.dataset.translateLang, select.value);
});
$("#lightbox-close").onclick = closeLightbox;
$("#lightbox").onclick = (event) => {
  if (event.target.id === "lightbox") closeLightbox();
};

boot();
