"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const express = require("express");
const QRCode = require("qrcode");
const { WebSocketServer } = require("ws");
const db = require("./db");
const auth = require("./auth");
const { normalizeLang, translateText } = require("./translate");
const seo = require("./seo");

const ROOT = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";

const LANGS = new Set(["tr", "en", "de", "ar", "ru", "fr"]);
const CURRENCIES = new Set(["EUR", "USD", "TRY"]);
const PAYMENT_METHODS = new Set(["card", "bank", "crypto"]);
const CONSULT_TYPES = new Set(["video", "chat"]);
const CRYPTO_NETWORKS = {
  "USDT-TRC20": "usdtTrc20",
  "USDT-ERC20": "usdtErc20",
  BTC: "btc",
  ETH: "eth",
};

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "200kb" }));
app.use(express.urlencoded({ extended: false, limit: "32kb" }));

const rateBuckets = new Map();
const rooms = new Map();

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown")
    .split(",")[0]
    .trim();
}

function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const key = `${req.path}:${clientIp(req)}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || [];
    const recent = bucket.filter((ts) => now - ts < windowMs);
    if (recent.length >= limit) {
      return res.status(429).json({ error: "Çok fazla istek. Lütfen biraz bekleyin." });
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    next();
  };
}

function sendError(res, error, fallback = "İstek işlenemedi.") {
  if (error.code === "EMAIL_TAKEN") {
    return res.status(409).json({ error: error.message });
  }
  console.error(error);
  return res.status(500).json({ error: fallback });
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function validPassword(password) {
  return typeof password === "string" && password.length >= 6 && password.length <= 128;
}

function validHttpUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(String(value).trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function clip(value, max) {
  return String(value || "").trim().slice(0, max);
}

function randomCode(prefix, size) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = prefix;
  for (let i = 0; i < size; i += 1) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return out;
}

async function uniqueRoomCode() {
  for (let i = 0; i < 12; i += 1) {
    const code = randomCode("", 8);
    if (!(await db.roomCodeExists(code))) return code;
  }
  return randomCode("", 10);
}

function priceFor(service, currency) {
  if (currency === "USD") return Number(service.priceUsd || 0);
  if (currency === "TRY") return Number(service.priceTry || 0);
  return Number(service.priceEur || 0);
}

function publicConsultation(item, { includeRoom = false } = {}) {
  if (!item) return null;
  const paid = item.paymentStatus === "paid" || item.isDemo;
  return {
    id: item.id,
    roomCode: includeRoom || paid ? item.roomCode : null,
    roomPath: includeRoom || paid ? `/oda/${item.roomCode}` : null,
    clientName: item.clientName,
    clientEmail: item.clientEmail,
    clientPhone: item.clientPhone,
    clientLanguage: item.clientLanguage,
    serviceId: item.serviceId,
    consultationType: item.consultationType,
    scheduledSlot: item.scheduledSlot,
    amount: item.amount,
    currency: item.currency,
    paymentMethod: item.paymentMethod,
    paymentStatus: item.paymentStatus,
    paymentReference: item.paymentReference,
    receiptNote: item.receiptNote,
    cryptoTxid: item.cryptoTxid,
    cryptoNetwork: item.cryptoNetwork,
    status: item.status,
    isDemo: item.isDemo,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

async function currentUser(req) {
  const session = auth.readRequestSession(req);
  if (!session) return null;
  return db.findUserById(session.uid);
}

async function requireUser(req, res, next) {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: "Oturum gerekli." });
    req.user = user;
    next();
  } catch (error) {
    sendError(res, error);
  }
}

async function requireConsultant(req, res, next) {
  try {
    const user = await currentUser(req);
    if (!user || !auth.isConsultantRole(user.role)) {
      return res.status(403).json({ error: "Uzman yetkisi gerekli." });
    }
    req.user = user;
    next();
  } catch (error) {
    sendError(res, error);
  }
}

function attachSession(res, req, user) {
  const token = auth.signSession({
    uid: user.id,
    role: user.role,
    exp: Date.now() + auth.SESSION_TTL_MS,
  });
  res.setHeader("Set-Cookie", auth.sessionCookie(token, req));
}

async function translationKeys() {
  const payments = await db.getPayments();
  return { deeplKey: payments.deeplKey, openaiKey: payments.openaiKey };
}

function roomState(roomCode) {
  if (!rooms.has(roomCode)) {
    rooms.set(roomCode, { peers: new Map() });
  }
  return rooms.get(roomCode);
}

function sendLocalizedIndex(req, res) {
  const lang = seo.resolveRequestLang(req);
  const template = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Accept-Language");
  res.send(seo.renderIndexHtml(template, lang));
}

function sendWs(socket, payload) {
  if (socket.readyState === 1) socket.send(JSON.stringify(payload));
}

function broadcast(roomCode, payload, exceptId) {
  const state = rooms.get(roomCode);
  if (!state) return;
  for (const [id, peer] of state.peers) {
    if (id !== exceptId) sendWs(peer.socket, payload);
  }
}

function otherPeer(roomCode, peerId) {
  const state = rooms.get(roomCode);
  if (!state) return null;
  for (const [id, peer] of state.peers) {
    if (id !== peerId) return peer;
  }
  return null;
}

app.get("/api/health", async (_req, res) => {
  try {
    await db.init();
    const info = db.storageInfo();
    res.json({
      ok: true,
      name: "ŞifaDanışman",
      storage: info.storage,
      persistent: Boolean(process.env.DATABASE_URL),
    });
  } catch (error) {
    sendError(res, error, "Sağlık kontrolü başarısız.");
  }
});

app.get("/api/bootstrap", async (req, res) => {
  try {
    const [profile, services, payments, user, consultantReady] = await Promise.all([
      db.getProfile(),
      db.listServices(),
      db.getPayments(),
      currentUser(req),
      db.hasConsultant(),
    ]);
    res.json({
      profile,
      services,
      payments: db.publicPayments(payments),
      user: db.publicUser(user),
      consultantReady,
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/setup", rateLimit(8, 60_000), async (req, res) => {
  try {
    if (await db.hasConsultant()) {
      return res.status(409).json({ error: "Uzman hesabı zaten kurulmuş." });
    }
    const name = clip(req.body?.name, 80);
    const email = clip(req.body?.email, 120).toLowerCase();
    const password = String(req.body?.password || "");
    const language = normalizeLang(req.body?.language || "tr");
    if (!name || !validEmail(email) || !validPassword(password)) {
      return res.status(400).json({ error: "Ad, geçerli e-posta ve en az 6 karakter şifre gerekli." });
    }
    const user = await db.createUser({
      email,
      name,
      phone: clip(req.body?.phone, 40),
      passwordHash: auth.hashPassword(password),
      role: "consultant",
      language,
    });
    const profile = await db.getProfile();
    if (!profile.name || profile.name === "ŞifaDanışman") {
      await db.saveProfile({ ...profile, name });
    }
    attachSession(res, req, user);
    res.json({ user: db.publicUser(user) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/register", rateLimit(12, 60_000), async (req, res) => {
  try {
    const name = clip(req.body?.name, 80);
    const email = clip(req.body?.email, 120).toLowerCase();
    const password = String(req.body?.password || "");
    const language = normalizeLang(req.body?.language || "tr");
    if (!name || !validEmail(email) || !validPassword(password)) {
      return res.status(400).json({ error: "Ad, geçerli e-posta ve en az 6 karakter şifre gerekli." });
    }
    const firstUser = (await db.countUsers()) === 0;
    const user = await db.createUser({
      email,
      name,
      phone: clip(req.body?.phone, 40),
      passwordHash: auth.hashPassword(password),
      role: firstUser ? "consultant" : "client",
      language,
    });
    attachSession(res, req, user);
    res.json({ user: db.publicUser(user) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/login", rateLimit(20, 60_000), async (req, res) => {
  try {
    const email = clip(req.body?.email, 120).toLowerCase();
    const password = String(req.body?.password || "");
    const user = await db.findUserByEmail(email);
    if (!user || !auth.verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: "E-posta veya şifre hatalı." });
    }
    attachSession(res, req, user);
    res.json({ user: db.publicUser(user) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/logout", (req, res) => {
  res.setHeader("Set-Cookie", auth.clearCookie(req));
  res.json({ ok: true });
});

app.get("/api/me", async (req, res) => {
  try {
    const user = await currentUser(req);
    res.json({ user: db.publicUser(user) });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/services", async (_req, res) => {
  try {
    res.json({ services: await db.listServices() });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/translate", rateLimit(40, 60_000), async (req, res) => {
  try {
    const text = clip(req.body?.text, 2000);
    const from = normalizeLang(req.body?.from || req.body?.source);
    const to = normalizeLang(req.body?.to || req.body?.target);
    if (!text) return res.status(400).json({ error: "Çevrilecek metin gerekli." });
    const result = await translateText(text, from, to, await translationKeys());
    res.json({
      original: text,
      translated: result.text,
      from: result.from,
      to: result.to,
      provider: result.provider,
    });
  } catch (error) {
    sendError(res, error, "Çeviri yapılamadı.");
  }
});

app.get("/api/qr.svg", rateLimit(40, 60_000), async (req, res) => {
  try {
    const data = clip(req.query?.data, 240);
    if (!data) return res.status(400).send("missing data");
    const svg = await QRCode.toString(data, {
      type: "svg",
      margin: 1,
      width: 240,
      color: { dark: "#0d3b32", light: "#fffdf8" },
    });
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(svg);
  } catch (error) {
    sendError(res, error, "QR oluşturulamadı.");
  }
});

app.post("/api/consultations", rateLimit(20, 60_000), async (req, res) => {
  try {
    const user = await currentUser(req);
    const service = await db.getService(clip(req.body?.serviceId, 80));
    if (!service || !service.active) {
      return res.status(400).json({ error: "Geçerli bir hizmet seçin." });
    }
    const consultationType = CONSULT_TYPES.has(req.body?.consultationType) ? req.body.consultationType : "video";
    if (!service.consultationTypes.includes(consultationType)) {
      return res.status(400).json({ error: "Bu hizmet için görüşme türü uygun değil." });
    }
    const currency = CURRENCIES.has(req.body?.currency) ? req.body.currency : "EUR";
    const paymentMethod = PAYMENT_METHODS.has(req.body?.paymentMethod) ? req.body.paymentMethod : null;
    if (!paymentMethod) return res.status(400).json({ error: "Ödeme yöntemi seçin." });
    const clientName = clip(req.body?.clientName || user?.name, 80);
    const clientEmail = clip(req.body?.clientEmail || user?.email, 120).toLowerCase();
    const clientPhone = clip(req.body?.clientPhone || user?.phone, 40);
    if (!clientName || (!clientEmail && !clientPhone)) {
      return res.status(400).json({ error: "Ad ve e-posta veya telefon gerekli." });
    }
    if (clientEmail && !validEmail(clientEmail)) {
      return res.status(400).json({ error: "Geçerli bir e-posta girin." });
    }
    const payments = await db.getPayments();
    const cryptoNetwork = clip(req.body?.cryptoNetwork, 20).toUpperCase();
    if (paymentMethod === "crypto" && !CRYPTO_NETWORKS[cryptoNetwork]) {
      return res.status(400).json({ error: "Kripto ağı seçin." });
    }
    const roomCode = await uniqueRoomCode();
    const paymentReference = paymentMethod === "bank" ? randomCode("SD-", 4) : "";
    const consultation = await db.createConsultation({
      roomCode,
      clientUserId: user?.id || null,
      clientName,
      clientEmail,
      clientPhone,
      clientLanguage: normalizeLang(req.body?.clientLanguage || user?.language || "tr"),
      serviceId: service.id,
      consultationType,
      scheduledSlot: clip(req.body?.scheduledSlot, 80),
      amount: priceFor(service, currency),
      currency,
      paymentMethod,
      paymentStatus: "pending",
      paymentReference,
      cryptoNetwork: paymentMethod === "crypto" ? cryptoNetwork : "",
      status: "scheduled",
    });
    const walletKey = CRYPTO_NETWORKS[cryptoNetwork];
    res.json({
      consultation: publicConsultation(consultation, { includeRoom: true }),
      checkout: {
        cardPaymentLink: payments.cardPaymentLink || "",
        cardTestMode: payments.cardTestMode !== false || !payments.cardPaymentLink,
        bankName: payments.bankName,
        accountHolder: payments.accountHolder,
        iban: payments.iban,
        swift: payments.swift,
        bankNote: payments.bankNote,
        paymentReference,
        cryptoNetwork,
        walletAddress: walletKey ? payments[walletKey] || "" : "",
        amount: consultation.amount,
        currency: consultation.currency,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/consultations/:id", async (req, res) => {
  try {
    const consultation = await db.getConsultation(req.params.id);
    if (!consultation) return res.status(404).json({ error: "Randevu bulunamadı." });
    const user = await currentUser(req);
    const isOwner = user && (auth.isConsultantRole(user.role) || user.id === consultation.clientUserId);
    res.json({ consultation: publicConsultation(consultation, { includeRoom: Boolean(isOwner) }) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/consultations/:id/card-test", rateLimit(12, 60_000), async (req, res) => {
  try {
    const consultation = await db.getConsultation(req.params.id);
    if (!consultation) return res.status(404).json({ error: "Randevu bulunamadı." });
    if (consultation.paymentMethod !== "card") {
      return res.status(400).json({ error: "Bu randevu kart ödemesi değil." });
    }
    const payments = await db.getPayments();
    const testAllowed = payments.cardTestMode !== false || !payments.cardPaymentLink;
    if (!testAllowed) {
      return res.status(400).json({ error: "Test kart modu kapalı. Canlı ödeme bağlantısını kullanın." });
    }
    const updated = await db.updateConsultation(consultation.id, {
      paymentStatus: "submitted",
      paymentReference: clip(req.body?.reference, 80) || `TEST-${randomCode("", 6)}`,
      receiptNote: "Test / Ön Onay Modu",
    });
    res.json({ consultation: publicConsultation(updated, { includeRoom: true }) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/consultations/:id/payment-notice", rateLimit(12, 60_000), async (req, res) => {
  try {
    const consultation = await db.getConsultation(req.params.id);
    if (!consultation) return res.status(404).json({ error: "Randevu bulunamadı." });
    if (consultation.paymentMethod === "bank") {
      const receiptNote = clip(req.body?.receiptNote || req.body?.reference, 240);
      if (!receiptNote) return res.status(400).json({ error: "Dekont referansı gerekli." });
      const updated = await db.updateConsultation(consultation.id, {
        paymentStatus: "submitted",
        receiptNote,
      });
      return res.json({ consultation: publicConsultation(updated, { includeRoom: true }) });
    }
    if (consultation.paymentMethod === "crypto") {
      const cryptoTxid = clip(req.body?.cryptoTxid || req.body?.txid, 180);
      if (!cryptoTxid) return res.status(400).json({ error: "İşlem kodu (TXID) gerekli." });
      const updated = await db.updateConsultation(consultation.id, {
        paymentStatus: "submitted",
        cryptoTxid,
      });
      return res.json({ consultation: publicConsultation(updated, { includeRoom: true }) });
    }
    const reference = clip(req.body?.reference, 120);
    const updated = await db.updateConsultation(consultation.id, {
      paymentStatus: "submitted",
      paymentReference: reference || consultation.paymentReference,
      receiptNote: clip(req.body?.receiptNote, 240),
    });
    res.json({ consultation: publicConsultation(updated, { includeRoom: true }) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/demo-room", rateLimit(10, 60_000), async (req, res) => {
  try {
    const roomCode = await uniqueRoomCode();
    const consultation = await db.createConsultation({
      roomCode,
      clientName: clip(req.body?.clientName, 80) || "Test Danışan",
      clientEmail: "",
      clientPhone: "",
      clientLanguage: normalizeLang(req.body?.clientLanguage || "en"),
      serviceId: "svc-vip",
      consultationType: "video",
      scheduledSlot: new Date().toISOString(),
      amount: 0,
      currency: "EUR",
      paymentMethod: "card",
      paymentStatus: "paid",
      paymentReference: "DEMO",
      status: "active",
      isDemo: true,
    });
    res.json({
      consultation: publicConsultation(consultation, { includeRoom: true }),
      consultantPath: `/oda/${roomCode}?rol=uzman`,
      clientPath: `/oda/${roomCode}?rol=danisan`,
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/rooms/:roomCode", async (req, res) => {
  try {
    const consultation = await db.getConsultationByRoom(req.params.roomCode);
    if (!consultation) return res.status(404).json({ error: "Oda bulunamadı." });
    const user = await currentUser(req);
    const consultant = Boolean(user && auth.isConsultantRole(user.role));
    const paid = consultation.paymentStatus === "paid" || consultation.isDemo;
    if (!paid && !consultant) {
      return res.status(402).json({
        error: "Oda, ödeme onayından sonra açılır.",
        consultation: publicConsultation(consultation),
      });
    }
    const [profile, messages] = await Promise.all([db.getProfile(), db.listMessages(consultation.id)]);
    res.json({
      consultation: publicConsultation(consultation, { includeRoom: true }),
      profile,
      messages,
      roleHint: consultant ? "consultant" : "client",
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/admin/overview", requireConsultant, async (_req, res) => {
  try {
    const [profile, payments, services, consultations] = await Promise.all([
      db.getProfile(),
      db.getPayments(),
      db.listServices({ includeInactive: true }),
      db.listConsultations(),
    ]);
    res.json({
      profile,
      payments: {
        ...db.publicPayments(payments),
        deeplKeySet: Boolean(payments.deeplKey),
        openaiKeySet: Boolean(payments.openaiKey),
      },
      services,
      consultations: consultations.map((item) => publicConsultation(item, { includeRoom: true })),
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.put("/api/admin/profile", requireConsultant, async (req, res) => {
  try {
    const photoUrl = clip(req.body?.photoUrl, 400);
    if (photoUrl && !validHttpUrl(photoUrl)) {
      return res.status(400).json({ error: "Fotoğraf adresi http veya https olmalı." });
    }
    const languages = Array.isArray(req.body?.languages)
      ? req.body.languages.map(normalizeLang).filter((lang) => LANGS.has(lang))
      : undefined;
    const profile = await db.saveProfile({
      name: clip(req.body?.name, 80) || "ŞifaDanışman",
      title: clip(req.body?.title, 160),
      bio: clip(req.body?.bio, 2000),
      photoUrl,
      languages: languages && languages.length ? languages : ["tr", "en"],
    });
    res.json({ profile });
  } catch (error) {
    sendError(res, error);
  }
});

app.put("/api/admin/payments", requireConsultant, async (req, res) => {
  try {
    const cardPaymentLink = clip(req.body?.cardPaymentLink, 400);
    if (cardPaymentLink && !validHttpUrl(cardPaymentLink)) {
      return res.status(400).json({ error: "Kart ödeme bağlantısı http veya https olmalı." });
    }
    const current = await db.getPayments();
    const next = await db.savePayments({
      cardPaymentLink,
      cardTestMode: req.body?.cardTestMode !== false,
      bankName: clip(req.body?.bankName, 120),
      accountHolder: clip(req.body?.accountHolder, 120),
      iban: clip(req.body?.iban, 64),
      swift: clip(req.body?.swift, 32),
      bankNote: clip(req.body?.bankNote, 400),
      usdtTrc20: clip(req.body?.usdtTrc20, 120),
      usdtErc20: clip(req.body?.usdtErc20, 120),
      btc: clip(req.body?.btc, 120),
      eth: clip(req.body?.eth, 120),
      deeplKey: clip(req.body?.deeplKey, 200) || current.deeplKey,
      openaiKey: clip(req.body?.openaiKey, 200) || current.openaiKey,
    });
    res.json({ payments: db.publicPayments(next) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/admin/services", requireConsultant, async (req, res) => {
  try {
    const names = req.body?.names && typeof req.body.names === "object" ? req.body.names : {};
    const descriptions = req.body?.descriptions && typeof req.body.descriptions === "object" ? req.body.descriptions : {};
    if (!clip(names.tr || names.en, 120)) {
      return res.status(400).json({ error: "Hizmet adı gerekli." });
    }
    const slugBase = clip(req.body?.slug || names.en || names.tr, 60)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || `hizmet-${Date.now()}`;
    const service = await db.upsertService({
      id: crypto.randomUUID(),
      slug: `${slugBase}-${crypto.randomBytes(2).toString("hex")}`,
      names,
      descriptions,
      priceEur: Number(req.body?.priceEur || 0),
      priceUsd: Number(req.body?.priceUsd || 0),
      priceTry: Number(req.body?.priceTry || 0),
      durationMin: Number(req.body?.durationMin || 30),
      consultationTypes: Array.isArray(req.body?.consultationTypes) ? req.body.consultationTypes : ["chat", "video"],
      active: req.body?.active !== false,
      sortOrder: Number(req.body?.sortOrder || 99),
    });
    res.json({ service });
  } catch (error) {
    sendError(res, error);
  }
});

app.put("/api/admin/services/:id", requireConsultant, async (req, res) => {
  try {
    const current = await db.getService(req.params.id);
    if (!current) return res.status(404).json({ error: "Hizmet bulunamadı." });
    const service = await db.upsertService({
      ...current,
      names: req.body?.names && typeof req.body.names === "object" ? req.body.names : current.names,
      descriptions:
        req.body?.descriptions && typeof req.body.descriptions === "object" ? req.body.descriptions : current.descriptions,
      priceEur: req.body?.priceEur != null ? Number(req.body.priceEur) : current.priceEur,
      priceUsd: req.body?.priceUsd != null ? Number(req.body.priceUsd) : current.priceUsd,
      priceTry: req.body?.priceTry != null ? Number(req.body.priceTry) : current.priceTry,
      durationMin: req.body?.durationMin != null ? Number(req.body.durationMin) : current.durationMin,
      consultationTypes: Array.isArray(req.body?.consultationTypes)
        ? req.body.consultationTypes
        : current.consultationTypes,
      active: req.body?.active != null ? Boolean(req.body.active) : current.active,
      sortOrder: req.body?.sortOrder != null ? Number(req.body.sortOrder) : current.sortOrder,
    });
    res.json({ service });
  } catch (error) {
    sendError(res, error);
  }
});

app.delete("/api/admin/services/:id", requireConsultant, async (req, res) => {
  try {
    const current = await db.getService(req.params.id);
    if (!current) return res.status(404).json({ error: "Hizmet bulunamadı." });
    await db.deleteService(current.id);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/admin/consultations/:id/approve", requireConsultant, async (req, res) => {
  try {
    const consultation = await db.getConsultation(req.params.id);
    if (!consultation) return res.status(404).json({ error: "Randevu bulunamadı." });
    const updated = await db.updateConsultation(consultation.id, {
      paymentStatus: "paid",
      status: "active",
    });
    res.json({ consultation: publicConsultation(updated, { includeRoom: true }) });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/admin/consultations/:id/status", requireConsultant, async (req, res) => {
  try {
    const consultation = await db.getConsultation(req.params.id);
    if (!consultation) return res.status(404).json({ error: "Randevu bulunamadı." });
    const status = ["scheduled", "active", "completed"].includes(req.body?.status) ? req.body.status : null;
    const paymentStatus = ["pending", "submitted", "paid", "cancelled"].includes(req.body?.paymentStatus)
      ? req.body.paymentStatus
      : null;
    const updated = await db.updateConsultation(consultation.id, {
      status: status || consultation.status,
      paymentStatus: paymentStatus || consultation.paymentStatus,
    });
    res.json({ consultation: publicConsultation(updated, { includeRoom: true }) });
  } catch (error) {
    sendError(res, error);
  }
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Bulunamadı." });
});

app.get("/robots.txt", (_req, res) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(seo.robotsTxt());
});

app.get("/sitemap.xml", (_req, res) => {
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(seo.sitemapXml());
});

app.get(
  ["/", "/index.html", "/tr", "/tr/", "/en", "/en/", "/de", "/de/", "/ar", "/ar/", "/ru", "/ru/", "/fr", "/fr/"],
  sendLocalizedIndex
);

app.get("/oda/:roomCode", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "room.html"));
});

app.get("/yonetim", sendLocalizedIndex);

app.use(express.static(PUBLIC_DIR, { extensions: ["html"], index: false }));

app.get(/.*/, sendLocalizedIndex);

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (socket, req) => {
  const peerId = crypto.randomUUID();
  socket.peerId = peerId;
  socket.roomCode = null;
  socket.upgradeCookie = req.headers.cookie || "";

  socket.on("message", async (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return sendWs(socket, { type: "error", error: "Geçersiz mesaj." });
    }
    try {
      await handleSocketMessage(socket, message);
    } catch (error) {
      console.error(error);
      sendWs(socket, { type: "error", error: "Oda işlemi başarısız." });
    }
  });

  socket.on("close", () => {
    if (!socket.roomCode) return;
    const state = rooms.get(socket.roomCode);
    if (!state) return;
    state.peers.delete(peerId);
    broadcast(socket.roomCode, { type: "peer-left", peerId });
    if (!state.peers.size) rooms.delete(socket.roomCode);
  });
});

async function handleSocketMessage(socket, message) {
  const type = String(message?.type || "");
  if (type === "join") {
    const roomCode = clip(message.roomCode, 16).toUpperCase();
    const consultation = await db.getConsultationByRoom(roomCode);
    if (!consultation) return sendWs(socket, { type: "error", error: "Oda bulunamadı." });
    const paid = consultation.paymentStatus === "paid" || consultation.isDemo;
    let role = message.role === "consultant" ? "consultant" : "client";
    if (role === "consultant" && !consultation.isDemo) {
      const session = auth.readSession(auth.parseCookies(socket.upgradeCookie)[auth.COOKIE_NAME]);
      const user = session ? await db.findUserById(session.uid) : null;
      if (!user || !auth.isConsultantRole(user.role)) role = "client";
    }
    if (!paid && role !== "consultant") {
      return sendWs(socket, { type: "error", error: "Oda henüz aktif değil." });
    }
    socket.roomCode = roomCode;
    const lang = normalizeLang(message.lang || consultation.clientLanguage);
    const state = roomState(roomCode);
    state.peers.set(socket.peerId, {
      socket,
      role,
      lang,
      name: clip(message.name, 80) || (role === "consultant" ? "Uzman" : consultation.clientName),
    });
    const peers = [...state.peers.entries()].map(([id, peer]) => ({
      peerId: id,
      role: peer.role,
      lang: peer.lang,
      name: peer.name,
    }));
    sendWs(socket, {
      type: "joined",
      peerId: socket.peerId,
      consultation: publicConsultation(consultation, { includeRoom: true }),
      peers,
    });
    broadcast(roomCode, { type: "peer-joined", peerId: socket.peerId, role, lang, name: message.name }, socket.peerId);
    return;
  }

  if (!socket.roomCode) return sendWs(socket, { type: "error", error: "Önce odaya katılın." });
  const state = rooms.get(socket.roomCode);
  const me = state?.peers.get(socket.peerId);
  if (!me) return;
  const consultation = await db.getConsultationByRoom(socket.roomCode);
  if (!consultation) return;

  if (type === "lang") {
    me.lang = normalizeLang(message.lang);
    broadcast(socket.roomCode, { type: "peer-lang", peerId: socket.peerId, lang: me.lang }, socket.peerId);
    return;
  }

  if (type === "chat" || type === "voice") {
    const text = clip(message.text, type === "voice" ? 500 : 2000);
    if (!text) return;
    const from = normalizeLang(message.lang || me.lang);
    me.lang = from;
    const other = otherPeer(socket.roomCode, socket.peerId);
    const to = normalizeLang(other?.lang || (me.role === "consultant" ? consultation.clientLanguage : "tr"));
    const translated = await translateText(text, from, to, await translationKeys());
    const saved = await db.addMessage({
      consultationId: consultation.id,
      senderRole: me.role,
      originalLang: from,
      originalText: text,
      translatedLang: to,
      translatedText: translated.text,
      kind: type,
    });
    const payload = {
      type,
      id: saved.id,
      peerId: socket.peerId,
      senderRole: me.role,
      originalLang: from,
      originalText: text,
      translatedLang: to,
      translatedText: translated.text,
      provider: translated.provider,
      createdAt: saved.createdAt,
    };
    sendWs(socket, payload);
    broadcast(socket.roomCode, payload, socket.peerId);
    return;
  }

  if (type === "offer" || type === "answer" || type === "ice" || type === "hangup" || type === "media") {
    broadcast(socket.roomCode, { ...message, type, peerId: socket.peerId }, socket.peerId);
  }
}

async function start() {
  const secret = await db.init();
  auth.setSessionSecret(secret);
  server.listen(PORT, HOST, () => {
    const info = db.storageInfo();
    console.log(`ŞifaDanışman ${HOST}:${PORT} (${info.storage})`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { app, server, start };
