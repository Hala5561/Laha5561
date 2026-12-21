import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(base, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return response.json();
    } catch {
      // retry
    }
    await wait(120);
  }
  throw new Error("server did not become healthy");
}

function cookieFrom(response) {
  const raw = response.headers.getSetCookie?.() || [];
  const header = raw[0] || response.headers.get("set-cookie") || "";
  return header.split(";")[0];
}

async function json(base, pathname, { method = "GET", body, cookie } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { response, data, cookie: cookieFrom(response) };
}

function startServer(port, dataDir) {
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});
  return child;
}

function waitForWs(ws, predicate, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("websocket timeout")), timeoutMs);
    const onMessage = (raw) => {
      const data = JSON.parse(String(raw.data || raw));
      if (predicate(data)) {
        clearTimeout(timer);
        ws.removeEventListener("message", onMessage);
        resolve(data);
      }
    };
    ws.addEventListener("message", onMessage);
  });
}

test("ŞifaDanışman API, payments, translation, and websocket chat", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "sifa-"));
  const port = 3200 + Math.floor(Math.random() * 400);
  const base = `http://127.0.0.1:${port}`;
  const child = startServer(port, dataDir);
  t.after(async () => {
    child.kill("SIGTERM");
    await rm(dataDir, { recursive: true, force: true });
  });

  const health = await waitForHealth(base);
  assert.equal(health.ok, true);
  assert.equal(health.name, "ŞifaDanışman");
  assert.equal(health.storage, "local-json");
  assert.equal(health.persistent, false);

  async function html(pathname, headers = {}) {
    const response = await fetch(`${base}${pathname}`, { headers });
    const body = await response.text();
    return { response, body };
  }

  for (const lang of ["en", "de", "ar", "ru", "fr", "tr"]) {
    const page = await html(`/${lang}`);
    assert.equal(page.response.status, 200);
    assert.match(page.body, new RegExp(`<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">`));
    assert.match(page.body, new RegExp(`window\\.__INITIAL_LANG__ = "${lang}"`));
    assert.match(page.body, /<meta property="og:type" content="website"\s*\/?>/);
    assert.match(page.body, new RegExp(`<meta property="og:url" content="https://sifa-danisman.onrender.com/${lang}"\\s*/?>`));
    assert.match(page.body, /<meta name="twitter:card" content="summary"\s*\/?>/);
    assert.match(page.body, new RegExp(`<link rel="canonical" href="https://sifa-danisman.onrender.com/${lang}"\\s*/?>`));
    assert.match(page.body, /<meta property="og:title" /);
    assert.match(page.body, /<meta property="og:description" /);
    assert.match(page.body, /<meta property="og:locale" /);
    assert.match(page.body, /<meta name="twitter:title" /);
    assert.match(page.body, /<meta name="twitter:description" /);
    assert.match(page.body, /<meta name="description" /);
    assert.match(page.body, /<title>/);
    assert.match(page.body, /hreflang="x-default"/);
    const slash = await html(`/${lang}/`);
    assert.equal(slash.response.status, 200);
    assert.match(slash.body, new RegExp(`window\\.__INITIAL_LANG__ = "${lang}"`));
  }

  const englishRoot = await html("/", { "Accept-Language": "en-US,en;q=0.9" });
  assert.match(englishRoot.body, /<html lang="en" dir="ltr">/);
  assert.match(englishRoot.body, /Cupping Therapy \(Hijama\)/);
  const spanishRoot = await html("/", { "Accept-Language": "es-ES,es;q=0.9" });
  assert.match(spanishRoot.body, /<html lang="en" dir="ltr">/);
  const turkishRoot = await html("/", { "Accept-Language": "tr-TR,tr;q=0.9" });
  assert.match(turkishRoot.body, /<html lang="tr" dir="ltr">/);

  const robots = await fetch(`${base}/robots.txt`);
  const robotsText = await robots.text();
  assert.equal(robots.status, 200);
  assert.match(robotsText, /Allow: \//);
  assert.match(robotsText, /Sitemap: https:\/\/sifa-danisman.onrender.com\/sitemap.xml/);

  const sitemap = await fetch(`${base}/sitemap.xml`);
  const sitemapXml = await sitemap.text();
  assert.equal(sitemap.status, 200);
  for (const pathName of ["/", "/en", "/de", "/ar", "/ru", "/fr", "/tr"]) {
    const loc = pathName === "/" ? "https://sifa-danisman.onrender.com/" : `https://sifa-danisman.onrender.com${pathName}`;
    assert.match(sitemapXml, new RegExp(`<loc>${loc}</loc>`));
  }
  assert.match(sitemapXml, /hreflang="en"/);
  assert.match(sitemapXml, /xhtml:link/);

  const bootstrap = await json(base, "/api/bootstrap");
  assert.equal(bootstrap.response.status, 200);
  assert.equal(typeof bootstrap.data.profile.title, "string");
  assert.ok(Array.isArray(bootstrap.data.services));

  const setup = await json(base, "/api/setup", {
    method: "POST",
    body: { name: "Aylin Şifa", email: "uzman@sifa.test", password: "guvenli1", language: "tr" },
  });
  assert.equal(setup.response.status, 200);
  assert.equal(setup.data.user.role, "consultant");
  const cookie = setup.cookie;
  assert.match(cookie, /sd_session=/);

  const login = await json(base, "/api/login", {
    method: "POST",
    body: { email: "uzman@sifa.test", password: "guvenli1" },
  });
  assert.equal(login.response.status, 200);
  assert.equal(login.data.user.email, "uzman@sifa.test");

  const services = await json(base, "/api/services");
  assert.equal(services.data.services.length >= 4, true);
  const kupa = services.data.services.find((item) => item.slug === "kupa-terapi");
  assert.ok(kupa);

  const created = await json(base, "/api/admin/services", {
    method: "POST",
    cookie,
    body: {
      names: { tr: "Ek Danışmanlık", en: "Extra Consult" },
      descriptions: { tr: "Ek paket", en: "Extra package" },
      priceEur: 20,
      priceUsd: 22,
      priceTry: 800,
    },
  });
  assert.equal(created.response.status, 200);
  const extraId = created.data.service.id;

  const updated = await json(base, `/api/admin/services/${extraId}`, {
    method: "PUT",
    cookie,
    body: { priceEur: 25 },
  });
  assert.equal(updated.data.service.priceEur, 25);

  const payments = await json(base, "/api/admin/payments", {
    method: "PUT",
    cookie,
    body: {
      cardPaymentLink: "",
      cardTestMode: true,
      bankName: "Şifa Bank",
      accountHolder: "Aylin Şifa",
      iban: "TR330006100519786457841326",
      swift: "SFTRTRIS",
      usdtTrc20: "TTestWalletTRC20Example111111111",
      usdtErc20: "0xTestWalletERC20Example1111111111111111",
      btc: "bc1qtestwalletxxxxxxxxxxxxxxxxxxxx",
      eth: "0xTestEthWallet111111111111111111111111",
    },
  });
  assert.equal(payments.response.status, 200);
  assert.equal(payments.data.payments.iban, "TR330006100519786457841326");

  const overview = await json(base, "/api/admin/overview", { cookie });
  assert.equal(overview.data.payments.swift, "SFTRTRIS");
  assert.equal(overview.data.payments.usdtTrc20.includes("TTest"), true);

  async function book(method, extra = {}) {
    const booked = await json(base, "/api/consultations", {
      method: "POST",
      body: {
        clientName: "Leyla",
        clientEmail: "leyla@example.com",
        clientLanguage: "de",
        serviceId: kupa.id,
        consultationType: "video",
        scheduledSlot: "2026-12-22T10:00",
        currency: "EUR",
        paymentMethod: method,
        ...extra,
      },
    });
    assert.equal(booked.response.status, 200);
    assert.equal(booked.data.consultation.paymentMethod, method);
    return booked.data;
  }

  const card = await book("card");
  const cardTest = await json(base, `/api/consultations/${card.consultation.id}/card-test`, {
    method: "POST",
    body: {},
  });
  assert.equal(cardTest.data.consultation.paymentStatus, "submitted");

  const bank = await book("bank");
  assert.match(bank.checkout.paymentReference, /^SD-/);
  const bankNotice = await json(base, `/api/consultations/${bank.consultation.id}/payment-notice`, {
    method: "POST",
    body: { receiptNote: "DEKONT-7788" },
  });
  assert.equal(bankNotice.data.consultation.paymentStatus, "submitted");

  const crypto = await book("crypto", { cryptoNetwork: "USDT-TRC20" });
  assert.equal(crypto.checkout.walletAddress.startsWith("TTest"), true);
  const cryptoNotice = await json(base, `/api/consultations/${crypto.consultation.id}/payment-notice`, {
    method: "POST",
    body: { cryptoTxid: "txid-abc-123" },
  });
  assert.equal(cryptoNotice.data.consultation.cryptoTxid, "txid-abc-123");

  const approved = await json(base, `/api/admin/consultations/${card.consultation.id}/approve`, {
    method: "POST",
    cookie,
    body: {},
  });
  assert.equal(approved.data.consultation.paymentStatus, "paid");
  assert.equal(approved.data.consultation.status, "active");
  assert.ok(approved.data.consultation.roomCode);

  const trDe = await json(base, "/api/translate", {
    method: "POST",
    body: { text: "Merhaba, kupa terapi hakkında bilgi almak istiyorum.", from: "tr", to: "de" },
  });
  assert.equal(trDe.response.status, 200);
  assert.equal(typeof trDe.data.translated, "string");
  assert.notEqual(trDe.data.translated.trim(), "");
  assert.notEqual(trDe.data.provider, "fallback");

  const enTr = await json(base, "/api/translate", {
    method: "POST",
    body: { text: "Hello, I would like information about cupping therapy.", from: "en", to: "tr" },
  });
  assert.equal(enTr.response.status, 200);
  assert.notEqual(enTr.data.translated.trim(), "");
  assert.notEqual(enTr.data.provider, "fallback");

  const demo = await json(base, "/api/demo-room", { method: "POST", body: { clientLanguage: "en" } });
  const roomCode = demo.data.consultation.roomCode;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const consultant = new WebSocket(wsUrl);
  const client = new WebSocket(wsUrl);
  await Promise.all([
    new Promise((resolve) => consultant.addEventListener("open", resolve)),
    new Promise((resolve) => client.addEventListener("open", resolve)),
  ]);
  consultant.send(JSON.stringify({ type: "join", roomCode, role: "consultant", lang: "tr", name: "Uzman" }));
  await waitForWs(consultant, (msg) => msg.type === "joined");
  client.send(JSON.stringify({ type: "join", roomCode, role: "client", lang: "de", name: "Danışan" }));
  await waitForWs(client, (msg) => msg.type === "joined");

  const incoming = waitForWs(client, (msg) => msg.type === "chat");
  consultant.send(JSON.stringify({ type: "chat", text: "Merhaba, nasılsınız?", lang: "tr" }));
  const delivered = await incoming;
  assert.equal(delivered.originalText, "Merhaba, nasılsınız?");
  assert.equal(delivered.translatedLang, "de");
  assert.equal(typeof delivered.translatedText, "string");
  assert.notEqual(delivered.translatedText.trim(), "");

  consultant.send(JSON.stringify({ type: "offer", sdp: { type: "offer", sdp: "v=0" } }));
  const offer = await waitForWs(client, (msg) => msg.type === "offer");
  assert.equal(offer.sdp.type, "offer");

  consultant.close();
  client.close();

  const deleted = await json(base, `/api/admin/services/${extraId}`, { method: "DELETE", cookie });
  assert.equal(deleted.response.status, 200);
});
