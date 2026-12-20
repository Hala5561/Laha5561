"use strict";

const { parentPort, workerData } = require("worker_threads");
const { Client, types } = require("pg");

types.setTypeParser(20, (val) => {
  const n = Number(val);
  return Number.isSafeInteger(n) ? n : val;
});
types.setTypeParser(21, (val) => Number(val));
types.setTypeParser(23, (val) => Number(val));

function serializeValue(value) {
  if (Buffer.isBuffer(value)) {
    return { __bytea: true, data: value.toString("base64") };
  }
  if (value instanceof Date) return value.toISOString();
  return value;
}

function serializeRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = serializeValue(value);
  }
  return out;
}

function reviveParams(params) {
  if (!Array.isArray(params)) return [];
  return params.map((value) => {
    if (value && typeof value === "object" && value.__bytea && typeof value.data === "string") {
      return Buffer.from(value.data, "base64");
    }
    return value === undefined ? null : value;
  });
}

const pending = [];
let client = null;
let connectError = null;
let connecting = true;

function reply(msg, payload) {
  if (msg.port) msg.port.postMessage(payload);
  else parentPort.postMessage(payload);
  if (msg.lock) {
    const view = new Int32Array(msg.lock);
    Atomics.store(view, 0, 1);
    Atomics.notify(view, 0);
  }
}

async function handle(msg) {
  if (connectError) {
    reply(msg, { id: msg.id, ok: false, error: connectError, code: "ECONNREFUSED" });
    return;
  }
  try {
    const result = await client.query(msg.sql, reviveParams(msg.params));
    reply(msg, {
      id: msg.id,
      ok: true,
      rowCount: result.rowCount || 0,
      rows: (result.rows || []).map(serializeRow),
      command: result.command,
    });
  } catch (err) {
    reply(msg, {
      id: msg.id,
      ok: false,
      error: err.message || String(err),
      code: err.code || null,
    });
  }
}

parentPort.on("message", (msg) => {
  if (connecting) {
    pending.push(msg);
    return;
  }
  handle(msg);
});

(async () => {
  try {
    client = new Client({
      connectionString: workerData.connectionString,
      ssl: workerData.ssl,
    });
    await client.connect();
  } catch (err) {
    connectError = err.message || String(err);
  } finally {
    connecting = false;
    while (pending.length) {
      const msg = pending.shift();
      await handle(msg);
    }
  }
})();
