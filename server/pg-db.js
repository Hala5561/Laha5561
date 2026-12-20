"use strict";

const path = require("path");
const { Worker, MessageChannel, receiveMessageOnPort } = require("worker_threads");

function parseDatabaseUrl(connectionString) {
  try {
    return new URL(connectionString);
  } catch {
    return null;
  }
}

function sslConfig(connectionString) {
  const mode = String(process.env.PGSSLMODE || "").trim().toLowerCase();
  if (mode === "disable" || mode === "allow" || mode === "prefer") return false;
  if (mode === "require" || mode === "verify-ca" || mode === "verify-full") {
    return { rejectUnauthorized: false };
  }
  const parsed = parseDatabaseUrl(connectionString);
  const host = String(parsed?.hostname || "").toLowerCase();
  if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1") {
    return false;
  }
  const sslmode = String(parsed?.searchParams.get("sslmode") || "").toLowerCase();
  if (sslmode === "disable") return false;
  return { rejectUnauthorized: false };
}

function translateSql(sql) {
  const source = String(sql || "");
  const insertOrIgnore = /^\s*INSERT\s+OR\s+IGNORE\s+/i.test(source);
  let out = source.replace(/INSERT\s+OR\s+IGNORE\s+/gi, "INSERT ");
  out = out.replace(
    /(\b(?:[A-Za-z_][\w]*\.)?[A-Za-z_][\w]*)\s+COLLATE\s+NOCASE/gi,
    "LOWER($1)"
  );

  let index = 0;
  let translated = "";
  let inSingle = false;
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i];
    if (ch === "'") {
      translated += ch;
      if (inSingle && out[i + 1] === "'") {
        translated += out[i + 1];
        i += 1;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (ch === "?" && !inSingle) {
      index += 1;
      translated += `$${index}`;
      continue;
    }
    translated += ch;
  }

  if (insertOrIgnore && !/\bON\s+CONFLICT\b/i.test(translated)) {
    translated = translated.replace(/;?\s*$/, "") + " ON CONFLICT DO NOTHING";
  }
  return translated;
}

function reviveValue(value) {
  if (value && typeof value === "object" && value.__bytea && typeof value.data === "string") {
    return Buffer.from(value.data, "base64");
  }
  return value;
}

function reviveRow(row) {
  if (!row) return row;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = reviveValue(value);
  }
  return out;
}

function encodeParams(params) {
  return params.map((value) => {
    if (Buffer.isBuffer(value)) return { __bytea: true, data: value.toString("base64") };
    if (value === undefined) return null;
    return value;
  });
}

function waitForMessage(port, lock, timeoutMs) {
  const started = Date.now();
  while (true) {
    const received = receiveMessageOnPort(port);
    if (received) return received.message;
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) {
      throw new Error("PostgreSQL sorgusu zaman aşımına uğradı.");
    }
    const current = Atomics.load(lock, 0);
    Atomics.wait(lock, 0, current, Math.min(remaining, 250));
  }
}

