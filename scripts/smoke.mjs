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

  console.log("Duman testi başarılı");
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
