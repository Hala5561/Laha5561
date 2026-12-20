const views = [...document.querySelectorAll(".view")];
const navButtons = [...document.querySelectorAll("[data-view]")];
const themeToggle = document.getElementById("theme-toggle");

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("tk-theme", theme);
}

function initTheme() {
  const saved = localStorage.getItem("tk-theme");
  const preferred = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  setTheme(saved || preferred);
}

function showView(name) {
  views.forEach((view) => view.classList.toggle("active", view.id === `view-${name}`));
  document.querySelectorAll(".nav [data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === name);
  });
  if (name === "ozet" || name === "gecmis") refreshHistory();
}

navButtons.forEach((btn) => {
  btn.addEventListener("click", () => showView(btn.dataset.view));
});

themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  setTheme(next);
});

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "İstek başarısız");
  }
  return data;
}

function verdictClass(verdict) {
  if (verdict === "Güvenli Görünüyor") return "verdict-Güvenli";
  return `verdict-${verdict}`;
}

function renderResult(target, payload, kind) {
  target.hidden = false;
  target.replaceChildren();
  const title = document.createElement("h2");
  title.className = verdictClass(payload.verdict);
  title.textContent = `${payload.verdict} · risk ${payload.riskScore}/100`;
  target.append(title);

  const meta = document.createElement("p");
  meta.className = "mono";
  if (kind === "file") meta.textContent = payload.sha256 || "";
  if (kind === "url") meta.textContent = payload.url || "";
  if (kind === "password") meta.textContent = payload.summaryLine || "";
  if (meta.textContent) target.append(meta);

  const list = document.createElement("ul");
  const items = payload.reasons || payload.findings || payload.notes || [];
  items.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    list.append(li);
  });
  target.append(list);
}

async function sha256Hex(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha1Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-1", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function magicHex(buffer) {
  return [...new Uint8Array(buffer.slice(0, 64))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function looksTextual(file) {
  const name = file.name.toLowerCase();
  return (
    file.type.startsWith("text/") ||
    /\.(txt|js|ps1|bat|cmd|vbs|hta|html|json|xml|csv|py|sh|md)$/i.test(name)
  );
}

async function scanSelectedFile(file) {
  if (file.size > 64 * 1024 * 1024) {
    throw new Error("64 MB üzerindeki dosyalar tarayıcıda özetlenmez. Masaüstü tarayıcıyı kullanın.");
  }
  const buffer = await file.arrayBuffer();
  const sha256 = await sha256Hex(buffer);
  let textSample = "";
  if (looksTextual(file) || file.size < 4096) {
    textSample = new TextDecoder("utf-8", { fatal: false }).decode(buffer.slice(0, 4096));
  }
  return api("/api/scan-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      size: file.size,
      mime: file.type,
      sha256,
      magicHex: magicHex(buffer),
      textSample,
    }),
  });
}

const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const fileResult = document.getElementById("file-result");

document.getElementById("pick-file").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  if (!fileInput.files[0]) return;
  try {
    const result = await scanSelectedFile(fileInput.files[0]);
    renderResult(fileResult, result, "file");
    refreshHistory();
  } catch (error) {
    renderResult(fileResult, { verdict: "Şüpheli", riskScore: 0, reasons: [error.message] }, "file");
  }
});

["dragenter", "dragover"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("drag");
  });
});
["dragleave", "drop"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("drag");
  });
});
dropzone.addEventListener("drop", async (event) => {
  const file = event.dataTransfer.files[0];
  if (!file) return;
  try {
    const result = await scanSelectedFile(file);
    renderResult(fileResult, result, "file");
    refreshHistory();
  } catch (error) {
    renderResult(fileResult, { verdict: "Şüpheli", riskScore: 0, reasons: [error.message] }, "file");
  }
});

document.getElementById("hash-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const sha256 = document.getElementById("hash-input").value.trim().toLowerCase();
  try {
    const result = await api("/api/scan-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha256, filename: "", size: 0, mime: "", magicHex: "", textSample: "" }),
    });
    renderResult(fileResult, result, "file");
    refreshHistory();
  } catch (error) {
    renderResult(fileResult, { verdict: "Şüpheli", riskScore: 0, reasons: [error.message] }, "file");
  }
});

document.getElementById("url-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = document.getElementById("url-input").value.trim();
  const target = document.getElementById("url-result");
  try {
    const result = await api("/api/scan-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    renderResult(target, result, "url");
    refreshHistory();
  } catch (error) {
    renderResult(target, { verdict: "Şüpheli", riskScore: 0, findings: [error.message] }, "url");
  }
});

function passwordStrength(password) {
  let charset = 0;
  if (/[a-z]/.test(password)) charset += 26;
  if (/[A-Z]/.test(password)) charset += 26;
  if (/\d/.test(password)) charset += 10;
  if (/[^A-Za-z0-9]/.test(password)) charset += 24;
  if (/[çğıöşüÇĞİÖŞÜ]/.test(password)) charset += 12;
  const entropy = password.length * Math.log2(Math.max(charset, 1));
  let score = Math.min(100, Math.round((entropy / 80) * 100));
  if (password.length < 8) score = Math.min(score, 25);
  if (/^(.)\1+$/.test(password) || /123456|password|sifre|qwerty/i.test(password)) {
    score = Math.min(score, 15);
  }
  return { score, entropy: Math.round(entropy * 10) / 10 };
}

