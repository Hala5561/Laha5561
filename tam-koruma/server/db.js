"use strict";

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const JSON_PATH = path.join(DATA_DIR, "scans.json");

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

function readLocal() {
  ensureDataDir();
  if (!fs.existsSync(JSON_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(rows) {
  ensureDataDir();
  const tmp = `${JSON_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rows, null, 2));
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
    CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      verdict TEXT,
      risk_score INTEGER NOT NULL DEFAULT 0,
      title TEXT,
      summary JSONB NOT NULL DEFAULT '{}'::jsonb,
      details JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS scans_created_at_idx ON scans (created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS scans_type_idx ON scans (type)`);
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
      if (!fs.existsSync(JSON_PATH)) writeLocal([]);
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

function normalizeRow(row) {
  return {
    id: row.id,
    type: row.type,
    createdAt: row.created_at || row.createdAt,
    verdict: row.verdict,
    riskScore: Number(row.risk_score ?? row.riskScore ?? 0),
    title: row.title,
    summary: typeof row.summary === "string" ? JSON.parse(row.summary) : row.summary || {},
    details: typeof row.details === "string" ? JSON.parse(row.details) : row.details || {},
  };
}

async function insertScan(scan) {
  await init();
  const row = {
    id: scan.id,
    type: scan.type,
    created_at: scan.createdAt || new Date().toISOString(),
    verdict: scan.verdict || null,
    risk_score: Number(scan.riskScore || 0),
    title: scan.title || "",
    summary: scan.summary || {},
    details: scan.details || {},
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO scans (id, type, created_at, verdict, risk_score, title, summary, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [
        row.id,
        row.type,
        row.created_at,
        row.verdict,
        row.risk_score,
        row.title,
        JSON.stringify(row.summary),
        JSON.stringify(row.details),
      ]
    );
  } else {
    const rows = readLocal();
    rows.unshift(row);
    writeLocal(rows.slice(0, 2000));
  }
  return normalizeRow(row);
}

async function listScans({ type, limit = 200 } = {}) {
  await init();
  const cap = Math.min(Math.max(Number(limit) || 200, 1), 500);
  if (mode === "postgres") {
    const params = [];
    let sql = `SELECT id, type, created_at, verdict, risk_score, title, summary, details FROM scans`;
    if (type) {
      params.push(type);
      sql += ` WHERE type = $1`;
    }
    params.push(cap);
    sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;
    const result = await pool.query(sql, params);
    return result.rows.map(normalizeRow);
  }
  let rows = readLocal();
  if (type) rows = rows.filter((row) => row.type === type);
  return rows.slice(0, cap).map(normalizeRow);
}

async function deleteScan(id) {
  await init();
  if (mode === "postgres") {
    const result = await pool.query(`DELETE FROM scans WHERE id = $1`, [id]);
    return result.rowCount > 0;
  }
  const rows = readLocal();
  const next = rows.filter((row) => row.id !== id);
  if (next.length === rows.length) return false;
  writeLocal(next);
  return true;
}

async function stats() {
  const rows = await listScans({ limit: 500 });
  const total = rows.length;
  const threats = rows.filter((row) =>
    ["Tehlikeli", "Şüpheli"].includes(row.verdict)
  ).length;
  const dangerous = rows.filter((row) => row.verdict === "Tehlikeli").length;
  const clean = rows.filter((row) =>
    ["Temiz", "Güvenli Görünüyor"].includes(row.verdict)
  ).length;
  const avgRisk =
    total === 0 ? 0 : Math.round(rows.reduce((sum, row) => sum + Number(row.riskScore || 0), 0) / total);
  const securityScore = Math.max(0, Math.min(100, 100 - avgRisk));
  return { total, threats, dangerous, clean, avgRisk, securityScore };
}

async function close() {
  if (pool) {
    await pool.end();
    pool = null;
  }
  ready = null;
}

module.exports = {
  init,
  storageInfo,
  insertScan,
  listScans,
  deleteScan,
  stats,
  close,
};
