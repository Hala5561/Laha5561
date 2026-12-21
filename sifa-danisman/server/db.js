"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const JSON_PATH = path.join(DATA_DIR, "store.json");

let pool = null;
let mode = "local";
let ready = null;
let writeChain = Promise.resolve();

const DEFAULT_PROFILE = {
  name: "ŞifaDanışman",
  title: "Geleneksel Tamamlayıcı Sağlık Bilgilendirme Danışmanı",
  bio: "Kupa terapi (hacamat), sülük terapi ve bitkisel karışımlar hakkında uluslararası, uzaktan bilgilendirme danışmanlığı sunuyorum. Görüşmeler yazılı veya HD görüntülü yapılabilir; canlı sesli tercüme ile farklı dillerde net iletişim kurulur.",
  photoUrl: "",
  languages: ["tr", "en", "de", "ar", "ru", "fr"],
};

const DEFAULT_PAYMENTS = {
  cardPaymentLink: "",
  cardTestMode: true,
  bankName: "",
  accountHolder: "",
  iban: "",
  swift: "",
  bankNote: "",
  usdtTrc20: "",
  usdtErc20: "",
  btc: "",
  eth: "",
  deeplKey: "",
  openaiKey: "",
};

const DEFAULT_SERVICES = [
  {
    id: "svc-kupa",
    slug: "kupa-terapi",
    names: {
      tr: "Kupa Terapi Danışmanlığı",
      en: "Cupping Therapy Consultation",
      de: "Schröpfen-Beratung",
      ar: "استشارة الحجامة",
      ru: "Консультация по баночной терапии",
      fr: "Consultation hijama / ventouses",
    },
    descriptions: {
      tr: "Kupa terapi (hacamat) hakkında bilgilendirme, hazırlık ve süreç danışmanlığı.",
      en: "Informational guidance on cupping / hijama preparation and process.",
      de: "Informationsberatung zu Schröpfen / Hijama, Vorbereitung und Ablauf.",
      ar: "إرشاد معلوماتي حول الحجامة والتحضير ومسار الجلسة.",
      ru: "Информационная консультация по хиджаме: подготовка и процесс.",
      fr: "Conseil informatif sur la hijama : préparation et déroulement.",
    },
    priceEur: 45,
    priceUsd: 49,
    priceTry: 1800,
    durationMin: 40,
    consultationTypes: ["chat", "video"],
    active: true,
    sortOrder: 1,
  },
  {
    id: "svc-suluk",
    slug: "suluk-terapi",
    names: {
      tr: "Sülük Terapi Danışmanlığı",
      en: "Hirudotherapy Consultation",
      de: "Blutegeltherapie-Beratung",
      ar: "استشارة العلاج بالعلق",
      ru: "Консультация по гирудотерапии",
      fr: "Consultation hirudothérapie",
    },
    descriptions: {
      tr: "Sülük terapi hakkında geleneksel bilgilendirme ve süreç danışmanlığı.",
      en: "Traditional informational guidance on hirudotherapy and the consultation process.",
      de: "Traditionelle Informationsberatung zur Blutegeltherapie und zum Ablauf.",
      ar: "إرشاد تقليدي معلوماتي حول العلاج بالعلق ومسار الاستشارة.",
      ru: "Традиционная информационная консультация по гирудотерапии.",
      fr: "Conseil traditionnel informatif sur l'hirudothérapie.",
    },
    priceEur: 55,
    priceUsd: 59,
    priceTry: 2200,
    durationMin: 40,
    consultationTypes: ["chat", "video"],
    active: true,
    sortOrder: 2,
  },
  {
    id: "svc-bitki",
    slug: "bitkisel-karisim",
    names: {
      tr: "Bitkisel Karışım & Doğal Destek Danışmanlığı",
      en: "Herbal Blend & Natural Support Consultation",
      de: "Kräutermischung & natürliche Unterstützung",
      ar: "استشارة الخلطات العشبية والدعم الطبيعي",
      ru: "Консультация по травяным смесям",
      fr: "Consultation mélanges de plantes",
    },
    descriptions: {
      tr: "Bitkisel karışımlar ve doğal destekler hakkında bilgilendirme danışmanlığı.",
      en: "Informational consultation on herbal blends and natural support.",
      de: "Informationsberatung zu Kräutermischungen und natürlicher Unterstützung.",
      ar: "استشارة معلوماتية حول الخلطات العشبية والدعم الطبيعي.",
      ru: "Информационная консультация по травяным смесям и натуральной поддержке.",
      fr: "Consultation informative sur les mélanges de plantes et le soutien naturel.",
    },
    priceEur: 35,
    priceUsd: 39,
    priceTry: 1400,
    durationMin: 30,
    consultationTypes: ["chat", "video"],
    active: true,
    sortOrder: 3,
  },
  {
    id: "svc-vip",
    slug: "vip-canli",
    names: {
      tr: "VIP Canlı Görüntülü + Tercümeli Paket",
      en: "VIP Live Video + Translation Package",
      de: "VIP Live-Video + Übersetzungspaket",
      ar: "باقة VIP فيديو مباشر مع ترجمة",
      ru: "VIP пакет: видеосвязь и перевод",
      fr: "Forfait VIP visio + traduction",
    },
    descriptions: {
      tr: "HD görüntülü görüşme ve çift yönlü canlı sesli tercüme içeren öncelikli paket.",
      en: "Priority package with HD video consultation and bidirectional live voice translation.",
      de: "Prioritätspaket mit HD-Video und bidirektionaler Live-Sprachübersetzung.",
      ar: "باقة أولوية تشمل مكالمة فيديو عالية الدقة وترجمة صوتية مباشرة ثنائية الاتجاه.",
      ru: "Приоритетный пакет: HD-видео и двусторонний живой голосовой перевод.",
      fr: "Forfait prioritaire avec visio HD et traduction vocale bidirectionnelle.",
    },
    priceEur: 90,
    priceUsd: 99,
    priceTry: 3600,
    durationMin: 60,
    consultationTypes: ["video"],
    active: true,
    sortOrder: 4,
  },
];

