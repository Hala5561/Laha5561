import { spawnSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { io } from "socket.io-client";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DB_PATH = join(ROOT, "data", "sohbet.db");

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

  const badPhone = await req("/api/me", {
    method: "PATCH",
    token: admin.token,
    body: { displayName: admin.user.displayName, bio: admin.user.bio, phone: "123" },
  });
  assert(badPhone.res.status === 400, "Geçersiz telefon reddedilmeli");
  const savedPhone = await req("/api/me", {
    method: "PATCH",
    token: member.token,
    body: { displayName: member.user.displayName, bio: member.user.bio, phone: "0555 222 33 44" },
  });
  assert(savedPhone.res.ok, `Telefon kaydedilemedi: ${savedPhone.data.error}`);
  assert(savedPhone.data.user.phone === "05552223344", "Telefon numarası normalize edilmedi");
  const meAfterPhone = await req("/api/me", { token: member.token });
  assert(meAfterPhone.data.user.phone === "05552223344", "Kaydedilen telefon okunamadı");
  const adminChatsForPhone = await req("/api/chats", { token: admin.token });
  const mehmetChat = adminChatsForPhone.data.chats.find((chat) => chat.peer?.handle === "mehmet");
  assert(mehmetChat?.peer?.phone === "05552223344", "Sohbet önbelleği için kişi telefonu yok");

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

  const unauthStickers = await req("/api/stickers");
  assert(unauthStickers.res.status === 401, "Özel çıkartma listesi oturum istemeli");

  const emojiStickerForm = new FormData();
  emojiStickerForm.append("emoji", "🎉");
  emojiStickerForm.append("bgFrom", "#6d28d9");
  emojiStickerForm.append("bgTo", "#a78bfa");
  emojiStickerForm.append("caption", "Aile");
  emojiStickerForm.append("captionPos", "bottom");
  emojiStickerForm.append("shape", "heart");
  emojiStickerForm.append("animation", "pulse");
  const createdSticker = await req("/api/stickers", {
    method: "POST",
    token: admin.token,
    form: emojiStickerForm,
  });
  assert(createdSticker.res.status === 201, `Emoji çıkartması kaydedilemedi: ${createdSticker.data.error}`);
  assert(createdSticker.data.sticker?.id, "Özel çıkartma kimliği yok");
  assert(createdSticker.data.sticker.shape === "heart", "Çıkartma şekli kaydedilmedi");
  assert(createdSticker.data.sticker.animation === "pulse", "Çıkartma animasyonu kaydedilmedi");

  const photoStickerForm = new FormData();
  photoStickerForm.append("image", new Blob([pngBytes()], { type: "image/png" }), "cikartma.png");
  photoStickerForm.append("caption", "Foto");
  photoStickerForm.append("shape", "round");
  photoStickerForm.append("animation", "bounce");
  const photoSticker = await req("/api/stickers", {
    method: "POST",
    token: admin.token,
    form: photoStickerForm,
  });
  assert(photoSticker.res.status === 201, `Fotoğraf çıkartması kaydedilemedi: ${photoSticker.data.error}`);
  assert(photoSticker.data.sticker?.imageUrl, "Fotoğraf çıkartması görsel adresi yok");
  const stickerImage = await fetch(`${BASE}${photoSticker.data.sticker.imageUrl}`, {
    headers: { Authorization: `Bearer ${registered.data.token}` },
  });
  assert(stickerImage.ok, "Alıcı çıkartma görselini okuyamadı");

  const listedStickers = await req("/api/stickers", { token: admin.token });
  assert(listedStickers.res.ok, "Özel çıkartmalar listelenemedi");
  assert(listedStickers.data.stickers.some((item) => item.id === createdSticker.data.sticker.id), "Kaydedilen çıkartma listede yok");

  const customSendForm = new FormData();
  customSendForm.append("stickerId", `custom:${createdSticker.data.sticker.id}`);
  const customSent = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    form: customSendForm,
  });
  assert(customSent.res.status === 201, `Özel çıkartma gönderilemedi: ${customSent.data.error}`);
  assert(customSent.data.message.type === "sticker", "Özel çıkartma mesaj tipi hatalı");
  assert(customSent.data.message.customSticker?.id === createdSticker.data.sticker.id, "Alıcı için özel çıkartma verisi yok");
  assert(customSent.data.message.customSticker?.caption === "Aile", "Özel çıkartma yazısı iletilmedi");
  assert(customSent.data.message.customSticker?.animation === "pulse", "Özel çıkartma animasyonu iletilmedi");

  const inboxCustom = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    token: registered.data.token,
  });
  const receivedCustom = inboxCustom.data.messages.find((msg) => msg.customSticker?.id === createdSticker.data.sticker.id);
  assert(receivedCustom, "Alıcı özel hareketli çıkartmayı göremedi");
  assert(receivedCustom.customSticker.shape === "heart", "Alıcı çıkartma şeklini göremedi");

  const stolenDelete = await req(`/api/stickers/${createdSticker.data.sticker.id}`, {
    method: "DELETE",
    token: registered.data.token,
  });
  assert(stolenDelete.res.status === 403, "Başkasının çıkartması silinememeli");

  const deletedSticker = await req(`/api/stickers/${createdSticker.data.sticker.id}`, {
    method: "DELETE",
    token: admin.token,
  });
  assert(deletedSticker.res.ok && deletedSticker.data.ok, "Kendi çıkartması silinemedi");
  const listedAfterDelete = await req("/api/stickers", { token: admin.token });
  assert(!listedAfterDelete.data.stickers.some((item) => item.id === createdSticker.data.sticker.id), "Silinen çıkartma listede kaldı");
  const stillRenderable = await req(`/api/stickers/${createdSticker.data.sticker.id}`, { token: registered.data.token });
  assert(stillRenderable.res.ok && stillRenderable.data.sticker?.caption === "Aile", "Silinen çıkartma eski mesajlarda durmalı");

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
  assert(swText.includes("data.callId"), "Arama bildirimi callId derin bağlantısı yok");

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

  const ringMs = Number(process.env.CALL_RING_MS) > 0 ? Number(process.env.CALL_RING_MS) : 45000;

  function waitFor(socket, event, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${event} zaman aşımı`)), timeoutMs);
      socket.once(event, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  await new Promise((resolve, reject) => {
    const caller = io(BASE, { auth: { token: admin.token } });
    const timer = setTimeout(() => {
      caller.close();
      reject(new Error("Çevrimdışı bekleyen arama zaman aşımı"));
    }, 12000);
    const fail = (err) => {
      clearTimeout(timer);
      caller.close();
      reject(err);
    };
    caller.on("connect_error", fail);
    caller.on("connect", async () => {
      try {
        const callId = `offline-${Date.now()}`;
        const ringingWait = waitFor(caller, "call:ringing");
        caller.emit("call:invite", { chatId: direct.data.chat.id, kind: "audio", callId });
        const ringing = await ringingWait;
        assert(ringing.callId === callId, "Çevrimdışı arama ringing sinyali yok");
        assert(ringing.offline === true, "Çevrimdışı arama offline bayrağı yok");

        const callee = io(BASE, { auth: { token: registered.data.token } });
        callee.on("connect_error", fail);
        const incoming = await waitFor(callee, "call:incoming");
        assert(incoming.callId === callId && incoming.kind === "audio", "Geç bağlanan alıcı bekleyen aramayı almadı");
        const acceptedWait = waitFor(caller, "call:accepted");
        callee.emit("call:accept", { callId });
        const accepted = await acceptedWait;
        caller.emit("call:offer", { callId: accepted.callId, sdp: { type: "offer", sdp: "v=0" } });
        const offer = await waitFor(callee, "call:offer");
        assert(offer.sdp?.type === "offer", "Geç bağlanan aramada offer iletilmedi");
        callee.emit("call:answer", { callId, sdp: { type: "answer", sdp: "v=0" } });
        const answer = await waitFor(caller, "call:answer");
        assert(answer.sdp?.type === "answer", "Geç bağlanan aramada answer iletilmedi");
        callee.emit("call:hangup", { callId });
        await waitFor(caller, "call:ended");
        callee.close();
        caller.close();
        clearTimeout(timer);
        resolve();
      } catch (err) {
        fail(err);
      }
    });
  });

  await new Promise((resolve, reject) => {
    const caller = io(BASE, { auth: { token: admin.token } });
    const timer = setTimeout(() => {
      caller.close();
      reject(new Error("Çevrimdışı arama iptali zaman aşımı"));
    }, 8000);
    const fail = (err) => {
      clearTimeout(timer);
      caller.close();
      reject(err);
    };
    caller.on("connect_error", fail);
    caller.on("connect", async () => {
      try {
        const callId = `cancel-${Date.now()}`;
        const ringingWait = waitFor(caller, "call:ringing");
        caller.emit("call:invite", { chatId: direct.data.chat.id, kind: "video", callId });
        const ringing = await ringingWait;
        assert(ringing.offline === true, "İptal öncesi çevrimdışı ringing yok");
        const endedWait = waitFor(caller, "call:ended");
        caller.emit("call:hangup", { callId });
        const ended = await endedWait;
        assert(ended.status === "missed", "İptal edilen çevrimdışı arama missed olmalı");
        caller.close();
        clearTimeout(timer);
        resolve();
      } catch (err) {
        fail(err);
      }
    });
  });

  const afterCancel = await req(`/api/chats/${direct.data.chat.id}/messages`, { token: admin.token });
  assert(afterCancel.data.messages.some((msg) => msg.type === "call" && msg.body === "Cevapsız görüntülü arama"), "İptal sonrası cevapsız görüntülü arama kaydı yok");

  await new Promise((resolve, reject) => {
    const caller = io(BASE, { auth: { token: admin.token } });
    const timer = setTimeout(() => {
      caller.close();
      reject(new Error("Cevapsız arama zaman aşımı testi uzun sürdü"));
    }, ringMs + 8000);
    const fail = (err) => {
      clearTimeout(timer);
      caller.close();
      reject(err);
    };
    caller.on("connect_error", fail);
    caller.on("connect", async () => {
      try {
        const callId = `timeout-${Date.now()}`;
        const ringingWait = waitFor(caller, "call:ringing");
        caller.emit("call:invite", { chatId: direct.data.chat.id, kind: "audio", callId });
        await ringingWait;
        const ended = await waitFor(caller, "call:ended", ringMs + 4000);
        assert(ended.status === "missed", "Zaman aşımı missed olmalı");
        assert(ended.reason === "Yanıt verilmedi", "Zaman aşımında Yanıt verilmedi yok");
        caller.close();
        clearTimeout(timer);
        resolve();
      } catch (err) {
        fail(err);
      }
    });
  });

  const afterTimeout = await req(`/api/chats/${direct.data.chat.id}/messages`, { token: registered.data.token });
  assert(afterTimeout.data.messages.some((msg) => msg.type === "call" && msg.body === "Cevapsız sesli arama"), "Zaman aşımı sonrası cevapsız sesli arama kaydı yok");

  if (mehmetChat?.id) {
    await new Promise((resolve, reject) => {
      const caller = io(BASE, { auth: { token: admin.token } });
      const timer = setTimeout(() => {
        caller.close();
        reject(new Error("Mehmet cevapsız arama kaydı zaman aşımı"));
      }, 8000);
      caller.on("connect_error", (err) => {
        clearTimeout(timer);
        caller.close();
        reject(err);
      });
      caller.on("connect", async () => {
        try {
          const callId = `ui-miss-${Date.now()}`;
          const ringingWait = waitFor(caller, "call:ringing");
          caller.emit("call:invite", { chatId: mehmetChat.id, kind: "video", callId });
          await ringingWait;
          const endedWait = waitFor(caller, "call:ended");
          caller.emit("call:hangup", { callId });
          await endedWait;
          caller.close();
          clearTimeout(timer);
          resolve();
        } catch (err) {
          clearTimeout(timer);
          caller.close();
          reject(err);
        }
      });
    });
  }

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

  const groupCustomForm = new FormData();
  groupCustomForm.append("stickerId", `custom:${photoSticker.data.sticker.id}`);
  const groupCustomSent = await req(`/api/chats/${group.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    form: groupCustomForm,
  });
  assert(groupCustomSent.res.status === 201, `Grupta özel çıkartma gönderilemedi: ${groupCustomSent.data.error}`);
  assert(groupCustomSent.data.message.customSticker?.id === photoSticker.data.sticker.id, "Grup mesajında özel çıkartma yok");
  const groupInbox = await req(`/api/chats/${group.data.chat.id}/messages`, { token: registered.data.token });
  assert(groupInbox.data.messages.some((msg) => msg.customSticker?.id === photoSticker.data.sticker.id), "Grup üyesi özel çıkartmayı göremedi");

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

  const secretBody = `gizli-metin-${Date.now()}-şifre`;
  const secretSent = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    body: { body: secretBody },
  });
  assert(secretSent.res.status === 201, `Şifreleme testi mesajı gönderilemedi: ${secretSent.data.error}`);
  assert(secretSent.data.message.body === secretBody, "API düz metin mesajı döndürmedi");
  const inboxSecret = await req(`/api/chats/${direct.data.chat.id}/messages`, { token: registered.data.token });
  assert(inboxSecret.data.messages.some((msg) => msg.body === secretBody), "Alıcı çözülmüş mesajı göremedi");
  const sqlite = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  const rawSecret = sqlite.prepare("SELECT body FROM messages WHERE id = ?").get(secretSent.data.message.id);
  sqlite.close();
  assert(rawSecret?.body, "SQLite mesaj satırı yok");
  assert(!String(rawSecret.body).includes(secretBody), "SQLite satırında düz metin duruyor");
  assert(String(rawSecret.body).startsWith("enc:v1:"), "SQLite satırı AES-GCM zarfı değil");

  const searchSecret = await req(`/api/chats/${direct.data.chat.id}/messages?q=${encodeURIComponent("gizli-metin")}`, {
    token: admin.token,
  });
  assert(searchSecret.data.messages.some((msg) => msg.body === secretBody), "Şifreli mesaj aramada bulunamadı");

  const disappearOn = await req(`/api/chats/${direct.data.chat.id}/disappearing`, {
    method: "PATCH",
    token: admin.token,
    body: { seconds: 86400 },
  });
  assert(disappearOn.res.ok, `Kaybolan mesajlar açılamadı: ${disappearOn.data.error}`);
  assert(disappearOn.data.chat.disappearingSeconds === 86400, "Kaybolan mesaj süresi kaydedilmedi");
  const timedBody = `kaybolan-${Date.now()}`;
  const timed = await req(`/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: admin.token,
    body: { body: timedBody },
  });
  assert(timed.res.status === 201, `Kaybolan mesaj gönderilemedi: ${timed.data.error}`);
  assert(timed.data.message.expiresAt > Date.now(), "expires_at yazılmadı");
  const sqliteWrite = new Database(DB_PATH);
  sqliteWrite.prepare("UPDATE messages SET expires_at = ? WHERE id = ?").run(Date.now() - 1500, timed.data.message.id);
  sqliteWrite.close();
  const afterExpire = await req(`/api/chats/${direct.data.chat.id}/messages`, { token: registered.data.token });
  assert(!afterExpire.data.messages.some((msg) => msg.id === timed.data.message.id), "Süresi dolan mesaj sorguda duruyor");
  const cleanupDeadline = Date.now() + 8000;
  let cleaned = false;
  while (Date.now() < cleanupDeadline) {
    const checker = new Database(DB_PATH, { readonly: true, fileMustExist: true });
    const leftover = checker.prepare("SELECT id FROM messages WHERE id = ?").get(timed.data.message.id);
    checker.close();
    if (!leftover) {
      cleaned = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  assert(cleaned, "Süresi dolan mesaj temizlenmedi");
  const disappearOff = await req(`/api/chats/${direct.data.chat.id}/disappearing`, {
    method: "PATCH",
    token: admin.token,
    body: { seconds: 0 },
  });
  assert(disappearOff.res.ok && disappearOff.data.chat.disappearingSeconds === 0, "Kaybolan mesajlar kapatılamadı");
  const badDisappear = await req(`/api/chats/${direct.data.chat.id}/disappearing`, {
    method: "PATCH",
    token: admin.token,
    body: { seconds: 123 },
  });
  assert(badDisappear.res.status === 400, "Geçersiz kaybolan mesaj süresi reddedilmeli");

  const userBackup = await req("/api/backup/export", { token: registered.data.token });
  assert(userBackup.res.ok, `Kullanıcı yedeği alınamadı: ${userBackup.data.error}`);
  assert(userBackup.data.scope === "user", "Kullanıcı yedeği kapsamı hatalı");
  assert(Array.isArray(userBackup.data.messages) && userBackup.data.messages.some((msg) => msg.body === secretBody), "Kullanıcı yedeğinde çözülmüş mesaj yok");
  assert(!JSON.stringify(userBackup.data).includes("password_hash"), "Kullanıcı yedeğinde şifre özeti olmamalı");

  const memberFamily = await req("/api/backup/export?scope=family", { token: member.token });
  assert(memberFamily.res.status === 403, "Üye aile yedeği indirememeli");
  const familyBackup = await req("/api/backup/export?scope=family", { token: admin.token });
  assert(familyBackup.res.ok, `Aile yedeği alınamadı: ${familyBackup.data.error}`);
  assert(familyBackup.data.scope === "family", "Aile yedeği kapsamı hatalı");
  assert(Array.isArray(familyBackup.data.users) && familyBackup.data.users.some((user) => user.handle === "ayse" && user.password_hash), "Aile yedeğinde hesaplar yok");
  assert(Array.isArray(familyBackup.data.inviteCodes) && familyBackup.data.inviteCodes.length > 0, "Aile yedeğinde davet kodları yok");
  assert(Array.isArray(familyBackup.data.customStickers), "Aile yedeğinde çıkartmalar yok");
  assert(familyBackup.data.messages.some((msg) => msg.body === secretBody), "Aile yedeğinde çözülmüş mesaj yok");

  const memberImport = await req("/api/backup/import", {
    method: "POST",
    token: member.token,
    body: familyBackup.data,
  });
  assert(memberImport.res.status === 403, "Üye yedek geri yükleyememeli");
  const restored = await req("/api/backup/import", {
    method: "POST",
    token: admin.token,
    body: familyBackup.data,
  });
  assert(restored.res.ok && restored.data.ok, `Yedek geri yüklenemedi: ${restored.data.error}`);
  const afterRestore = await req(`/api/chats/${direct.data.chat.id}/messages`, { token: admin.token });
  assert(afterRestore.data.messages.some((msg) => msg.body === secretBody), "Geri yükleme sonrası mesaj okunamadı");
  const relogin = await login("ayse");
  assert(relogin.user.isAdmin, "Geri yükleme sonrası yönetici girişi bozuldu");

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
      const profilePhone = await page.$("#profile-form input[name=phone]");
      assert(profilePhone, `${viewport.name} profilinde Telefon Numarası alanı yok`);
      const profileText = await page.$eval("#profile-form", (el) => el.textContent);
      assert(profileText.includes("Telefon Numarası"), `${viewport.name} profilinde Telefon Numarası etiketi yok`);
      await page.click("#modal-close");
      await page.waitForSelector("#modal-root:empty, #modal-backdrop", { timeout: 3000 }).catch(() => {});

      const settingsSel = viewport.width < 500 ? "#sidebar-settings" : "#rail-settings";
      await page.waitForSelector(settingsSel, { visible: true, timeout: 5000 });
      const settingsLabel = await page.$eval(settingsSel, (el) => `${el.textContent} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`);
      assert(settingsLabel.includes("Ayarlar"), `${viewport.name} Ayarlar düğmesi yok`);
      await page.click(settingsSel);
      await page.waitForSelector(".settings-modal", { timeout: 5000 });
      const settingsText = await page.$eval(".settings-modal", (el) => el.textContent);
      for (const needle of ["Görünüm ve Temalar", "Bildirimler ve Titreşim", "Sesli Okuma ve Çeviri", "Güvenlik ve Yedekleme", "Hesap ve Uygulama", "Telefon Numarası", "Klasik Yeşil", "Okyanus Mavisi", "Koyu Gece (AMOLED)", "Sohbet Arka Planı", "Sohbet Yedeği İndir", "Mesajlar sunucuda AES-256 ile şifreli saklanır"]) {
        assert(settingsText.includes(needle), `${viewport.name} ayarlarda eksik: ${needle}`);
      }
      await page.$eval("#pin-new", (el) => { el.value = "2468"; });
      await page.$eval("#pin-confirm", (el) => { el.value = "2468"; });
      await page.click("#pin-save");
      await page.waitForFunction(() => Boolean(localStorage.getItem("sohbet_pin_hash")), { timeout: 5000 });
      const pinHash = await page.evaluate(() => localStorage.getItem("sohbet_pin_hash"));
      const pinSalt = await page.evaluate(() => localStorage.getItem("sohbet_pin_salt"));
      assert(pinHash && pinSalt && pinHash !== "2468" && !pinHash.includes("2468"), `${viewport.name} PIN düz metin saklandı`);
      await page.waitForSelector("#settings-security", { timeout: 5000 });
      const settingsPhone = await page.$("#settings-phone");
      assert(settingsPhone, `${viewport.name} ayarlarda telefon alanı yok`);
      await page.click('[data-theme-id="okyanus"]');
      await page.waitForFunction(() => document.documentElement.dataset.color === "okyanus", { timeout: 4000 });
      const storedColor = await page.evaluate(() => localStorage.getItem("sohbet_color"));
      assert(storedColor === "okyanus", `${viewport.name} tema localStorage'a yazılmadı`);
      await page.click('[data-wallpaper-id="desen"]');
      await page.waitForFunction(() => document.documentElement.dataset.wallpaper === "desen", { timeout: 4000 });
      await page.click("#modal-close");

      const lockSel = viewport.width < 500 ? "#sidebar-lock" : "#rail-lock";
      await page.waitForSelector(lockSel, { visible: true, timeout: 5000 });
      await page.click(lockSel);
      await page.waitForSelector("#lock-overlay:not([hidden])", { timeout: 5000 });
      const lockTitle = await page.$eval("#lock-title", (el) => el.textContent);
      assert(lockTitle.includes("Sohbet Kilitli"), `${viewport.name} kilit ekranı başlığı yok`);
      for (const digit of ["2", "4", "6", "8"]) {
        await page.click(`#lock-keypad [data-pin="${digit}"]`);
      }
      await page.waitForSelector("#lock-overlay[hidden]", { timeout: 5000 });

      const bannerText = await page.$eval("#offline-banner", (el) => el.textContent);
      assert(bannerText.includes("İnternet bağlantısı yok"), `${viewport.name} çevrimdışı bandı metni yok`);
      const outboxReady = await page.evaluate(() => typeof window.SohbetApp?.state === "object");
      assert(outboxReady, `${viewport.name} uygulama durumu yok`);
      const sourceHasOutbox = await page.evaluate(async () => {
        const text = await fetch("/app.js").then((res) => res.text());
        return text.includes("flushOutbox") && text.includes("Bekliyor") && text.includes("sohbet-offline");
      });
      assert(sourceHasOutbox, `${viewport.name} çevrimdışı giden kutusu kodu yok`);

      await page.waitForSelector("#chat-list .chat-item", { timeout: 8000 });
      const openedMehmet = await page.evaluate(() => {
        const btn = [...document.querySelectorAll("#chat-list .chat-item")].find((el) => el.textContent.includes("Mehmet"));
        if (!btn) return false;
        btn.click();
        return true;
      });
      assert(openedMehmet, `${viewport.name} Mehmet sohbeti yok`);
      await page.waitForSelector("#voice-call-btn", { visible: true, timeout: 5000 });
      const trustText = await page.$eval("#chat-trust-bar", (el) => el.textContent);
      assert(trustText.includes("Mesajlar sunucuda AES-256 ile şifreli saklanır"), `${viewport.name} sohbet güven rozeti yok`);
      await page.click("#chat-lock-btn");
      await page.waitForSelector("#lock-overlay:not([hidden])", { timeout: 5000 });
      for (const digit of ["2", "4", "6", "8"]) {
        await page.click(`#lock-keypad [data-pin="${digit}"]`);
      }
      await page.waitForSelector("#lock-overlay[hidden]", { timeout: 5000 });
      if (viewport.width < 500) {
        await page.waitForSelector("#sidebar:not([hidden]), .sidebar", { timeout: 5000 }).catch(() => {});
      }
      await page.waitForSelector("#chat-list .chat-item", { timeout: 8000 });
      const lockedPreview = await page.evaluate(() => {
        const btn = [...document.querySelectorAll("#chat-list .chat-item")].find((el) => el.textContent.includes("Mehmet"));
        return btn ? btn.textContent : "";
      });
      assert(lockedPreview.includes("Kilitli sohbet"), `${viewport.name} kilitli sohbet önizlemesi gizlenmedi`);
      const openedLocked = await page.evaluate(() => {
        const btn = [...document.querySelectorAll("#chat-list .chat-item")].find((el) => el.textContent.includes("Mehmet"));
        if (!btn) return false;
        btn.click();
        return true;
      });
      assert(openedLocked, `${viewport.name} kilitli Mehmet sohbeti yok`);
      await page.waitForSelector("#lock-overlay:not([hidden])", { timeout: 5000 });
      for (const digit of ["2", "4", "6", "8"]) {
        await page.click(`#lock-keypad [data-pin="${digit}"]`);
      }
      await page.waitForSelector("#lock-overlay[hidden]", { timeout: 5000 });
      await page.waitForSelector("#voice-call-btn", { visible: true, timeout: 5000 });
      await page.waitForSelector("#pstn-call-btn:not([hidden])", { timeout: 5000 });
      const pstnTitle = await page.$eval("#pstn-call-btn", (el) => `${el.title} ${el.getAttribute("aria-label") || ""}`);
      assert(pstnTitle.includes("Normal Hattan Ara"), `${viewport.name} Normal Hattan Ara düğmesi yok`);
      const cachedPeerPhone = await page.evaluate(() => {
        const chats = JSON.parse(localStorage.getItem("sohbet_cache_chats") || "[]");
        return chats.some((chat) => chat.peer?.handle === "mehmet" && chat.peer?.phone === "05552223344");
      });
      assert(cachedPeerPhone, `${viewport.name} telefon localStorage sohbet önbelleğinde yok`);
      await page.waitForSelector(".missed-call-card .missed-callback", { timeout: 5000 });
      const missedText = await page.$eval(".missed-call-card", (el) => el.textContent);
      assert(missedText.includes("Cevapsız") && missedText.includes("Geri Ara"), `${viewport.name} cevapsız arama kartı yok`);
      const onlineErrors = errors.length;
      await page.setOfflineMode(true);
      await page.waitForSelector("#offline-banner:not([hidden])", { timeout: 5000 });
      await page.waitForSelector("#call-fallback-bar:not([hidden]) #fallback-tel-btn", { timeout: 5000 });
      const fallbackHref = await page.$eval("#fallback-tel-btn", (el) => el.getAttribute("href"));
      assert(fallbackHref === "tel:05552223344", `${viewport.name} çevrimdışı tel: bağlantısı hatalı`);
      await page.click("#voice-call-btn");
      await page.waitForSelector("#offline-tel-btn", { timeout: 5000 });
      const promptText = await page.$eval(".offline-call-prompt", (el) => el.textContent);
      assert(promptText.includes("internet bağlantısı gerekli"), `${viewport.name} çevrimdışı arama uyarısı yok`);
      const promptHref = await page.$eval("#offline-tel-btn", (el) => el.getAttribute("href"));
      assert(promptHref === "tel:05552223344", `${viewport.name} çevrimdışı arama tel: düğmesi yok`);
      await page.click("#modal-close");
      await page.setOfflineMode(false);
      await page.waitForSelector("#offline-banner[hidden]", { timeout: 8000 }).catch(() => {});
      await page.waitForSelector("#sticker-btn", { visible: true, timeout: 5000 });
      await page.click("#sticker-btn");
      await page.waitForSelector("#sticker-picker:not([hidden]) #sticker-make-btn", { visible: true, timeout: 5000 });
      const pickerText = await page.$eval("#sticker-picker", (el) => el.textContent);
      assert(pickerText.includes("Çıkartma Yap"), `${viewport.name} Çıkartma Yap düğmesi yok`);
      assert(pickerText.includes("Benim Çıkartmalarım"), `${viewport.name} Benim Çıkartmalarım sekmesi yok`);
      await page.$eval("#sticker-make-btn", (el) => el.click());
      await page.waitForSelector("#sticker-maker-form", { timeout: 5000 });
      const makerText = await page.$eval("#sticker-maker-form", (el) => el.textContent);
      assert(makerText.includes("Çıkartmayı Kaydet"), `${viewport.name} çıkartma kaydet düğmesi yok`);
      assert(makerText.includes("Yuvarlak") && makerText.includes("Zıpla"), `${viewport.name} çıkartma şekil/animasyon seçenekleri yok`);
      await page.click("#modal-close");

      const swReady = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return false;
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg?.active || reg?.waiting || reg?.installing);
      });
      assert(swReady, `${viewport.name} service worker hazır değil`);
      assert(onlineErrors === 0, `${viewport.name} konsol hataları: ${errors.slice(0, onlineErrors).join(" | ")}`);
      const lateErrors = errors.slice(onlineErrors).filter((text) => !/failed to fetch|networkerror|net::err_|offline|internet/i.test(text));
      assert(lateErrors.length === 0, `${viewport.name} konsol hataları: ${lateErrors.join(" | ")}`);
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
