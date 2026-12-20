import { spawn } from "child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import pg from "pg";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { translateSql, sslConfig } = require("../server/pg-db.js");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function pngBytes() {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
}

async function waitForHealth(base, timeoutMs = 20000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return await res.json();
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Sunucu ayağa kalkmadı: ${lastError?.message || "timeout"}`);
}

function startServer({ port, env }) {
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.getOutput = () => output;
  return child;
}

async function stopServer(child) {
  if (!child || child.exitCode != null) return;
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 4000);
    child.on("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function req(base, path, { method = "GET", token, body, form, cookie } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  let payload = body;
  if (form) payload = form;
  else if (body) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: payload });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function cookieFrom(res) {
  const raw = res.headers.getSetCookie?.() || [];
  const header = raw.find((item) => item.startsWith("sohbet_token=")) || res.headers.get("set-cookie") || "";
  return header.split(";")[0];
}

async function resetPostgres(databaseUrl) {
  const client = new pg.Client({
    connectionString: databaseUrl,
    ssl: sslConfig(databaseUrl),
  });
  await client.connect();
  await client.query(`
    DROP TABLE IF EXISTS stored_files CASCADE;
    DROP TABLE IF EXISTS custom_stickers CASCADE;
    DROP TABLE IF EXISTS push_subscriptions CASCADE;
    DROP TABLE IF EXISTS message_receipts CASCADE;
    DROP TABLE IF EXISTS messages CASCADE;
    DROP TABLE IF EXISTS chat_members CASCADE;
    DROP TABLE IF EXISTS chats CASCADE;
    DROP TABLE IF EXISTS invite_redemptions CASCADE;
    DROP TABLE IF EXISTS invite_codes CASCADE;
    DROP TABLE IF EXISTS users CASCADE;
    DROP TABLE IF EXISTS app_settings CASCADE;
    DROP TABLE IF EXISTS app_meta CASCADE;
  `);
  await client.end();
}

function wipeLocalDisk() {
  rmSync(join(ROOT, "data"), { recursive: true, force: true });
  rmSync(join(ROOT, "uploads"), { recursive: true, force: true });
  mkdirSync(join(ROOT, "data"), { recursive: true });
  mkdirSync(join(ROOT, "uploads"), { recursive: true });
  writeFileSync(join(ROOT, "uploads", ".gitkeep"), "");
}

async function exerciseApp(base, label) {
  const health = await waitForHealth(base);
  assert(health.ok, `${label}: sağlık kontrolü başarısız`);
  const healthAlias = await fetch(`${base}/health`);
  assert(healthAlias.ok, `${label}: /health yanıt vermedi`);

  const status = await req(base, "/api/auth/status");
  assert(status.data.demoEnabled === false, `${label}: SEED_DEMO=0 iken demo açık görünüyor`);
  assert(status.data.needsSetup === true, `${label}: boş kurulum needsSetup bekleniyordu`);

  const register = await req(base, "/api/auth/register", {
    method: "POST",
    body: { handle: "ayse", displayName: "Ayşe Yılmaz", password: "demo123" },
  });
  assert(register.res.status === 201, `${label}: yönetici kaydı başarısız: ${register.data.error}`);
  const cookie = cookieFrom(register.res);
  assert(cookie.startsWith("sohbet_token="), `${label}: oturum çerezi yok`);
  const adminToken = register.data.token;

  const overview = await req(base, "/api/admin/overview", { token: adminToken });
  assert(overview.res.ok, `${label}: yönetici paneli açılamadı`);
  const invite = overview.data.activeInvites?.[0]?.code;
  assert(invite, `${label}: ilk kayıt davet kodu üretmedi`);

  const memberReg = await req(base, "/api/auth/register", {
    method: "POST",
    body: {
      handle: "mehmet",
      displayName: "Mehmet Kaya",
      password: "demo123",
      inviteCode: invite,
    },
  });
  assert(memberReg.res.status === 201, `${label}: üye kaydı başarısız: ${memberReg.data.error}`);

  const login = await req(base, "/api/auth/login", {
    method: "POST",
    body: { handle: "ayse", password: "demo123" },
  });
  assert(login.res.ok && login.data.token, `${label}: giriş başarısız`);

  const direct = await req(base, "/api/chats/direct", {
    method: "POST",
    token: adminToken,
    body: { userId: memberReg.data.user.id },
  });
  assert(direct.res.ok, `${label}: sohbet açılamadı: ${direct.data.error}`);

  const secretBody = `kalici-sifreli-${Date.now()}`;
  const sent = await req(base, `/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: adminToken,
    body: { body: secretBody },
  });
  assert(sent.res.status === 201, `${label}: mesaj gönderilemedi: ${sent.data.error}`);
  assert(sent.data.message.body === secretBody, `${label}: API düz metin döndürmedi`);

  const form = new FormData();
  form.append("body", "Fotoğraf ektedir");
  form.append("file", new Blob([pngBytes()], { type: "image/png" }), "aile.png");
  const uploaded = await req(base, `/api/chats/${direct.data.chat.id}/messages`, {
    method: "POST",
    token: adminToken,
    form,
  });
  assert(uploaded.res.status === 201, `${label}: dosya yüklenemedi: ${uploaded.data.error}`);
  const fileUrl = uploaded.data.message.attachment?.url;
  assert(fileUrl, `${label}: yüklenen dosya adresi yok`);

  const fileRes = await fetch(`${base}${fileUrl}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert(fileRes.status === 200, `${label}: yüklenen dosya 200 dönmedi`);
  const rangeRes = await fetch(`${base}${fileUrl}`, {
    headers: { Authorization: `Bearer ${adminToken}`, Range: "bytes=0-7" },
  });
  assert(rangeRes.status === 206, `${label}: Range yanıtı 206 olmalı, gelen ${rangeRes.status}`);

  const pushKey = await req(base, "/api/push/public-key", { token: adminToken });
  assert(pushKey.res.ok && pushKey.data.publicKey, `${label}: VAPID anahtarı yok`);

  const familyBackup = await req(base, "/api/backup/export?scope=family", { token: adminToken });
  assert(familyBackup.res.ok, `${label}: aile yedeği alınamadı: ${familyBackup.data.error}`);
  assert(familyBackup.data.messages.some((msg) => msg.body === secretBody), `${label}: yedekte çözülmüş mesaj yok`);
  const restored = await req(base, "/api/backup/import", {
    method: "POST",
    token: adminToken,
    body: familyBackup.data,
  });
  assert(restored.res.ok && restored.data.ok, `${label}: yedek geri yüklenemedi: ${restored.data.error}`);

  return {
    adminToken,
    cookie,
    chatId: direct.data.chat.id,
    secretBody,
    fileUrl,
    vapidPublicKey: pushKey.data.publicKey,
    memberId: memberReg.data.user.id,
  };
}

async function verifyAfterRestart(base, snapshot, label) {
  const health = await waitForHealth(base);
  assert(health.ok, `${label}: yeniden başlatma sonrası sağlık kontrolü başarısız`);

  const status = await req(base, "/api/auth/status");
  assert(status.data.demoEnabled === false, `${label}: yeniden başlatınca demo hesaplar açıldı`);
  assert(status.data.needsSetup === false, `${label}: yeniden başlatınca hesaplar kayboldu`);

  const me = await req(base, "/api/me", { token: snapshot.adminToken });
  assert(me.res.ok && me.data.user?.handle === "ayse", `${label}: eski token ile oturum geçersiz`);

  const meCookie = await req(base, "/api/me", { cookie: snapshot.cookie });
  assert(meCookie.res.ok && meCookie.data.user?.handle === "ayse", `${label}: eski çerez ile oturum geçersiz`);

  const login = await req(base, "/api/auth/login", {
    method: "POST",
    body: { handle: "ayse", password: "demo123" },
  });
  assert(login.res.ok, `${label}: yeniden başlatma sonrası giriş başarısız`);

  const messages = await req(base, `/api/chats/${snapshot.chatId}/messages`, { token: snapshot.adminToken });
  assert(messages.res.ok, `${label}: mesajlar okunamadı`);
  assert(
    messages.data.messages.some((msg) => msg.body === snapshot.secretBody),
    `${label}: şifreli mesaj yeniden başlatınca çözülemedi`
  );

  const fileRes = await fetch(`${base}${snapshot.fileUrl}`, {
    headers: { Authorization: `Bearer ${snapshot.adminToken}` },
  });
  assert(fileRes.status === 200, `${label}: yüklenen dosya yeniden başlatınca 200 dönmedi`);
  const rangeRes = await fetch(`${base}${snapshot.fileUrl}`, {
    headers: { Authorization: `Bearer ${snapshot.adminToken}`, Range: "bytes=0-7" },
  });
  assert(rangeRes.status === 206, `${label}: yeniden başlatınca Range 206 değil`);

  const pushKey = await req(base, "/api/push/public-key", { token: snapshot.adminToken });
  assert(pushKey.data.publicKey === snapshot.vapidPublicKey, `${label}: VAPID anahtarı yeniden başlatınca değişti`);
}

async function inspectPostgres(databaseUrl, secretBody) {
  const client = new pg.Client({
    connectionString: databaseUrl,
    ssl: sslConfig(databaseUrl),
  });
  await client.connect();
  const tables = await client.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
  `);
  const names = new Set(tables.rows.map((row) => row.table_name));
  for (const table of [
    "users",
    "chats",
    "chat_members",
    "messages",
    "message_receipts",
    "push_subscriptions",
    "custom_stickers",
    "app_settings",
    "app_meta",
    "stored_files",
    "invite_codes",
  ]) {
    assert(names.has(table), `PostgreSQL şemasında ${table} yok`);
  }
  const raw = await client.query("SELECT body FROM messages WHERE body LIKE 'enc:v1:%' LIMIT 1");
  assert(raw.rows[0]?.body?.startsWith("enc:v1:"), "PostgreSQL satırı AES-GCM zarfı değil");
  assert(!String(raw.rows[0].body).includes(secretBody), "PostgreSQL satırında düz metin duruyor");
  const files = await client.query("SELECT path, size, mime_type FROM stored_files");
  assert(files.rows.length > 0, "Yüklenen dosya stored_files tablosuna yazılmadı");
  const meta = await client.query("SELECT key FROM app_meta");
  const keys = new Set(meta.rows.map((row) => row.key));
  assert(keys.has("jwt_secret"), "JWT sırrı app_meta içinde yok");
  assert(keys.has("message_encryption_key") || keys.has("chat_encryption_key"), "Şifreleme anahtarı app_meta içinde yok");
  assert(keys.has("vapid_public_key") && keys.has("vapid_private_key"), "VAPID anahtarları app_meta içinde yok");
  await client.end();
}