function parseDatabaseUrl(connectionString) {
  try {
    return new URL(connectionString);
  } catch {
    return null;
  }
}

function sslConfig(connectionString) {
  const parsed = parseDatabaseUrl(connectionString);
  const host = String(parsed?.hostname || "").toLowerCase();
  if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1") {
    return false;
  }
  const sslmode = String(parsed?.searchParams.get("sslmode") || "").toLowerCase();
  if (sslmode === "disable") return false;
  return { rejectUnauthorized: false };
}

function emptyStore() {
  return {
    app_meta: {},
    users: [],
    services: [],
    consultations: [],
    messages: [],
  };
}

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readLocal() {
  ensureDataDir();
  if (!fs.existsSync(JSON_PATH)) return emptyStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
    return {
      app_meta: parsed.app_meta && typeof parsed.app_meta === "object" ? parsed.app_meta : {},
      users: Array.isArray(parsed.users) ? parsed.users : [],
      services: Array.isArray(parsed.services) ? parsed.services : [],
      consultations: Array.isArray(parsed.consultations) ? parsed.consultations : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    };
  } catch {
    return emptyStore();
  }
}

function writeLocal(store) {
  ensureDataDir();
  const tmp = `${JSON_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, JSON_PATH);
}

function withLocal(mutator) {
  const run = writeChain.then(() => {
    const store = readLocal();
    const result = mutator(store);
    writeLocal(store);
    return result;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function nowIso() {
  return new Date().toISOString();
}

function parseJson(value, fallback) {
  if (value && typeof value === "object") return value;
  try {
    return JSON.parse(String(value || ""));
  } catch {
    return fallback;
  }
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone || "",
    passwordHash: row.password_hash || row.passwordHash,
    role: row.role,
    language: row.language || "tr",
    createdAt: row.created_at || row.createdAt,
  };
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone || "",
    role: user.role,
    language: user.language || "tr",
    createdAt: user.createdAt,
  };
}

function mapService(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    names: parseJson(row.names, {}),
    descriptions: parseJson(row.descriptions, {}),
    priceEur: Number(row.price_eur ?? row.priceEur ?? 0),
    priceUsd: Number(row.price_usd ?? row.priceUsd ?? 0),
    priceTry: Number(row.price_try ?? row.priceTry ?? 0),
    durationMin: Number(row.duration_min ?? row.durationMin ?? 30),
    consultationTypes: parseJson(row.consultation_types ?? row.consultationTypes, ["chat", "video"]),
    active: row.active !== false && row.active !== "false",
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0),
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt,
  };
}

function mapConsultation(row) {
  if (!row) return null;
  return {
    id: row.id,
    roomCode: row.room_code || row.roomCode,
    clientUserId: row.client_user_id || row.clientUserId || null,
    clientName: row.client_name || row.clientName,
    clientEmail: row.client_email || row.clientEmail || "",
    clientPhone: row.client_phone || row.clientPhone || "",
    clientLanguage: row.client_language || row.clientLanguage || "tr",
    serviceId: row.service_id || row.serviceId || null,
    consultationType: row.consultation_type || row.consultationType,
    scheduledSlot: row.scheduled_slot || row.scheduledSlot || "",
    amount: Number(row.amount ?? 0),
    currency: row.currency,
    paymentMethod: row.payment_method || row.paymentMethod,
    paymentStatus: row.payment_status || row.paymentStatus,
    paymentReference: row.payment_reference || row.paymentReference || "",
    receiptNote: row.receipt_note || row.receiptNote || "",
    cryptoTxid: row.crypto_txid || row.cryptoTxid || "",
    cryptoNetwork: row.crypto_network || row.cryptoNetwork || "",
    status: row.status,
    isDemo: Boolean(row.is_demo ?? row.isDemo),
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt,
  };
}

function mapMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    consultationId: row.consultation_id || row.consultationId,
    senderRole: row.sender_role || row.senderRole,
    originalLang: row.original_lang || row.originalLang,
    originalText: row.original_text || row.originalText,
    translatedLang: row.translated_lang || row.translatedLang,
    translatedText: row.translated_text || row.translatedText,
    kind: row.kind || "chat",
    createdAt: row.created_at || row.createdAt,
  };
}

async function initPostgres(connectionString) {
  pool = new Pool({
    connectionString,
    ssl: sslConfig(connectionString),
    max: 8,
    idleTimeoutMillis: 10_000,
  });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'tr',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      names TEXT NOT NULL,
      descriptions TEXT NOT NULL,
      price_eur NUMERIC NOT NULL DEFAULT 0,
      price_usd NUMERIC NOT NULL DEFAULT 0,
      price_try NUMERIC NOT NULL DEFAULT 0,
      duration_min INTEGER NOT NULL DEFAULT 30,
      consultation_types TEXT NOT NULL DEFAULT '["chat","video"]',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS consultations (
      id TEXT PRIMARY KEY,
      room_code TEXT NOT NULL UNIQUE,
      client_user_id TEXT,
      client_name TEXT NOT NULL,
      client_email TEXT,
      client_phone TEXT,
      client_language TEXT NOT NULL DEFAULT 'tr',
      service_id TEXT,
      consultation_type TEXT NOT NULL,
      scheduled_slot TEXT,
      amount NUMERIC NOT NULL DEFAULT 0,
      currency TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      payment_reference TEXT,
      receipt_note TEXT,
      crypto_txid TEXT,
      crypto_network TEXT,
      status TEXT NOT NULL,
      is_demo BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      consultation_id TEXT NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL,
      original_lang TEXT,
      original_text TEXT NOT NULL,
      translated_lang TEXT,
      translated_text TEXT,
      kind TEXT NOT NULL DEFAULT 'chat',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS consultations_status_idx ON consultations (status, payment_status)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS messages_consultation_idx ON messages (consultation_id, created_at)`);
  mode = "postgres";
}