document.getElementById("password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.getElementById("password-input").value;
  const target = document.getElementById("password-result");
  const { score, entropy } = passwordStrength(password);
  try {
    const sha1 = await sha1Hex(password);
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    const range = await api("/api/check-password-prefix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefix }),
    });
    const hit = (range.suffixes || []).find((row) => row.suffix === suffix);
    const breachCount = hit ? hit.count : 0;
    const leaked = breachCount > 0;
    const notes = [
      leaked
        ? `Bu şifre bilinen sızıntılarda ${breachCount.toLocaleString("tr-TR")} kez görüldü.`
        : range.available
          ? "Bu şifre Pwned Passwords listesinde görünmedi."
          : "Sızıntı servisine şu anda ulaşılamadı; güç puanı yine hesaplandı.",
      `Güç puanı: ${score}/100`,
      `Tahmini entropi: ${entropy} bit`,
      "Şifre tarayıcıdan çıkmadı; yalnızca SHA-1 öneki kontrol edildi.",
    ];
    const verdict = leaked ? "Tehlikeli" : score < 50 ? "Şüpheli" : "Temiz";
    renderResult(
      target,
      {
        verdict,
        riskScore: leaked ? 90 : Math.max(0, 100 - score),
        notes,
        summaryLine: `Entropi ${entropy} bit`,
      },
      "password"
    );
    await api("/api/password-check-summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leaked, breachCount, strength: score, entropy }),
    });
    refreshHistory();
  } catch (error) {
    renderResult(target, { verdict: "Şüpheli", riskScore: 0, notes: [error.message] }, "password");
  }
});

function randomIndex(max) {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return array[0] % max;
}

function generatePassword() {
  const length = Number(document.getElementById("pw-length").value);
  const turkish = document.getElementById("pw-turkish").checked;
  let alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+";
  if (turkish) alphabet += "çğıöşüÇĞİÖŞÜ";
  let out = "";
  for (let i = 0; i < length; i += 1) out += alphabet[randomIndex(alphabet.length)];
  document.getElementById("pw-output").textContent = out;
}

document.getElementById("pw-generate").addEventListener("click", generatePassword);
document.getElementById("pw-length").addEventListener("input", (event) => {
  document.getElementById("pw-length-label").textContent = event.target.value;
});
document.getElementById("pw-copy").addEventListener("click", async () => {
  const value = document.getElementById("pw-output").textContent;
  if (value) await navigator.clipboard.writeText(value);
});

async function refreshHistory() {
  const filter = document.getElementById("history-filter").value;
  const query = filter ? `?type=${encodeURIComponent(filter)}` : "";
  try {
    const data = await api(`/api/history${query}`);
    document.getElementById("stat-total").textContent = data.summary.total;
    document.getElementById("stat-threats").textContent = data.summary.threats;
    document.getElementById("stat-clean").textContent = data.summary.clean;
    document.getElementById("stat-score").textContent = data.summary.securityScore;
    const list = document.getElementById("history-list");
    list.replaceChildren();
    if (!data.items.length) {
      const empty = document.createElement("p");
      empty.textContent = "Henüz kayıt yok.";
      list.append(empty);
      return;
    }
    data.items.forEach((item) => {
      const article = document.createElement("article");
      const header = document.createElement("header");
      const title = document.createElement("strong");
      title.textContent = item.title || item.type;
      const verdict = document.createElement("span");
      verdict.className = verdictClass(item.verdict);
      verdict.textContent = `${item.verdict} · ${item.riskScore}`;
      header.append(title, verdict);
      const typeLabels = {
        file: "Dosya",
        url: "Bağlantı",
        password_check: "Şifre kontrolü",
        desktop: "Masaüstü",
      };
      const meta = document.createElement("p");
      meta.textContent = `${typeLabels[item.type] || item.type} · ${new Date(item.createdAt).toLocaleString("tr-TR")}`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn ghost";
      del.textContent = "Sil";
      del.addEventListener("click", async () => {
        await api(`/api/history/${item.id}`, { method: "DELETE" });
        refreshHistory();
      });
      article.append(header, meta, del);
      list.append(article);
    });
  } catch (error) {
    console.error(error);
  }
}

document.getElementById("history-filter").addEventListener("change", refreshHistory);
document.getElementById("export-history").addEventListener("click", () => {
  window.location.href = "/api/history/export";
});

async function loadHealth() {
  try {
    const health = await api("/api/health");
    document.getElementById("storage-pill").textContent = health.storage;
  } catch {
    document.getElementById("storage-pill").textContent = "Sunucuya ulaşılamadı";
  }
}

initTheme();
loadHealth();
refreshHistory();
generatePassword();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