async function runPostgresSuite(databaseUrl) {
  console.log("PostgreSQL kalıcılık testi başlıyor...");
  await resetPostgres(databaseUrl);
  wipeLocalDisk();
  const port = 3461;
  const base = `http://127.0.0.1:${port}`;
  let child = startServer({
    port,
    env: {
      DATABASE_URL: databaseUrl,
      SEED_DEMO: "0",
      JWT_SECRET: "",
      CHAT_ENCRYPTION_KEY: "",
      MESSAGE_ENCRYPTION_KEY: "",
      VAPID_PUBLIC_KEY: "",
      VAPID_PRIVATE_KEY: "",
    },
  });
  try {
    const health = await waitForHealth(base);
    assert(health.storage === "PostgreSQL (persistent)", `Sağlık deposu hatalı: ${health.storage}`);
    assert(child.getOutput().includes("PostgreSQL (persistent)"), "Açılış günlüğünde PostgreSQL (persistent) yok");
    const snapshot = await exerciseApp(base, "postgres");
    await inspectPostgres(databaseUrl, snapshot.secretBody);
    await stopServer(child);
    wipeLocalDisk();
    child = startServer({
      port,
      env: {
        DATABASE_URL: databaseUrl,
        SEED_DEMO: "0",
        JWT_SECRET: "",
        CHAT_ENCRYPTION_KEY: "",
        MESSAGE_ENCRYPTION_KEY: "",
        VAPID_PUBLIC_KEY: "",
        VAPID_PRIVATE_KEY: "",
      },
    });
    const health2 = await waitForHealth(base);
    assert(health2.storage === "PostgreSQL (persistent)", "Yeniden başlatınca PostgreSQL kullanılmadı");
    await verifyAfterRestart(base, snapshot, "postgres");
    console.log("PostgreSQL kalıcılık testi geçti.");
  } catch (err) {
    console.error(child.getOutput());
    throw err;
  } finally {
    await stopServer(child);
  }
}