function createPostgresDatabase(connectionString) {
  const worker = new Worker(path.join(__dirname, "pg-worker.js"), {
    workerData: {
      connectionString,
      ssl: sslConfig(connectionString),
    },
  });
  worker.on("error", (err) => {
    console.error("PostgreSQL işçisi hata verdi:", err.message || err);
  });

  let nextId = 1;
  let closed = false;

  function query(sql, params = []) {
    if (closed) throw new Error("PostgreSQL bağlantısı kapalı.");
    const { port1, port2 } = new MessageChannel();
    const lock = new Int32Array(new SharedArrayBuffer(4));
    const id = nextId;
    nextId += 1;
    worker.postMessage(
      {
        id,
        sql,
        params: encodeParams(params),
        port: port2,
        lock: lock.buffer,
      },
      [port2]
    );
    const result = waitForMessage(port1, lock, 60000);
    port1.close();
    if (!result?.ok) {
      const err = new Error(result?.error || "PostgreSQL sorgusu başarısız.");
      err.code = result?.code || null;
      throw err;
    }
    return {
      rowCount: result.rowCount || 0,
      rows: (result.rows || []).map(reviveRow),
      command: result.command,
    };
  }

  function prepare(sql) {
    const translated = translateSql(sql);
    return {
      get(...params) {
        const result = query(translated, params);
        return result.rows[0];
      },
      all(...params) {
        return query(translated, params).rows;
      },
      run(...params) {
        const result = query(translated, params);
        return { changes: result.rowCount || 0 };
      },
    };
  }

  function exec(sql) {
    query(String(sql || ""));
  }

  function transaction(fn) {
    return function wrapped(...args) {
      query("BEGIN");
      try {
        const result = fn(...args);
        query("COMMIT");
        return result;
      } catch (err) {
        try {
          query("ROLLBACK");
        } catch {
          // keep original error
        }
        throw err;
      }
    };
  }

  function close() {
    if (closed) return;
    closed = true;
    worker.terminate();
  }

  return {
    prepare,
    exec,
    transaction,
    close,
    pragma() {},
  };
}

const POSTGRES_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  avatar_path TEXT,
  avatar_color TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  last_seen BIGINT,
  created_at BIGINT NOT NULL,
  phone TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('single', 'multi')),
  max_uses INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  revoked_at BIGINT,
  created_at BIGINT NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS invite_redemptions (
  id TEXT PRIMARY KEY,
  invite_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  redeemed_at BIGINT NOT NULL,
  FOREIGN KEY (invite_id) REFERENCES invite_codes(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('direct', 'group')),
  name TEXT,
  created_by TEXT,
  created_at BIGINT NOT NULL,
  disappearing_seconds INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  joined_at BIGINT NOT NULL,
  last_read_at BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id),
  FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  sender_id TEXT,
  sender_name TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('text', 'image', 'video', 'audio', 'file', 'sticker', 'call', 'system')),
  body TEXT NOT NULL DEFAULT '',
  attachment_path TEXT,
  attachment_name TEXT,
  attachment_mime TEXT,
  attachment_size INTEGER,
  reply_to_id TEXT,
  deleted_at BIGINT,
  created_at BIGINT NOT NULL,
  client_id TEXT,
  expires_at BIGINT,
  FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
  FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (reply_to_id) REFERENCES messages(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS message_receipts (
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  delivered_at BIGINT,
  read_at BIGINT,
  PRIMARY KEY (message_id, user_id),
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at BIGINT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS custom_stickers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('photo', 'emoji')),
  image_path TEXT,
  image_mime TEXT,
  emoji TEXT NOT NULL DEFAULT '',
  bg_from TEXT NOT NULL DEFAULT '#0f766e',
  bg_to TEXT NOT NULL DEFAULT '#115e59',
  caption TEXT NOT NULL DEFAULT '',
  caption_pos TEXT NOT NULL DEFAULT 'bottom' CHECK (caption_pos IN ('top', 'bottom')),
  shape TEXT NOT NULL DEFAULT 'round' CHECK (shape IN ('round', 'square', 'heart', 'star')),
  animation TEXT NOT NULL DEFAULT 'bounce' CHECK (animation IN ('bounce', 'pulse', 'shake', 'spin', 'glow', 'rainbow')),
  deleted_at BIGINT,
  created_at BIGINT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stored_files (
  path TEXT PRIMARY KEY,
  mime_type TEXT,
  data BYTEA NOT NULL,
  size INTEGER NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
CREATE INDEX IF NOT EXISTS idx_users_handle ON users(handle);
CREATE INDEX IF NOT EXISTS idx_invites_code ON invite_codes(code);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_custom_stickers_user ON custom_stickers(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client ON messages(sender_id, client_id);
CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at);
`;

module.exports = {
  createPostgresDatabase,
  sslConfig,
  translateSql,
  POSTGRES_SCHEMA,
};
