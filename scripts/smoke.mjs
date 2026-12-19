import { spawnSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { io } from "socket.io-client";
import puppeteer from "puppeteer-core";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function req(path, { method = "GET", token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (form) payload = form;
  else if (body) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function login(handle, password = "demo123") {
  const { res, data } = await req("/api/auth/login", {
    method: "POST",
    body: { handle, password },
  });
  assert(res.ok, `Giriş başarısız: ${handle} ${data.error || res.status}`);
  return data;
}

function pngBytes() {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
}

async function main() {
  const health = await req("/api/health");
  assert(health.res.ok && health.data.ok, "Sağlık kontrolü başarısız");

  const admin = await login("ayse");
  const member = await login("mehmet");
  assert(admin.user.isAdmin, "ayse yönetici olmalı");

  const noInvite = await req("/api/auth/register", {
    method: "POST",
    body: {
      handle: "yabanci",
      displayName: "Yabancı",
      password: "demo123",
      inviteCode: "",
    },
  });
  assert(noInvite.res.status === 400, "Davetsiz kayıt reddedilmeli");
  assert(noInvite.data.error === "Geçersiz davet kodu", "Davetsiz kayıt mesajı hatalı");

  const badInvite = await req("/api/auth/register", {
    method: "POST",
    body: {
      handle: "yabanci2",
      displayName: "Yabancı",
      password: "demo123",
      inviteCode: "YANLIS-KOD",
    },
  });
  assert(badInvite.data.error === "Geçersiz davet kodu", "Geçersiz davet kodu mesajı yok");

  const handle = `uye${Date.now().toString().slice(-6)}`;
  const registered = await req("/api/auth/register", {
    method: "POST",
    body: {
      handle,
      displayName: "Elif Kaya",
      password: "demo123",
      inviteCode: "AILE-SOHBET",
    },
  });
  assert(registered.res.status === 201, `Davetli kayıt başarısız: ${registered.data.error}`);

  const overview = await req("/api/admin/overview", { token: admin.token });
  assert(overview.res.ok, "Yönetici paneli açılamadı");
  assert(overview.data.activeInvites.some((invite) => invite.code === "AILE-SOHBET"), "Aktif davet kodu yok");

  const created = await req("/api/admin/invites", {
    method: "POST",
    token: admin.token,
    body: { kind: "single" },
  });
  assert(created.res.status === 201, "Tek kullanımlık kod üretilemedi");

  const singleHandle = `tek${Date.now().toString().slice(-6)}`;
  const singleReg = await req("/api/auth/register", {
    method: "POST",
    body: {
      handle: singleHandle,
      displayName: "Tek Kullanım",
      password: "demo123",
      inviteCode: created.data.invite.code,
    },
  });
  assert(singleReg.res.status === 201, "Tek kullanımlık kod ile kayıt başarısız");

  const reused = await req("/api/auth/register", {
    method: "POST",
    body: {
      handle: `tekb${Date.now().toString().slice(-5)}`,
      displayName: "İkinci",
      password: "demo123",
      inviteCode: created.data.invite.code,
    },
  });
  assert(reused.data.error === "Geçersiz davet kodu", "Tek kullanımlık kod ikinci kez çalışmamalı");

  const revoked = await req("/api/admin/invites", {
    method: "POST",
    token: admin.token,
    body: { kind: "multi" },
  });
  await req(`/api/admin/invites/${revoked.data.invite.id}/revoke`, {
    method: "POST",
    token: admin.token,
  });
  const revokedReg = await req("/api/auth/register", {
    method: "POST",
    body: {
      handle: `ipt${Date.now().toString().slice(-6)}`,
      displayName: "İptal",
      password: "demo123",
      inviteCode: revoked.data.invite.code,
    },
  });
  assert(revokedReg.data.error === "Geçersiz davet kodu", "İptal edilen kod kabul edilmemeli");

  const direct = await req("/api/chats/direct", {
    method: "POST",
    token: admin.token,
    body: { userId: registered.data.user.id },
  });
  assert(direct.res.ok, "Birebir sohbet açılamadı");

  const sent = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    body: { body: "Merhaba Elif, davet kodun çalıştı." },
  });
  assert(sent.res.status === 201, `Mesaj gönderilemedi: ${sent.data.error}`);

  const form = new FormData();
  form.append("body", "Fotoğraf ektedir");
  form.append("file", new Blob([pngBytes()], { type: "image/png" }), "aile.png");
  const uploaded = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    form,
  });
  assert(uploaded.res.status === 201, `Görsel yüklenemedi: ${uploaded.data.error}`);
  assert(uploaded.data.message.attachment?.url, "Yüklenen görsel adresi yok");

  const fileRes = await fetch(`${BASE}${uploaded.data.message.attachment.url}`, {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  assert(fileRes.ok, "Yüklenen görsel okunamadı");
  assert((fileRes.headers.get("content-type") || "").includes("image/png"), "Görsel Content-Type hatalı");
  assert((fileRes.headers.get("cache-control") || "").includes("immutable"), "Görsel önbellek başlığı yok");

  const mediaDir = mkdtempSync(join(tmpdir(), "sohbet-smoke-"));
  const videoPath = join(mediaDir, "klip.mp4");
  const audioPath = join(mediaDir, "sesli-mesaj.webm");
  const videoGen = spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=teal:s=160x120:d=1", "-pix_fmt", "yuv420p", videoPath], { encoding: "utf8" });
  const audioGen = spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libopus", audioPath], { encoding: "utf8" });
  assert(videoGen.status === 0, `Test videosu üretilemedi: ${videoGen.stderr}`);
  assert(audioGen.status === 0, `Test sesi üretilemedi: ${audioGen.stderr}`);

  const videoForm = new FormData();
  videoForm.append("body", "Video ektedir");
  videoForm.append("file", new Blob([readFileSync(videoPath)], { type: "video/mp4" }), "klip.mp4");
  const videoUp = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    form: videoForm,
  });
  assert(videoUp.res.status === 201, `Video yüklenemedi: ${videoUp.data.error}`);
  assert(videoUp.data.message.type === "video", "Video mesaj tipi hatalı");

  const rangeRes = await fetch(`${BASE}${videoUp.data.message.attachment.url}`, {
    headers: { Authorization: `Bearer ${admin.token}`, Range: "bytes=0-31" },
  });
  assert(rangeRes.status === 206, `Video Range yanıtı 206 olmalı, gelen: ${rangeRes.status}`);
  assert((rangeRes.headers.get("content-type") || "").includes("video/mp4"), "Video Content-Type hatalı");
  assert((rangeRes.headers.get("accept-ranges") || "").includes("bytes"), "Accept-Ranges yok");
  assert((rangeRes.headers.get("content-range") || "").startsWith("bytes 0-31/"), "Content-Range hatalı");
  assert((rangeRes.headers.get("cache-control") || "").includes("max-age=31536000"), "Video önbellek başlığı yok");

  const audioForm = new FormData();
  audioForm.append("file", new Blob([readFileSync(audioPath)], { type: "audio/webm" }), "sesli-mesaj.webm");
  const audioUp = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    form: audioForm,
  });
  assert(audioUp.res.status === 201, `Ses yüklenemedi: ${audioUp.data.error}`);
  assert(audioUp.data.message.type === "audio", "Ses mesaj tipi hatalı");
  const audioRange = await fetch(`${BASE}${audioUp.data.message.attachment.url}`, {
    headers: { Authorization: `Bearer ${admin.token}`, Range: "bytes=0-15" },
  });
  assert(audioRange.status === 206, `Ses Range yanıtı 206 olmalı, gelen: ${audioRange.status}`);
  assert((audioRange.headers.get("content-type") || "").includes("audio/"), "Ses Content-Type hatalı");

  const stickerForm = new FormData();
  stickerForm.append("stickerId", "heart");
  const stickerUp = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    form: stickerForm,
  });
  assert(stickerUp.res.status === 201, `Sticker gönderilemedi: ${stickerUp.data.error}`);
  assert(stickerUp.data.message.type === "sticker", "Sticker tipi hatalı");

  const chatsAfter = await req("/api/chats", { token: registered.data.token });
  const previewChat = chatsAfter.data.chats.find((chat) => chat.id === direct.data.chat.id);
  assert(previewChat?.lastMessage?.body === "Sticker", "Sohbet listesinde Sticker önizlemesi yok");

  const manifest = await fetch(`${BASE}/manifest.webmanifest`);
  const sw = await fetch(`${BASE}/sw.js`);
  const icon = await fetch(`${BASE}/icons/icon-192.png`);
  assert(manifest.ok, "Manifest sunulamadı");
  assert(sw.ok, "Service worker sunulamadı");
  assert(icon.ok, "PWA ikonu sunulamadı");
  const manifestJson = await manifest.json();
  assert(manifestJson.name === "Sohbet" && manifestJson.display === "standalone", "Manifest içeriği hatalı");
  const swText = await sw.text();
  const precacheNeedles = [
    "/index.html",
    "/styles.css",
    "/app.js",
    "/calls.js",
    "/stickers.js",
    "/manifest.webmanifest",
    "/favicon.svg",
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/socket.io/socket.io.js",
  ];
  for (const asset of precacheNeedles) {
    assert(swText.includes(asset), `Service worker önbellek listesinde yok: ${asset}`);
  }
  assert(swText.includes("addEventListener(\"push\""), "Service worker push dinleyicisi yok");
  assert(swText.includes("notificationclick"), "Service worker notificationclick yok");
  assert(swText.includes("/?chat="), "Bildirim tıklanınca sohbet derin bağlantısı yok");

  const unauthKey = await req("/api/push/public-key");
  assert(unauthKey.res.status === 401, "VAPID açık anahtar oturum istemeli");
  const pushKey = await req("/api/push/public-key", { token: admin.token });
  assert(pushKey.res.ok && typeof pushKey.data.publicKey === "string" && pushKey.data.publicKey.length > 20, "VAPID açık anahtar alınamadı");

  const fakeSub = {
    endpoint: `https://push.example.test/smoke-${Date.now()}`,
    keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
  };
  const subscribed = await req("/api/push/subscribe", {
    method: "POST",
    token: registered.data.token,
    body: { subscription: fakeSub },
  });
  assert(subscribed.res.status === 201 && subscribed.data.ok, `Push aboneliği kaydedilemedi: ${subscribed.data.error}`);
  const unsubscribed = await req("/api/push/unsubscribe", {
    method: "POST",
    token: registered.data.token,
    body: { endpoint: fakeSub.endpoint },
  });
  assert(unsubscribed.res.ok && unsubscribed.data.ok, "Push aboneliği silinemedi");

  const clientId = `smoke-client-${Date.now()}`;
  const firstOutbox = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    body: { body: "Çevrimdışı kuyruk denemesi", clientId },
  });
  assert(firstOutbox.res.status === 201, `İstemci kimlikli mesaj gönderilemedi: ${firstOutbox.data.error}`);
  const secondOutbox = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    body: { body: "Çevrimdışı kuyruk denemesi", clientId },
  });
  assert(secondOutbox.res.ok, "Aynı clientId ikinci kez reddedilmemeli");
  assert(secondOutbox.data.message.id === firstOutbox.data.message.id, "Çevrimdışı kuyruk yinelenen mesaj üretti");
  assert(firstOutbox.data.message.clientId === clientId, "Mesaj clientId dönmedi");

  await new Promise((resolve, reject) => {
    const a = io(BASE, { auth: { token: admin.token } });
    const b = io(BASE, { auth: { token: registered.data.token } });
    const timer = setTimeout(() => {
      a.close();
      b.close();
      reject(new Error("WebSocket zaman aşımı"));
    }, 8000);
    let ready = 0;
    const done = (err) => {
      clearTimeout(timer);
      a.close();
      b.close();
      if (err) reject(err);
      else resolve();
    };
    const maybeStart = () => {
      ready += 1;
      if (ready < 2) return;
      b.once("typing", (payload) => {
        try {
          assert(payload.isTyping === true && payload.kind === "recording", "Kayıt göstergesi gelmedi");
        } catch (err) {
          done(err);
          return;
        }
        b.once("call:incoming", (call) => {
          try {
            assert(call.kind === "video" && call.from?.displayName, "Gelen arama sinyali yok");
          } catch (err) {
            done(err);
            return;
          }
          b.emit("call:accept", { callId: call.callId });
        });
        a.once("call:accepted", (accepted) => {
          a.emit("call:offer", { callId: accepted.callId, sdp: { type: "offer", sdp: "v=0" } });
        });
        b.once("call:offer", (offer) => {
          try {
            assert(offer.sdp?.type === "offer", "Offer iletilmedi");
          } catch (err) {
            done(err);
            return;
          }
          b.emit("call:hangup", { callId: offer.callId });
          done();
        });
        a.emit("call:invite", { chatId: direct.data.chat.id, kind: "video", callId: `smoke-${Date.now()}` });
      });
      a.emit("typing", { chatId: direct.data.chat.id, isTyping: true, kind: "recording" });
    };
    a.on("connect", maybeStart);
    b.on("connect", maybeStart);
    a.on("connect_error", (err) => done(err));
    b.on("connect_error", (err) => done(err));
  });
  rmSync(mediaDir, { recursive: true, force: true });

  const inbox = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    token: registered.data.token,
  });
  assert(inbox.data.messages.some((msg) => msg.body.includes("davet kodun")), "Alıcı mesajı göremedi");

  const group = await req("/api/chats/group", {
    method: "POST",
    token: member.token,
    body: { name: "Duman Grubu", memberIds: [admin.user.id, registered.data.user.id] },
  });
  assert(group.res.status === 201, `Grup oluşturulamadı: ${group.data.error}`);

  const forbidden = await req("/api/admin/overview", { token: member.token });
  assert(forbidden.res.status === 403, "Üye yönetici paneline girmemeli");

  const unauthTranslate = await req("/api/translate", { method: "POST", body: { text: "Hello" } });
  assert(unauthTranslate.res.status === 401, "Çeviri oturum istemeli");
  const emptyTranslate = await req("/api/translate", { method: "POST", token: admin.token, body: { text: "  " } });
  assert(emptyTranslate.res.status === 400, "Boş çeviri reddedilmeli");
  const badLang = await req("/api/translate", {
    method: "POST",
    token: admin.token,
    body: { text: "Hello", targetLang: "xx" },
  });
  assert(badLang.res.status === 400, "Geçersiz dil reddedilmeli");
  const translated = await req("/api/translate", {
    method: "POST",
    token: admin.token,
    body: { text: "Good morning", targetLang: "tr", sourceLang: "en" },
  });
  if (translated.res.ok) {
    assert(translated.data.translatedText, "Çeviri metni boş");
  } else {
    assert(translated.res.status === 503, `Çeviri beklenmeyen durum: ${translated.res.status}`);
    assert(String(translated.data.error || "").length > 0, "Çeviri hata mesajı yok");
  }

  const chromePath = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
  });
  try {
    for (const viewport of [
      { name: "masaüstü", width: 1280, height: 800 },
      { name: "mobil", width: 390, height: 844 },
    ]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (err) => errors.push(String(err.message || err)));
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      await page.setViewport({ width: viewport.width, height: viewport.height, isMobile: viewport.width < 500 });
      await page.goto(BASE, { waitUntil: "networkidle0", timeout: 20000 });
      await page.waitForSelector("#login-form", { timeout: 8000 });
      await page.waitForSelector('[data-demo="ayse"]', { timeout: 8000 });
      await page.$eval('[data-demo="ayse"]', (el) => el.scrollIntoView({ block: "center" }));
      await page.click('[data-demo="ayse"]');
      await page.waitForSelector("#messenger:not([hidden])", { timeout: 8000 });
      await page.waitForSelector("#chat-list .chat-item, #chat-list .hero-copy", { timeout: 8000 });
      const profileSel = viewport.width < 500 ? "#sidebar-profile" : "#open-profile";
      await page.waitForSelector(profileSel, { timeout: 5000 });
      await page.click(profileSel);
      await page.waitForSelector("#push-toggle", { timeout: 5000 });
      const pushLabel = await page.$eval("#push-toggle", (el) => el.textContent);
      assert(pushLabel.includes("Bildirimleri Aç") || pushLabel.includes("Bildirimleri Kapat"), `${viewport.name} profilinde bildirim düğmesi yok`);
      const bannerText = await page.$eval("#offline-banner", (el) => el.textContent);
      assert(bannerText.includes("İnternet bağlantısı yok"), `${viewport.name} çevrimdışı bandı metni yok`);
      const outboxReady = await page.evaluate(() => typeof window.SohbetApp?.state === "object");
      assert(outboxReady, `${viewport.name} uygulama durumu yok`);
      const sourceHasOutbox = await page.evaluate(async () => {
        const text = await fetch("/app.js").then((res) => res.text());
        return text.includes("flushOutbox") && text.includes("Bekliyor") && text.includes("sohbet-offline");
      });
      assert(sourceHasOutbox, `${viewport.name} çevrimdışı giden kutusu kodu yok`);
      const swReady = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return false;
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg?.active || reg?.waiting || reg?.installing);
      });
      assert(swReady, `${viewport.name} service worker hazır değil`);
      assert(errors.length === 0, `${viewport.name} konsol hataları: ${errors.join(" | ")}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }

  console.log("Duman testi başarılı");
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