async function getMeta(key) {
  if (mode === "postgres") {
    const result = await pool.query("SELECT value FROM app_meta WHERE key = $1", [key]);
    return result.rows[0]?.value || null;
  }
  return readLocal().app_meta[key] || null;
}

async function setMeta(key, value) {
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO app_meta (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, String(value)]
    );
    return;
  }
  await withLocal((store) => {
    store.app_meta[key] = String(value);
  });
}

async function seedDefaults() {
  const profile = await getMeta("consultant_profile");
  if (!profile) await setMeta("consultant_profile", JSON.stringify(DEFAULT_PROFILE));
  const payments = await getMeta("payment_config");
  if (!payments) await setMeta("payment_config", JSON.stringify(DEFAULT_PAYMENTS));
  const services = await listServices({ includeInactive: true });
  if (!services.length) {
    for (const service of DEFAULT_SERVICES) {
      await upsertService({ ...service, createdAt: nowIso(), updatedAt: nowIso() });
    }
  }
}

async function init() {
  if (ready) return ready;
  ready = (async () => {
    const url = String(process.env.DATABASE_URL || "").trim();
    if (url) {
      await initPostgres(url);
    } else {
      ensureDataDir();
      if (!fs.existsSync(JSON_PATH)) writeLocal(emptyStore());
      mode = "local";
    }
    let secret = String(process.env.SESSION_SECRET || "").trim();
    if (!secret) {
      secret = (await getMeta("session_secret")) || "";
    }
    if (!secret) {
      secret = crypto.randomBytes(32).toString("hex");
      await setMeta("session_secret", secret);
    } else if (!(await getMeta("session_secret"))) {
      await setMeta("session_secret", secret);
    }
    await seedDefaults();
    return secret;
  })();
  return ready;
}

