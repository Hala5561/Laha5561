"use strict";

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const JSON_PATH = path.join(DATA_DIR, "store.json");

let pool = null;
let mode = "local";
let ready = null;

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

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function emptyStore() {
  return { presets: [], conversions: [] };
}

function readLocal() {
  ensureDataDir();
  if (!fs.existsSync(JSON_PATH)) return emptyStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
    return {
      presets: Array.isArray(parsed.presets) ? parsed.presets : [],
      conversions: Array.isArray(parsed.conversions) ? parsed.conversions : [],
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

async function initPostgres(connectionString) {
  pool = new Pool({
    connectionString,
    ssl: sslConfig(connectionString),
    max: 8,
    idleTimeoutMillis: 10_000,
  });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS presets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      style TEXT NOT NULL,
      settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS conversions (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      style TEXT NOT NULL,
      duration DOUBLE PRECISION,
      width INTEGER,
      height INTEGER,
      settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      thumbnail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS presets_created_at_idx ON presets (created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS conversions_created_at_idx ON conversions (created_at DESC)`);
  mode = "postgres";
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

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

function normalizePreset(row) {
  return {
    id: row.id,
    name: row.name,
    style: row.style,
    settings: parseJson(row.settings, {}),
    createdAt: row.created_at || row.createdAt,
  };
}

function normalizeConversion(row) {
  return {
    id: row.id,
    filename: row.filename,
    style: row.style,
    duration: row.duration == null ? null : Number(row.duration),
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    settings: parseJson(row.settings, {}),
    thumbnail: row.thumbnail || null,
    createdAt: row.created_at || row.createdAt,
  };
}

async function listPresets() {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      `SELECT id, name, style, settings, created_at FROM presets ORDER BY created_at DESC LIMIT 200`
    );
    return result.rows.map(normalizePreset);
  }
  return readLocal().presets.slice(0, 200).map(normalizePreset);
}

async function insertPreset(preset) {
  await init();
  const row = {
    id: preset.id,
    name: preset.name,
    style: preset.style,
    settings: preset.settings || {},
    created_at: preset.createdAt || new Date().toISOString(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO presets (id, name, style, settings, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [row.id, row.name, row.style, JSON.stringify(row.settings), row.created_at]
    );
  } else {
    const store = readLocal();
    store.presets.unshift(row);
    store.presets = store.presets.slice(0, 200);
    writeLocal(store);
  }
  return normalizePreset(row);
}

async function deletePreset(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(`DELETE FROM presets WHERE id = $1`, [id]);
    return result.rowCount > 0;
  }
  const store = readLocal();
  const next = store.presets.filter((row) => row.id !== id);
  if (next.length === store.presets.length) return false;
  store.presets = next;
  writeLocal(store);
  return true;
}

async function listConversions() {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(
      `SELECT id, filename, style, duration, width, height, settings, thumbnail, created_at
       FROM conversions ORDER BY created_at DESC LIMIT 200`
    );
    return result.rows.map(normalizeConversion);
  }
  return readLocal().conversions.slice(0, 200).map(normalizeConversion);
}

async function insertConversion(item) {
  await init();
  const row = {
    id: item.id,
    filename: item.filename,
    style: item.style,
    duration: item.duration == null ? null : Number(item.duration),
    width: item.width == null ? null : Number(item.width),
    height: item.height == null ? null : Number(item.height),
    settings: item.settings || {},
    thumbnail: item.thumbnail || null,
    created_at: item.createdAt || new Date().toISOString(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO conversions
        (id, filename, style, duration, width, height, settings, thumbnail, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [
        row.id,
        row.filename,
        row.style,
        row.duration,
        row.width,
        row.height,
        JSON.stringify(row.settings),
        row.thumbnail,
        row.created_at,
      ]
    );
  } else {
    const store = readLocal();
    store.conversions.unshift(row);
    store.conversions = store.conversions.slice(0, 200);
    writeLocal(store);
  }
  return normalizeConversion(row);
}

async function deleteConversion(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(`DELETE FROM conversions WHERE id = $1`, [id]);
    return result.rowCount > 0;
  }
  const store = readLocal();
  const next = store.conversions.filter((row) => row.id !== id);
  if (next.length === store.conversions.length) return false;
  store.conversions = next;
  writeLocal(store);
  return true;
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
  storageInfo,
  listPresets,
  insertPreset,
  deletePreset,
  listConversions,
  insertConversion,
  deleteConversion,
  close,
};