async function runSqliteSuite() {
  console.log("SQLite gerileme testi başlıyor...");
  wipeLocalDisk();
  const port = 3462;
  const base = `http://127.0.0.1:${port}`;
  const child = startServer({
    port,
    env: {
      DATABASE_URL: "",
      SEED_DEMO: "0",
    },
  });
  try {
    const health = await waitForHealth(base);
    assert(health.storage === "SQLite (local)", `SQLite sağlık deposu hatalı: ${health.storage}`);
    assert(child.getOutput().includes("SQLite (local)"), "Açılış günlüğünde SQLite (local) yok");
    const snapshot = await exerciseApp(base, "sqlite");
    await stopServer(child);
    const restarted = startServer({
      port,
      env: {
        DATABASE_URL: "",
        SEED_DEMO: "0",
      },
    });
    try {
      await verifyAfterRestart(base, snapshot, "sqlite");
    } finally {
      await stopServer(restarted);
    }
    console.log("SQLite gerileme testi geçti.");
  } catch (err) {
    console.error(child.getOutput());
    throw err;
  } finally {
    await stopServer(child);
  }
}

async function main() {
  assert(translateSql("SELECT * FROM users WHERE id = ?").includes("$1"), "SQL yer tutucu çevirisi bozuk");
  assert(
    translateSql("INSERT OR IGNORE INTO chat_members (chat_id, user_id) VALUES (?, ?)").includes("ON CONFLICT DO NOTHING"),
    "INSERT OR IGNORE çevirisi bozuk"
  );
  assert(sslConfig("postgres://sohbet@localhost:5432/sohbet") === false, "Yerel Postgres SSL istememeli");
  assert(
    sslConfig("postgres://user:pass@dpg-example.render.com/sohbet")?.rejectUnauthorized === false,
    "Uzak Postgres SSL açılmalı"
  );

  const databaseUrl = process.env.TEST_DATABASE_URL
    || process.env.DATABASE_URL
    || "postgresql://sohbet:sohbet@127.0.0.1:5432/sohbet_test";

  await runPostgresSuite(databaseUrl);
  await runSqliteSuite();
  console.log("Tüm kalıcılık testleri geçti.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