function storageInfo() {
  const persistent = Boolean(String(process.env.DATABASE_URL || "").trim());
  if (mode === "postgres") {
    return { storage: "PostgreSQL (persistent)", persistent };
  }
  return { storage: "local-json", persistent };
}

async function listServicesReady(options) {
  await init();
  return listServices(options);
}

async function upsertServiceReady(service) {
  await init();
  return upsertService(service);
}

async function getProfile() {
  await init();
  const raw = await getMeta("consultant_profile");
  return { ...DEFAULT_PROFILE, ...parseJson(raw, {}) };
}

async function saveProfile(profile) {
  await init();
  const next = {
    ...DEFAULT_PROFILE,
    ...profile,
    languages: Array.isArray(profile.languages) ? profile.languages : DEFAULT_PROFILE.languages,
  };
  await setMeta("consultant_profile", JSON.stringify(next));
  return next;
}

async function getPayments() {
  await init();
  const raw = await getMeta("payment_config");
  return { ...DEFAULT_PAYMENTS, ...parseJson(raw, {}) };
}

async function savePayments(payments) {
  await init();
  const current = await getPayments();
  const next = { ...current, ...payments };
  await setMeta("payment_config", JSON.stringify(next));
  return next;
}

function publicPayments(payments) {
  return {
    cardPaymentLink: payments.cardPaymentLink || "",
    cardTestMode: payments.cardTestMode !== false,
    bankName: payments.bankName || "",
    accountHolder: payments.accountHolder || "",
    iban: payments.iban || "",
    swift: payments.swift || "",
    bankNote: payments.bankNote || "",
    usdtTrc20: payments.usdtTrc20 || "",
    usdtErc20: payments.usdtErc20 || "",
    btc: payments.btc || "",
    eth: payments.eth || "",
    hasDeeplKey: Boolean(payments.deeplKey),
    hasOpenaiKey: Boolean(payments.openaiKey),
  };
}

async function listUsers() {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM users ORDER BY created_at ASC");
    return result.rows.map(mapUser);
  }
  return readLocal().users.map(mapUser);
}

async function countUsers() {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT COUNT(*)::int AS n FROM users");
    return result.rows[0].n;
  }
  return readLocal().users.length;
}

