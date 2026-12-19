const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.join(ROOT, "uploads");
const DB_PATH = path.join(DATA_DIR, "sohbet.db");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  avatar_path TEXT,
  avatar_color TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  last_seen INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('single', 'multi')),
  max_uses INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS invite_redemptions (
  id TEXT PRIMARY KEY,
  invite_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  redeemed_at INTEGER NOT NULL,
  FOREIGN KEY (invite_id) REFERENCES invite_codes(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('direct', 'group')),
  name TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  disappearing_seconds INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  joined_at INTEGER NOT NULL,
  last_read_at INTEGER NOT NULL DEFAULT 0,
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
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
  FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (reply_to_id) REFERENCES messages(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS message_receipts (
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  delivered_at INTEGER,
  read_at INTEGER,
  PRIMARY KEY (message_id, user_id),
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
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
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
CREATE INDEX IF NOT EXISTS idx_users_handle ON users(handle);
CREATE INDEX IF NOT EXISTS idx_invites_code ON invite_codes(code);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_custom_stickers_user ON custom_stickers(user_id, created_at);
`);

function columnNames(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((col) => col.name);
}

function ensureColumn(table, name, definition) {
  if (!columnNames(table).includes(name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

ensureColumn("users", "role", "TEXT NOT NULL DEFAULT 'member'");
ensureColumn("users", "phone", "TEXT NOT NULL DEFAULT ''");
ensureColumn("messages", "sender_name", "TEXT NOT NULL DEFAULT ''");
ensureColumn("messages", "client_id", "TEXT");
ensureColumn("messages", "expires_at", "INTEGER");
ensureColumn("chats", "disappearing_seconds", "INTEGER NOT NULL DEFAULT 0");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client ON messages(sender_id, client_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at)");

function migrateMessageTypes() {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'").get();
  const sql = row?.sql || "";
  if (sql.includes("'video'") && sql.includes("'sticker'") && sql.includes("'call'") && sql.includes("'audio'")) return;
  db.pragma("foreign_keys = OFF");
  db.exec(`
    CREATE TABLE messages_migrated (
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
      deleted_at INTEGER,
      created_at INTEGER NOT NULL,
      client_id TEXT,
      expires_at INTEGER,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (reply_to_id) REFERENCES messages_migrated(id) ON DELETE SET NULL
    );
    INSERT INTO messages_migrated (
      id, chat_id, sender_id, sender_name, type, body,
      attachment_path, attachment_name, attachment_mime, attachment_size,
      reply_to_id, deleted_at, created_at, client_id, expires_at
    )
    SELECT
      id, chat_id, sender_id, sender_name, type, body,
      attachment_path, attachment_name, attachment_mime, attachment_size,
      reply_to_id, deleted_at, created_at, client_id,
      ${columnNames("messages").includes("expires_at") ? "expires_at" : "NULL"}
    FROM messages;
    DROP TABLE messages;
    ALTER TABLE messages_migrated RENAME TO messages;
    CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);
  `);
  db.pragma("foreign_keys = ON");
}

migrateMessageTypes();
ensureColumn("messages", "client_id", "TEXT");
ensureColumn("messages", "expires_at", "INTEGER");
ensureColumn("chats", "disappearing_seconds", "INTEGER NOT NULL DEFAULT 0");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client ON messages(sender_id, client_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at)");

function now() {
  return Date.now();
}

module.exports = {
  db,
  now,
  ROOT,
  DATA_DIR,
  UPLOAD_DIR,
  DB_PATH,
};
