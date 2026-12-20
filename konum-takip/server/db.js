"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { hydrateDeviceIdentifiers, deviceMatchesQuery, searchKeys } = require("./normalize");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const JSON_PATH = path.join(DATA_DIR, "store.json");
const LOCATION_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_LOCATIONS_PER_DEVICE = 8000;

let pool = null;
let mode = "local";
let ready = null;
let memory = null;
let writeQueue = Promise.resolve();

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

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return crypto.randomUUID();
}

function newShareToken() {
  return crypto.randomBytes(24).toString("base64url");
}

function emptyStore() {
  return {
    meta: {},
    users: [],
    devices: [],
    locations: [],
    geofences: [],
    alerts: [],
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
      meta: parsed.meta && typeof parsed.meta === "object" ? parsed.meta : {},
      users: Array.isArray(parsed.users) ? parsed.users : [],
      devices: Array.isArray(parsed.devices) ? parsed.devices : [],
      locations: Array.isArray(parsed.locations) ? parsed.locations : [],
      geofences: Array.isArray(parsed.geofences) ? parsed.geofences : [],
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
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

function enqueueWrite(mutator) {
  const run = writeQueue.then(() => {
    const result = mutator(memory);
    writeLocal(memory);
    return result;
  });
  writeQueue = run.catch(() => {});
  return run;
}

function pruneLocations(store, deviceId) {
  const cutoff = Date.now() - LOCATION_RETENTION_MS;
  store.locations = store.locations.filter((row) => {
    if (row.device_id !== deviceId) return true;
    return new Date(row.recorded_at).getTime() >= cutoff;
  });
  const mine = store.locations
    .filter((row) => row.device_id === deviceId)
    .sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));
  if (mine.length > MAX_LOCATIONS_PER_DEVICE) {
    const drop = new Set(mine.slice(0, mine.length - MAX_LOCATIONS_PER_DEVICE).map((row) => row.id));
    store.locations = store.locations.filter((row) => !drop.has(row.id));
  }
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
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      plate TEXT,
      speed_limit DOUBLE PRECISION,
      share_token TEXT UNIQUE NOT NULL,
      last_lat DOUBLE PRECISION,
      last_lng DOUBLE PRECISION,
      last_speed DOUBLE PRECISION,
      last_battery DOUBLE PRECISION,
      last_accuracy DOUBLE PRECISION,
      last_heading DOUBLE PRECISION,
      last_seen TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      speed DOUBLE PRECISION,
      battery DOUBLE PRECISION,
      accuracy DOUBLE PRECISION,
      heading DOUBLE PRECISION,
      altitude DOUBLE PRECISION,
      source TEXT,
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS geofences (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT REFERENCES devices(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      radius_m DOUBLE PRECISION NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
      geofence_id TEXT REFERENCES geofences(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      lat DOUBLE PRECISION,
      lng DOUBLE PRECISION,
      speed DOUBLE PRECISION,
      read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS plate_number TEXT`);
  await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS phone_number TEXT`);
  await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS plate_normalized TEXT`);
  await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS phone_normalized TEXT`);
  await pool.query(
    `UPDATE devices
     SET plate_number = plate
     WHERE (plate_number IS NULL OR plate_number = '')
       AND plate IS NOT NULL
       AND plate <> ''`
  );
  await pool.query(`CREATE INDEX IF NOT EXISTS devices_user_id_idx ON devices (user_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS devices_share_token_idx ON devices (share_token)`);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS devices_user_plate_norm_idx ON devices (user_id, plate_normalized)`
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS devices_user_phone_norm_idx ON devices (user_id, phone_normalized)`
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS locations_device_recorded_idx ON locations (device_id, recorded_at DESC)`
  );
  await pool.query(`CREATE INDEX IF NOT EXISTS geofences_user_id_idx ON geofences (user_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS alerts_user_created_idx ON alerts (user_id, created_at DESC)`);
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
      memory = readLocal();
      memory.devices = memory.devices.map((row) => hydrateDeviceIdentifiers({ ...row }));
      writeLocal(memory);
      mode = "local";
    }
    await backfillDeviceIdentifiers();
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
  if (mode === "postgres") {
    const result = await pool.query("SELECT value FROM app_meta WHERE key = $1", [key]);
    return result.rows[0] ? result.rows[0].value : null;
  }
  return memory.meta[key] || null;
}

async function setMeta(key, value) {
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO app_meta (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, String(value)]
    );
    return;
  }
  await enqueueWrite((store) => {
    store.meta[key] = String(value);
  });
}

async function createUser({ username, password_hash }) {
  const user = {
    id: newId(),
    username,
    password_hash,
    created_at: nowIso(),
  };
  if (mode === "postgres") {
    try {
      await pool.query(
        "INSERT INTO users (id, username, password_hash, created_at) VALUES ($1, $2, $3, $4)",
        [user.id, user.username, user.password_hash, user.created_at]
      );
    } catch (error) {
      if (error.code === "23505") {
        const dup = new Error("Bu kullanıcı adı zaten alınmış.");
        dup.code = "USERNAME_TAKEN";
        throw dup;
      }
      throw error;
    }
    return user;
  }
  return enqueueWrite((store) => {
    if (store.users.some((row) => row.username === username)) {
      const dup = new Error("Bu kullanıcı adı zaten alınmış.");
      dup.code = "USERNAME_TAKEN";
      throw dup;
    }
    store.users.push(user);
    return user;
  });
}

async function findUserByUsername(username) {
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM users WHERE username = $1", [username]);
    return result.rows[0] || null;
  }
  return memory.users.find((row) => row.username === username) || null;
}

async function findUserById(id) {
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return result.rows[0] || null;
  }
  return memory.users.find((row) => row.id === id) || null;
}

function cloneDevice(row) {
  return row ? hydrateDeviceIdentifiers({ ...row }) : null;
}

function identifierConflict(kind) {
  const error = new Error(
    kind === "plate"
      ? "Bu plaka zaten kayıtlı bir araçta kullanılıyor."
      : "Bu telefon numarası zaten kayıtlı bir cihazda kullanılıyor."
  );
  error.code = kind === "plate" ? "PLATE_TAKEN" : "PHONE_TAKEN";
  return error;
}

async function backfillDeviceIdentifiers() {
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM devices");
    for (const row of result.rows) {
      const next = hydrateDeviceIdentifiers({ ...row });
      if (
        next.plate_number !== row.plate_number ||
        next.plate !== row.plate ||
        next.plate_normalized !== row.plate_normalized ||
        next.phone_number !== row.phone_number ||
        next.phone_normalized !== row.phone_normalized
      ) {
        await pool.query(
          `UPDATE devices
           SET plate = $1, plate_number = $2, plate_normalized = $3,
               phone_number = $4, phone_normalized = $5
           WHERE id = $6`,
          [
            next.plate,
            next.plate_number,
            next.plate_normalized,
            next.phone_number,
            next.phone_normalized,
            next.id,
          ]
        );
      }
    }
    return;
  }
  await enqueueWrite((store) => {
    store.devices = store.devices.map((row) => hydrateDeviceIdentifiers({ ...row }));
  });
}

async function findDeviceByNormalizedPlate(userId, compact) {
  if (!compact) return null;
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM devices WHERE user_id = $1 AND plate_normalized = $2 LIMIT 1",
      [userId, compact]
    );
    return cloneDevice(result.rows[0]);
  }
  return cloneDevice(
    memory.devices.find((row) => row.user_id === userId && row.plate_normalized === compact)
  );
}

async function findDeviceByNormalizedPhone(userId, national) {
  if (!national) return null;
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM devices WHERE user_id = $1 AND phone_normalized = $2 LIMIT 1",
      [userId, national]
    );
    return cloneDevice(result.rows[0]);
  }
  return cloneDevice(
    memory.devices.find((row) => row.user_id === userId && row.phone_normalized === national)
  );
}

async function lookupDevices(userId, query) {
  const keys = searchKeys(query);
  if (!keys.raw) return [];
  const devices = await listDevices(userId);
  return devices.filter((device) => deviceMatchesQuery(device, keys));
}

async function listDevices(userId) {
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM devices WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return result.rows.map(cloneDevice);
  }
  return memory.devices
    .filter((row) => row.user_id === userId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .map(cloneDevice);
}

async function getDevice(userId, id) {
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM devices WHERE id = $1 AND user_id = $2", [id, userId]);
    return cloneDevice(result.rows[0]);
  }
  const row = memory.devices.find((item) => item.id === id && item.user_id === userId);
  return cloneDevice(row);
}

async function findDeviceByToken(token) {
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM devices WHERE share_token = $1", [token]);
    return cloneDevice(result.rows[0]);
  }
  return cloneDevice(memory.devices.find((row) => row.share_token === token));
}

async function createDevice(userId, input) {
  const identifiers = hydrateDeviceIdentifiers({
    plate: input.plate_number || input.plate || null,
    plate_number: input.plate_number || input.plate || null,
    phone_number: input.phone_number || null,
  });
  if (identifiers.plate_normalized) {
    const existing = await findDeviceByNormalizedPlate(userId, identifiers.plate_normalized);
    if (existing) throw identifierConflict("plate");
  }
  if (identifiers.phone_normalized) {
    const existing = await findDeviceByNormalizedPhone(userId, identifiers.phone_normalized);
    if (existing) throw identifierConflict("phone");
  }
  const device = {
    id: newId(),
    user_id: userId,
    name: input.name,
    type: input.type,
    plate: identifiers.plate,
    plate_number: identifiers.plate_number,
    plate_normalized: identifiers.plate_normalized,
    phone_number: identifiers.phone_number,
    phone_normalized: identifiers.phone_normalized,
    speed_limit: input.speed_limit == null ? null : Number(input.speed_limit),
    share_token: newShareToken(),
    last_lat: null,
    last_lng: null,
    last_speed: null,
    last_battery: null,
    last_accuracy: null,
    last_heading: null,
    last_seen: null,
    created_at: nowIso(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO devices (
        id, user_id, name, type, plate, plate_number, plate_normalized,
        phone_number, phone_normalized, speed_limit, share_token, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        device.id,
        device.user_id,
        device.name,
        device.type,
        device.plate,
        device.plate_number,
        device.plate_normalized,
        device.phone_number,
        device.phone_normalized,
        device.speed_limit,
        device.share_token,
        device.created_at,
      ]
    );
    return cloneDevice(device);
  }
  return enqueueWrite((store) => {
    store.devices.push(device);
    return cloneDevice(device);
  });
}

async function updateDevice(userId, id, patch) {
  const current = await getDevice(userId, id);
  if (!current) return null;
  const plateProvided = patch.plate_number !== undefined || patch.plate !== undefined;
  const nextPlate = plateProvided
    ? patch.plate_number !== undefined
      ? patch.plate_number
      : patch.plate
    : current.plate_number || current.plate;
  const nextPhone = patch.phone_number !== undefined ? patch.phone_number : current.phone_number;
  const identifiers = hydrateDeviceIdentifiers({
    plate: nextPlate,
    plate_number: nextPlate,
    phone_number: nextPhone,
  });
  if (identifiers.plate_normalized) {
    const existing = await findDeviceByNormalizedPlate(userId, identifiers.plate_normalized);
    if (existing && existing.id !== id) throw identifierConflict("plate");
  }
  if (identifiers.phone_normalized) {
    const existing = await findDeviceByNormalizedPhone(userId, identifiers.phone_normalized);
    if (existing && existing.id !== id) throw identifierConflict("phone");
  }
  const next = {
    ...current,
    name: patch.name != null ? patch.name : current.name,
    type: patch.type != null ? patch.type : current.type,
    plate: identifiers.plate,
    plate_number: identifiers.plate_number,
    plate_normalized: identifiers.plate_normalized,
    phone_number: identifiers.phone_number,
    phone_normalized: identifiers.phone_normalized,
    speed_limit: patch.speed_limit !== undefined ? patch.speed_limit : current.speed_limit,
  };
  if (mode === "postgres") {
    const result = await pool.query(
      `UPDATE devices SET name = $1, type = $2, plate = $3, plate_number = $4,
         plate_normalized = $5, phone_number = $6, phone_normalized = $7, speed_limit = $8
       WHERE id = $9 AND user_id = $10 RETURNING *`,
      [
        next.name,
        next.type,
        next.plate,
        next.plate_number,
        next.plate_normalized,
        next.phone_number,
        next.phone_normalized,
        next.speed_limit,
        id,
        userId,
      ]
    );
    return cloneDevice(result.rows[0]);
  }
  return enqueueWrite((store) => {
    const row = store.devices.find((item) => item.id === id && item.user_id === userId);
    if (!row) return null;
    row.name = next.name;
    row.type = next.type;
    row.plate = next.plate;
    row.plate_number = next.plate_number;
    row.plate_normalized = next.plate_normalized;
    row.phone_number = next.phone_number;
    row.phone_normalized = next.phone_normalized;
    row.speed_limit = next.speed_limit;
    return cloneDevice(row);
  });
}

async function deleteDevice(userId, id) {
  if (mode === "postgres") {
    const result = await pool.query("DELETE FROM devices WHERE id = $1 AND user_id = $2 RETURNING id", [
      id,
      userId,
    ]);
    return Boolean(result.rows[0]);
  }
  return enqueueWrite((store) => {
    const before = store.devices.length;
    store.devices = store.devices.filter((row) => !(row.id === id && row.user_id === userId));
    if (store.devices.length === before) return false;
    store.locations = store.locations.filter((row) => row.device_id !== id);
    store.geofences = store.geofences.filter((row) => row.device_id !== id);
    store.alerts = store.alerts.map((row) =>
      row.device_id === id ? { ...row, device_id: null } : row
    );
    return true;
  });
}

async function rotateShareToken(userId, id) {
  const token = newShareToken();
  if (mode === "postgres") {
    const result = await pool.query(
      "UPDATE devices SET share_token = $1 WHERE id = $2 AND user_id = $3 RETURNING *",
      [token, id, userId]
    );
    return cloneDevice(result.rows[0]);
  }
  return enqueueWrite((store) => {
    const row = store.devices.find((item) => item.id === id && item.user_id === userId);
    if (!row) return null;
    row.share_token = token;
    return cloneDevice(row);
  });
}

async function lastLocation(deviceId) {
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM locations WHERE device_id = $1 ORDER BY recorded_at DESC LIMIT 1",
      [deviceId]
    );
    return result.rows[0] || null;
  }
  const rows = memory.locations
    .filter((row) => row.device_id === deviceId)
    .sort((a, b) => new Date(b.recorded_at) - new Date(a.recorded_at));
  return rows[0] ? { ...rows[0] } : null;
}

async function addLocation(device, point) {
  const location = {
    id: newId(),
    device_id: device.id,
    lat: point.lat,
    lng: point.lng,
    speed: point.speed,
    battery: point.battery,
    accuracy: point.accuracy,
    heading: point.heading,
    altitude: point.altitude,
    source: point.source,
    recorded_at: point.recorded_at || nowIso(),
  };
  if (mode === "postgres") {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO locations (
          id, device_id, lat, lng, speed, battery, accuracy, heading, altitude, source, recorded_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          location.id,
          location.device_id,
          location.lat,
          location.lng,
          location.speed,
          location.battery,
          location.accuracy,
          location.heading,
          location.altitude,
          location.source,
          location.recorded_at,
        ]
      );
      await client.query(
        `UPDATE devices SET
          last_lat = $1, last_lng = $2, last_speed = $3, last_battery = $4,
          last_accuracy = $5, last_heading = $6, last_seen = $7
         WHERE id = $8`,
        [
          location.lat,
          location.lng,
          location.speed,
          location.battery,
          location.accuracy,
          location.heading,
          location.recorded_at,
          device.id,
        ]
      );
      await client.query(
        `DELETE FROM locations WHERE device_id = $1 AND recorded_at < NOW() - INTERVAL '14 days'`,
        [device.id]
      );
      await client.query(
        `DELETE FROM locations WHERE id IN (
           SELECT id FROM locations WHERE device_id = $1
           ORDER BY recorded_at DESC OFFSET $2
         )`,
        [device.id, MAX_LOCATIONS_PER_DEVICE]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return location;
  }
  return enqueueWrite((store) => {
    store.locations.push(location);
    const row = store.devices.find((item) => item.id === device.id);
    if (row) {
      row.last_lat = location.lat;
      row.last_lng = location.lng;
      row.last_speed = location.speed;
      row.last_battery = location.battery;
      row.last_accuracy = location.accuracy;
      row.last_heading = location.heading;
      row.last_seen = location.recorded_at;
    }
    pruneLocations(store, device.id);
    return { ...location };
  });
}

async function listHistory(deviceId, hours) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  if (mode === "postgres") {
    const result = await pool.query(
      `SELECT * FROM locations
       WHERE device_id = $1 AND recorded_at >= $2
       ORDER BY recorded_at ASC`,
      [deviceId, since]
    );
    return result.rows;
  }
  return memory.locations
    .filter((row) => row.device_id === deviceId && new Date(row.recorded_at) >= new Date(since))
    .sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at))
    .map((row) => ({ ...row }));
}

async function listGeofences(userId) {
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT * FROM geofences WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return result.rows;
  }
  return memory.geofences
    .filter((row) => row.user_id === userId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .map((row) => ({ ...row }));
}

async function getGeofence(userId, id) {
  if (mode === "postgres") {
    const result = await pool.query("SELECT * FROM geofences WHERE id = $1 AND user_id = $2", [id, userId]);
    return result.rows[0] || null;
  }
  const row = memory.geofences.find((item) => item.id === id && item.user_id === userId);
  return row ? { ...row } : null;
}

async function createGeofence(userId, input) {
  const fence = {
    id: newId(),
    user_id: userId,
    device_id: input.device_id || null,
    name: input.name,
    lat: input.lat,
    lng: input.lng,
    radius_m: input.radius_m,
    created_at: nowIso(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO geofences (id, user_id, device_id, name, lat, lng, radius_m, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [fence.id, fence.user_id, fence.device_id, fence.name, fence.lat, fence.lng, fence.radius_m, fence.created_at]
    );
    return fence;
  }
  return enqueueWrite((store) => {
    store.geofences.push(fence);
    return { ...fence };
  });
}

async function updateGeofence(userId, id, patch) {
  const current = await getGeofence(userId, id);
  if (!current) return null;
  const next = {
    ...current,
    name: patch.name != null ? patch.name : current.name,
    lat: patch.lat != null ? patch.lat : current.lat,
    lng: patch.lng != null ? patch.lng : current.lng,
    radius_m: patch.radius_m != null ? patch.radius_m : current.radius_m,
    device_id: patch.device_id !== undefined ? patch.device_id : current.device_id,
  };
  if (mode === "postgres") {
    const result = await pool.query(
      `UPDATE geofences SET name = $1, lat = $2, lng = $3, radius_m = $4, device_id = $5
       WHERE id = $6 AND user_id = $7 RETURNING *`,
      [next.name, next.lat, next.lng, next.radius_m, next.device_id, id, userId]
    );
    return result.rows[0] || null;
  }
  return enqueueWrite((store) => {
    const row = store.geofences.find((item) => item.id === id && item.user_id === userId);
    if (!row) return null;
    Object.assign(row, {
      name: next.name,
      lat: next.lat,
      lng: next.lng,
      radius_m: next.radius_m,
      device_id: next.device_id,
    });
    return { ...row };
  });
}

async function deleteGeofence(userId, id) {
  if (mode === "postgres") {
    const result = await pool.query("DELETE FROM geofences WHERE id = $1 AND user_id = $2 RETURNING id", [
      id,
      userId,
    ]);
    return Boolean(result.rows[0]);
  }
  return enqueueWrite((store) => {
    const before = store.geofences.length;
    store.geofences = store.geofences.filter((row) => !(row.id === id && row.user_id === userId));
    return store.geofences.length !== before;
  });
}

async function createAlert(input) {
  const alert = {
    id: newId(),
    user_id: input.user_id,
    device_id: input.device_id || null,
    geofence_id: input.geofence_id || null,
    type: input.type,
    message: input.message,
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    speed: input.speed ?? null,
    read: false,
    created_at: nowIso(),
  };
  if (mode === "postgres") {
    await pool.query(
      `INSERT INTO alerts (
        id, user_id, device_id, geofence_id, type, message, lat, lng, speed, read, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,FALSE,$10)`,
      [
        alert.id,
        alert.user_id,
        alert.device_id,
        alert.geofence_id,
        alert.type,
        alert.message,
        alert.lat,
        alert.lng,
        alert.speed,
        alert.created_at,
      ]
    );
    return alert;
  }
  return enqueueWrite((store) => {
    store.alerts.push(alert);
    return { ...alert };
  });
}

async function listAlerts(userId, { unreadOnly = false } = {}) {
  if (mode === "postgres") {
    const result = unreadOnly
      ? await pool.query(
          "SELECT * FROM alerts WHERE user_id = $1 AND read = FALSE ORDER BY created_at DESC LIMIT 200",
          [userId]
        )
      : await pool.query("SELECT * FROM alerts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200", [
          userId,
        ]);
    return result.rows;
  }
  return memory.alerts
    .filter((row) => row.user_id === userId && (!unreadOnly || !row.read))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 200)
    .map((row) => ({ ...row }));
}

async function unreadAlertCount(userId) {
  if (mode === "postgres") {
    const result = await pool.query(
      "SELECT COUNT(*)::int AS count FROM alerts WHERE user_id = $1 AND read = FALSE",
      [userId]
    );
    return result.rows[0].count;
  }
  return memory.alerts.filter((row) => row.user_id === userId && !row.read).length;
}

async function markAlertRead(userId, id) {
  if (mode === "postgres") {
    const result = await pool.query(
      "UPDATE alerts SET read = TRUE WHERE id = $1 AND user_id = $2 RETURNING *",
      [id, userId]
    );
    return result.rows[0] || null;
  }
  return enqueueWrite((store) => {
    const row = store.alerts.find((item) => item.id === id && item.user_id === userId);
    if (!row) return null;
    row.read = true;
    return { ...row };
  });
}

async function markAllAlertsRead(userId) {
  if (mode === "postgres") {
    await pool.query("UPDATE alerts SET read = TRUE WHERE user_id = $1 AND read = FALSE", [userId]);
    return;
  }
  await enqueueWrite((store) => {
    store.alerts.forEach((row) => {
      if (row.user_id === userId) row.read = true;
    });
  });
}

async function recentSpeedAlert(deviceId, withinMs) {
  const since = new Date(Date.now() - withinMs).toISOString();
  if (mode === "postgres") {
    const result = await pool.query(
      `SELECT id FROM alerts
       WHERE device_id = $1 AND type = 'speed' AND created_at >= $2
       LIMIT 1`,
      [deviceId, since]
    );
    return Boolean(result.rows[0]);
  }
  return memory.alerts.some(
    (row) => row.device_id === deviceId && row.type === "speed" && new Date(row.created_at) >= new Date(since)
  );
}

module.exports = {
  init,
  storageInfo,
  getMeta,
  setMeta,
  createUser,
  findUserByUsername,
  findUserById,
  listDevices,
  getDevice,
  findDeviceByToken,
  findDeviceByNormalizedPlate,
  findDeviceByNormalizedPhone,
  lookupDevices,
  createDevice,
  updateDevice,
  deleteDevice,
  rotateShareToken,
  lastLocation,
  addLocation,
  listHistory,
  listGeofences,
  getGeofence,
  createGeofence,
  updateGeofence,
  deleteGeofence,
  createAlert,
  listAlerts,
  unreadAlertCount,
  markAlertRead,
  markAllAlertsRead,
  recentSpeedAlert,
};