async function findUserByEmail(email) {
  await init();
  const normalized = String(email || "").trim().toLowerCase();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [normalized]);
    return mapUser(result.rows[0]);
  }
  return mapUser(readLocal().users.find((user) => user.email === normalized));
}

async function findUserById(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return mapUser(result.rows[0]);
  }
  return mapUser(readLocal().users.find((user) => user.id === id));
}

async function hasConsultant() {
  const users = await listUsers();
  return users.some((user) => user.role === "admin" || user.role === "consultant");
}

async function createUser({ email, name, phone, passwordHash, role, language }) {
  await init();
  const user = {
    id: crypto.randomUUID(),
    email: String(email).trim().toLowerCase(),
    name: String(name).trim(),
    phone: String(phone || "").trim(),
    passwordHash,
    role,
    language: language || "tr",
    createdAt: nowIso(),
  };
  if (mode === "postgres") {
    try {
      await pool.query(
        `INSERT INTO users (id, email, name, phone, password_hash, role, language, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [user.id, user.email, user.name, user.phone, user.passwordHash, user.role, user.language, user.createdAt]
      );
    } catch (error) {
      if (error.code === "23505") {
        const taken = new Error("Bu e-posta zaten kayıtlı.");
        taken.code = "EMAIL_TAKEN";
        throw taken;
      }
      throw error;
    }
    return user;
  }
  return withLocal((store) => {
    if (store.users.some((item) => item.email === user.email)) {
      const taken = new Error("Bu e-posta zaten kayıtlı.");
      taken.code = "EMAIL_TAKEN";
      throw taken;
    }
    store.users.push({
      id: user.id,
      email: user.email,
      name: user.name,
      phone: user.phone,
      password_hash: user.passwordHash,
      role: user.role,
      language: user.language,
      created_at: user.createdAt,
    });
    return user;
  });
}

async function listServices({ includeInactive = false } = {}) {
  let rows;
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM services ORDER BY sort_order ASC, created_at ASC");
    rows = result.rows.map(mapService);
  } else {
    rows = readLocal().services.map(mapService).sort((a, b) => a.sortOrder - b.sortOrder);
  }
  return includeInactive ? rows : rows.filter((service) => service.active);
}

async function getService(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM services WHERE id = $1", [id]);
    return mapService(result.rows[0]);
  }
  return mapService(readLocal().services.find((service) => service.id === id));
}

async function upsertService(service) {
  const row = {
    id: service.id || crypto.randomUUID(),
    slug: service.slug,
    names: service.names || {},
    descriptions: service.descriptions || {},
    priceEur: Number(service.priceEur || 0),
    priceUsd: Number(service.priceUsd || 0),
    priceTry: Number(service.priceTry || 0),
    durationMin: Number(service.durationMin || 30),
    consultationTypes: service.consultationTypes || ["chat", "video"],
    active: service.active !== false,
    sortOrder: Number(service.sortOrder || 0),
    createdAt: service.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO services (id, slug, names, descriptions, price_eur, price_usd, price_try, duration_min, consultation_types, active, sort_order, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET
         slug = EXCLUDED.slug,
         names = EXCLUDED.names,
         descriptions = EXCLUDED.descriptions,
         price_eur = EXCLUDED.price_eur,
         price_usd = EXCLUDED.price_usd,
         price_try = EXCLUDED.price_try,
         duration_min = EXCLUDED.duration_min,
         consultation_types = EXCLUDED.consultation_types,
         active = EXCLUDED.active,
         sort_order = EXCLUDED.sort_order,
         updated_at = EXCLUDED.updated_at`,
      [
        row.id,
        row.slug,
        JSON.stringify(row.names),
        JSON.stringify(row.descriptions),
        row.priceEur,
        row.priceUsd,
        row.priceTry,
        row.durationMin,
        JSON.stringify(row.consultationTypes),
        row.active,
        row.sortOrder,
        row.createdAt,
        row.updatedAt,
      ]
    );
    return row;
  }
  return withLocal((store) => {
    const stored = {
      id: row.id,
      slug: row.slug,
      names: row.names,
      descriptions: row.descriptions,
      price_eur: row.priceEur,
      price_usd: row.priceUsd,
      price_try: row.priceTry,
      duration_min: row.durationMin,
      consultation_types: row.consultationTypes,
      active: row.active,
      sort_order: row.sortOrder,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
    const idx = store.services.findIndex((item) => item.id === row.id);
    if (idx >= 0) store.services[idx] = stored;
    else store.services.push(stored);
    return row;
  });
}

async function deleteService(id) {
  await init();
  if (mode === "postgres") {
    await pool.query("DELETE FROM services WHERE id = $1", [id]);
    return;
  }
  await withLocal((store) => {
    store.services = store.services.filter((service) => service.id !== id);
  });
}

async function roomCodeExists(roomCode) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT 1 FROM consultations WHERE room_code = $1", [roomCode]);
    return Boolean(result.rows[0]);
  }
  return readLocal().consultations.some((item) => item.room_code === roomCode);
}

