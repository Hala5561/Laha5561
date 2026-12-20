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
  return { app_meta: {}, users: [], cameras: [], events: [] };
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
      cameras: Array.isArray(parsed.cameras) ? parsed.cameras : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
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
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cameras (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      source_url TEXT,
      stream_token TEXT UNIQUE,
      motion_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      motion_sensitivity INTEGER NOT NULL DEFAULT 35,
      refresh_interval INTEGER NOT NULL DEFAULT 3,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      thumbnail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS cameras_user_id_idx ON cameras (user_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cameras_stream_token_idx ON cameras (stream_token)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS events_user_created_idx ON events (user_id, created_at DESC)`);
  await relaxCameraTypeConstraint();
  mode = "postgres";
}

async function relaxCameraTypeConstraint() {
  const result = await pool.query(`
    SELECT c.conname, pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'cameras'
      AND c.contype = 'c'
  `);
  for (const row of result.rows) {
    const def = String(row.def || "").toLowerCase();
    if (def.includes("type") && (def.includes("webrtc") || def.includes("hls") || def.includes("mjpeg") || def.includes("demo"))) {
      await pool.query(`ALTER TABLE cameras DROP CONSTRAINT IF EXISTS ${quoteIdent(row.conname)}`);
    }
  }
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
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
  })();
  return ready;
}

function storageInfo() {
  if (mode === "postgres") {
    return { storage: "PostgreSQL (persistent)", persistent: true };
  }
  return { storage: "Local (fallback)", persistent: false };
}

async function getMeta(key) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT value FROM app_meta WHERE key = $1", [key]);
    return result.rows[0]?.value || null;
  }
  return readLocal().app_meta[key] || null;
}

async function setMeta(key, value) {
  await init();
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO app_meta (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value]
    );
    return;
  }
  await withLocal((store) => {
    store.app_meta[key] = value;
  });
}

async function ensureSessionSecret() {
  const fromEnv = String(process.env.SESSION_SECRET || "").trim();
  if (fromEnv) return fromEnv;
  const existing = await getMeta("session_secret");
  if (existing) return existing;
  const secret = crypto.randomBytes(48).toString("hex");
  await setMeta("session_secret", secret);
  return secret;
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    createdAt: row.created_at || row.createdAt,
  };
}

function publicCamera(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    sourceUrl: row.source_url ?? row.sourceUrl ?? null,
    streamToken: row.stream_token ?? row.streamToken ?? null,
    motionEnabled: Boolean(row.motion_enabled ?? row.motionEnabled),
    motionSensitivity: Number(row.motion_sensitivity ?? row.motionSensitivity ?? 35),
    refreshInterval: Number(row.refresh_interval ?? row.refreshInterval ?? 3),
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt,
  };
}

function publicEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    cameraId: row.camera_id || row.cameraId,
    type: row.type,
    title: row.title,
    thumbnail: row.thumbnail || null,
    createdAt: row.created_at || row.createdAt,
  };
}

async function createUser({ id, username, passwordHash }) {
  await init();
  const createdAt = new Date().toISOString();
  if (mode === "postgres") {
    try {
      const result = await pool.query(
        `INSERT INTO users (id, username, password_hash, created_at)
         VALUES ($1, $2, $3, $4)
         RETURNING id, username, created_at`,
        [id, username, passwordHash, createdAt]
      );
      return publicUser(result.rows[0]);
    } catch (error) {
      if (error.code === "23505") {
        const dup = new Error("Bu kullanıcı adı zaten kayıtlı.");
        dup.code = "USERNAME_TAKEN";
        throw dup;
      }
      throw error;
    }
  }
  return withLocal((store) => {
    if (store.users.some((user) => user.username === username)) {
      const dup = new Error("Bu kullanıcı adı zaten kayıtlı.");
      dup.code = "USERNAME_TAKEN";
      throw dup;
    }
    const row = { id, username, password_hash: passwordHash, created_at: createdAt };
    store.users.push(row);
    return publicUser(row);
  });
}

async function findUserByUsername(username) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT id, username, password_hash, created_at FROM users WHERE username = $1",
      [username]
    );
    return result.rows[0] || null;
  }
  return readLocal().users.find((user) => user.username === username) || null;
}

async function findUserById(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT id, username, created_at FROM users WHERE id = $1",
      [id]
    );
    return result.rows[0] ? publicUser(result.rows[0]) : null;
  }
  const row = readLocal().users.find((user) => user.id === id);
  return row ? publicUser(row) : null;
}

async function listCameras(userId) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      `SELECT * FROM cameras WHERE user_id = $1 ORDER BY created_at ASC`,
      [userId]
    );
    return result.rows.map(publicCamera);
  }
  return readLocal()
    .cameras.filter((camera) => camera.user_id === userId)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .map(publicCamera);
}

async function getCameraForUser(userId, cameraId) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM cameras WHERE id = $1 AND user_id = $2",
      [cameraId, userId]
    );
    return result.rows[0] ? publicCamera(result.rows[0]) : null;
  }
  const row = readLocal().cameras.find(
    (camera) => camera.id === cameraId && camera.user_id === userId
  );
  return row ? publicCamera(row) : null;
}

async function getCameraByToken(token) {
  await init();
  if (!token) return null;
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM cameras WHERE stream_token = $1", [token]);
    return result.rows[0] || null;
  }
  return readLocal().cameras.find((camera) => camera.stream_token === token) || null;
}

async function countCameras(userId) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query("SELECT COUNT(*)::int AS n FROM cameras WHERE user_id = $1", [
      userId,
    ]);
    return result.rows[0].n;
  }
  return readLocal().cameras.filter((camera) => camera.user_id === userId).length;
}

async function createCamera(camera) {
  await init();
  const now = new Date().toISOString();
  const row = {
    id: camera.id,
    user_id: camera.userId,
    name: camera.name,
    type: camera.type,
    source_url: camera.sourceUrl || null,
    stream_token: camera.streamToken || null,
    motion_enabled: Boolean(camera.motionEnabled),
    motion_sensitivity: camera.motionSensitivity ?? 35,
    refresh_interval: camera.refreshInterval ?? 3,
    created_at: now,
    updated_at: now,
  };
  if (mode === "postgres") {
    const result = await pool.query(
      `INSERT INTO cameras (
         id, user_id, name, type, source_url, stream_token,
         motion_enabled, motion_sensitivity, refresh_interval, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        row.id,
        row.user_id,
        row.name,
        row.type,
        row.source_url,
        row.stream_token,
        row.motion_enabled,
        row.motion_sensitivity,
        row.refresh_interval,
        row.created_at,
        row.updated_at,
      ]
    );
    return publicCamera(result.rows[0]);
  }
  return withLocal((store) => {
    store.cameras.push(row);
    return publicCamera(row);
  });
}