async function createConsultation(input) {
  await init();
  const row = {
    id: crypto.randomUUID(),
    roomCode: input.roomCode,
    clientUserId: input.clientUserId || null,
    clientName: input.clientName,
    clientEmail: input.clientEmail || "",
    clientPhone: input.clientPhone || "",
    clientLanguage: input.clientLanguage || "tr",
    serviceId: input.serviceId || null,
    consultationType: input.consultationType,
    scheduledSlot: input.scheduledSlot || "",
    amount: Number(input.amount || 0),
    currency: input.currency,
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentStatus || "pending",
    paymentReference: input.paymentReference || "",
    receiptNote: input.receiptNote || "",
    cryptoTxid: input.cryptoTxid || "",
    cryptoNetwork: input.cryptoNetwork || "",
    status: input.status || "scheduled",
    isDemo: Boolean(input.isDemo),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO consultations (
        id, room_code, client_user_id, client_name, client_email, client_phone, client_language,
        service_id, consultation_type, scheduled_slot, amount, currency, payment_method, payment_status,
        payment_reference, receipt_note, crypto_txid, crypto_network, status, is_demo, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
      [
        row.id,
        row.roomCode,
        row.clientUserId,
        row.clientName,
        row.clientEmail,
        row.clientPhone,
        row.clientLanguage,
        row.serviceId,
        row.consultationType,
        row.scheduledSlot,
        row.amount,
        row.currency,
        row.paymentMethod,
        row.paymentStatus,
        row.paymentReference,
        row.receiptNote,
        row.cryptoTxid,
        row.cryptoNetwork,
        row.status,
        row.isDemo,
        row.createdAt,
        row.updatedAt,
      ]
    );
    return row;
  }
  return withLocal((store) => {
    store.consultations.push({
      id: row.id,
      room_code: row.roomCode,
      client_user_id: row.clientUserId,
      client_name: row.clientName,
      client_email: row.clientEmail,
      client_phone: row.clientPhone,
      client_language: row.clientLanguage,
      service_id: row.serviceId,
      consultation_type: row.consultationType,
      scheduled_slot: row.scheduledSlot,
      amount: row.amount,
      currency: row.currency,
      payment_method: row.paymentMethod,
      payment_status: row.paymentStatus,
      payment_reference: row.paymentReference,
      receipt_note: row.receiptNote,
      crypto_txid: row.cryptoTxid,
      crypto_network: row.cryptoNetwork,
      status: row.status,
      is_demo: row.isDemo,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    });
    return row;
  });
}

async function listConsultations() {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM consultations ORDER BY created_at DESC");
    return result.rows.map(mapConsultation);
  }
  return readLocal()
    .consultations.map(mapConsultation)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function getConsultation(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM consultations WHERE id = $1", [id]);
    return mapConsultation(result.rows[0]);
  }
  return mapConsultation(readLocal().consultations.find((item) => item.id === id));
}

async function getConsultationByRoom(roomCode) {
  await init();
  const code = String(roomCode || "").trim().toUpperCase();
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM consultations WHERE room_code = $1", [code]);
    return mapConsultation(result.rows[0]);
  }
  return mapConsultation(readLocal().consultations.find((item) => item.room_code === code));
}

async function updateConsultation(id, patch) {
  await init();
  const current = await getConsultation(id);
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: nowIso() };
  if (mode === "postgres") {
    await pool.query(
      `UPDATE consultations SET
        client_name = $2, client_email = $3, client_phone = $4, client_language = $5,
        consultation_type = $6, scheduled_slot = $7, amount = $8, currency = $9,
        payment_method = $10, payment_status = $11, payment_reference = $12, receipt_note = $13,
        crypto_txid = $14, crypto_network = $15, status = $16, updated_at = $17
       WHERE id = $1`,
      [
        id,
        next.clientName,
        next.clientEmail,
        next.clientPhone,
        next.clientLanguage,
        next.consultationType,
        next.scheduledSlot,
        next.amount,
        next.currency,
        next.paymentMethod,
        next.paymentStatus,
        next.paymentReference,
        next.receiptNote,
        next.cryptoTxid,
        next.cryptoNetwork,
        next.status,
        next.updatedAt,
      ]
    );
    return next;
  }
  return withLocal((store) => {
    const idx = store.consultations.findIndex((item) => item.id === id);
    if (idx < 0) return null;
    store.consultations[idx] = {
      ...store.consultations[idx],
      client_name: next.clientName,
      client_email: next.clientEmail,
      client_phone: next.clientPhone,
      client_language: next.clientLanguage,
      consultation_type: next.consultationType,
      scheduled_slot: next.scheduledSlot,
      amount: next.amount,
      currency: next.currency,
      payment_method: next.paymentMethod,
      payment_status: next.paymentStatus,
      payment_reference: next.paymentReference,
      receipt_note: next.receiptNote,
      crypto_txid: next.cryptoTxid,
      crypto_network: next.cryptoNetwork,
      status: next.status,
      updated_at: next.updatedAt,
    };
    return next;
  });
}

async function addMessage(input) {
  await init();
  const row = {
    id: crypto.randomUUID(),
    consultationId: input.consultationId,
    senderRole: input.senderRole,
    originalLang: input.originalLang,
    originalText: input.originalText,
    translatedLang: input.translatedLang,
    translatedText: input.translatedText,
    kind: input.kind || "chat",
    createdAt: nowIso(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO messages (id, consultation_id, sender_role, original_lang, original_text, translated_lang, translated_text, kind, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        row.id,
        row.consultationId,
        row.senderRole,
        row.originalLang,
        row.originalText,
        row.translatedLang,
        row.translatedText,
        row.kind,
        row.createdAt,
      ]
    );
    return row;
  }
  return withLocal((store) => {
    store.messages.push({
      id: row.id,
      consultation_id: row.consultationId,
      sender_role: row.senderRole,
      original_lang: row.originalLang,
      original_text: row.originalText,
      translated_lang: row.translatedLang,
      translated_text: row.translatedText,
      kind: row.kind,
      created_at: row.createdAt,
    });
    return row;
  });
}

async function listMessages(consultationId) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM messages WHERE consultation_id = $1 ORDER BY created_at ASC",
      [consultationId]
    );
    return result.rows.map(mapMessage);
  }
  return readLocal()
    .messages.filter((item) => item.consultation_id === consultationId)
    .map(mapMessage);
}

module.exports = {
  DEFAULT_PROFILE,
  DEFAULT_PAYMENTS,
  DEFAULT_SERVICES,
  init,
  storageInfo,
  getMeta,
  setMeta,
  getProfile,
  saveProfile,
  getPayments,
  savePayments,
  publicPayments,
  listUsers,
  countUsers,
  findUserByEmail,
  findUserById,
  hasConsultant,
  createUser,
  publicUser,
  listServices: listServicesReady,
  getService,
  upsertService: upsertServiceReady,
  deleteService,
  roomCodeExists,
  createConsultation,
  listConsultations,
  getConsultation,
  getConsultationByRoom,
  updateConsultation,
  addMessage,
  listMessages,
};