async function updateCamera(userId, cameraId, patch) {
  await init();
  const current = await getCameraForUser(userId, cameraId);
  if (!current) return null;
  const next = {
    name: patch.name ?? current.name,
    sourceUrl: patch.sourceUrl !== undefined ? patch.sourceUrl : current.sourceUrl,
    motionEnabled: patch.motionEnabled !== undefined ? Boolean(patch.motionEnabled) : current.motionEnabled,
    motionSensitivity:
      patch.motionSensitivity !== undefined ? patch.motionSensitivity : current.motionSensitivity,
    refreshInterval:
      patch.refreshInterval !== undefined ? patch.refreshInterval : current.refreshInterval,
    streamToken: patch.streamToken !== undefined ? patch.streamToken : current.streamToken,
    updatedAt: new Date().toISOString(),
  };
  if (mode === "postgres") {
    const result = await pool.query(
      `UPDATE cameras SET
         name = $1,
         source_url = $2,
         motion_enabled = $3,
         motion_sensitivity = $4,
         refresh_interval = $5,
         stream_token = $6,
         updated_at = $7
       WHERE id = $8 AND user_id = $9
       RETURNING *`,
      [
        next.name,
        next.sourceUrl,
        next.motionEnabled,
        next.motionSensitivity,
        next.refreshInterval,
        next.streamToken,
        next.updatedAt,
        cameraId,
        userId,
      ]
    );
    return result.rows[0] ? publicCamera(result.rows[0]) : null;
  }
  return withLocal((store) => {
    const row = store.cameras.find((camera) => camera.id === cameraId && camera.user_id === userId);
    if (!row) return null;
    row.name = next.name;
    row.source_url = next.sourceUrl;
    row.motion_enabled = next.motionEnabled;
    row.motion_sensitivity = next.motionSensitivity;
    row.refresh_interval = next.refreshInterval;
    row.stream_token = next.streamToken;
    row.updated_at = next.updatedAt;
    return publicCamera(row);
  });
}

async function deleteCamera(userId, cameraId) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      "DELETE FROM cameras WHERE id = $1 AND user_id = $2 RETURNING id",
      [cameraId, userId]
    );
    return Boolean(result.rows[0]);
  }
  return withLocal((store) => {
    const before = store.cameras.length;
    store.cameras = store.cameras.filter(
      (camera) => !(camera.id === cameraId && camera.user_id === userId)
    );
    store.events = store.events.filter(
      (event) => !(event.camera_id === cameraId && event.user_id === userId)
    );
    return store.cameras.length < before;
  });
}

async function listEvents(userId, limit = 80) {
  await init();
  const cap = Math.max(1, Math.min(200, Number(limit) || 80));
  if (mode === "postgres") {
    const result = await pool.query(
      `SELECT * FROM events WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [userId, cap]
    );
    return result.rows.map(publicEvent);
  }
  return readLocal()
    .events.filter((event) => event.user_id === userId)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, cap)
    .map(publicEvent);
}

async function createEvent(event) {
  await init();
  const row = {
    id: event.id,
    user_id: event.userId,
    camera_id: event.cameraId,
    type: event.type,
    title: event.title,
    thumbnail: event.thumbnail || null,
    created_at: event.createdAt || new Date().toISOString(),
  };
  if (mode === "postgres") {
    const result = await pool.query(
      `INSERT INTO events (id, user_id, camera_id, type, title, thumbnail, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [row.id, row.user_id, row.camera_id, row.type, row.title, row.thumbnail, row.created_at]
    );
    return publicEvent(result.rows[0]);
  }
  return withLocal((store) => {
    store.events.push(row);
    if (store.events.length > 500) {
      store.events = store.events
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, 400);
    }
    return publicEvent(row);
  });
}

async function close() {
  if (pool) {
    await pool.end();
    pool = null;
  }
  ready = null;
  mode = "local";
}

module.exports = {
  init,
  close,
  storageInfo,
  getMeta,
  setMeta,
  ensureSessionSecret,
  createUser,
  findUserByUsername,
  findUserById,
  listCameras,
  getCameraForUser,
  getCameraByToken,
  countCameras,
  createCamera,
  updateCamera,
  deleteCamera,
  listEvents,
  createEvent,
};
