const fs = require("fs");
const path = require("path");
const { db, now, UPLOAD_DIR } = require("./db");
const { encryptBody, decryptBody } = require("./crypto");

const BACKUP_APP = "Sohbet";
const BACKUP_VERSION = 1;

function fileToBase64(filename) {
  if (!filename) return null;
  const filePath = path.join(UPLOAD_DIR, path.basename(filename));
  if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath).toString("base64");
}

function writeBase64File(filename, base64) {
  if (!filename || !base64) return;
  const safe = path.basename(filename);
  if (!safe) return;
  fs.writeFileSync(path.join(UPLOAD_DIR, safe), Buffer.from(String(base64), "base64"));
}

function userChatIds(userId) {
  return db.prepare("SELECT chat_id FROM chat_members WHERE user_id = ?").all(userId).map((row) => row.chat_id);
}

function exportUserBackup(user) {
  const chatIds = userChatIds(user.id);
  const chats = chatIds.length
    ? db.prepare(`SELECT * FROM chats WHERE id IN (${chatIds.map(() => "?").join(",")})`).all(...chatIds)
    : [];
  const members = chatIds.length
    ? db.prepare(`SELECT * FROM chat_members WHERE chat_id IN (${chatIds.map(() => "?").join(",")})`).all(...chatIds)
    : [];
  const messages = chatIds.length
    ? db.prepare(`SELECT * FROM messages WHERE chat_id IN (${chatIds.map(() => "?").join(",")}) ORDER BY created_at ASC`).all(...chatIds)
    : [];
  const receipts = messages.length
    ? db.prepare(
        `SELECT * FROM message_receipts WHERE message_id IN (${messages.map(() => "?").join(",")})`
      ).all(...messages.map((row) => row.id))
    : [];

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    scope: "user",
    exportedAt: now(),
    user: {
      id: user.id,
      handle: user.handle,
      displayName: user.display_name,
      bio: user.bio || "",
      phone: user.phone || "",
    },
    chats,
    chatMembers: members,
    messages: messages.map((row) => ({
      ...row,
      body: decryptBody(row.body),
      attachmentBase64: fileToBase64(row.attachment_path),
    })),
    messageReceipts: receipts,
  };
}

function exportFamilyBackup() {
  const users = db.prepare("SELECT * FROM users ORDER BY created_at ASC").all();
  const inviteCodes = db.prepare("SELECT * FROM invite_codes ORDER BY created_at ASC").all();
  const inviteRedemptions = db.prepare("SELECT * FROM invite_redemptions ORDER BY redeemed_at ASC").all();
  const chats = db.prepare("SELECT * FROM chats ORDER BY created_at ASC").all();
  const chatMembers = db.prepare("SELECT * FROM chat_members").all();
  const messages = db.prepare("SELECT * FROM messages ORDER BY created_at ASC").all();
  const messageReceipts = db.prepare("SELECT * FROM message_receipts").all();
  const customStickers = db.prepare("SELECT * FROM custom_stickers ORDER BY created_at ASC").all();

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    scope: "family",
    exportedAt: now(),
    users,
    inviteCodes,
    inviteRedemptions,
    chats,
    chatMembers,
    messages: messages.map((row) => ({
      ...row,
      body: decryptBody(row.body),
      attachmentBase64: fileToBase64(row.attachment_path),
    })),
    messageReceipts,
    customStickers: customStickers.map((row) => ({
      ...row,
      imageBase64: fileToBase64(row.image_path),
    })),
  };
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function importFamilyBackup(payload) {
  if (!payload || payload.app !== BACKUP_APP) {
    const err = new Error("Bu dosya geçerli bir Sohbet yedeği değil.");
    err.status = 400;
    throw err;
  }
  if (payload.scope && payload.scope !== "family") {
    const err = new Error("Aile yedeği için yönetici tarafından indirilmiş tam yedek dosyasını seçin.");
    err.status = 400;
    throw err;
  }

  const users = asArray(payload.users);
  const inviteCodes = asArray(payload.inviteCodes);
  const inviteRedemptions = asArray(payload.inviteRedemptions);
  const chats = asArray(payload.chats);
  const chatMembers = asArray(payload.chatMembers);
  const messages = asArray(payload.messages);
  const messageReceipts = asArray(payload.messageReceipts);
  const customStickers = asArray(payload.customStickers);

  if (!users.length && !chats.length && !messages.length) {
    const err = new Error("Yedek dosyasında geri yüklenecek kayıt yok.");
    err.status = 400;
    throw err;
  }

  const stats = {
    users: 0,
    inviteCodes: 0,
    chats: 0,
    messages: 0,
    customStickers: 0,
  };

  const tx = db.transaction(() => {
    const upsertUser = db.prepare(
      `INSERT INTO users (
         id, handle, display_name, password_hash, bio, avatar_path, avatar_color,
         role, last_seen, created_at, phone
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         handle = excluded.handle,
         display_name = excluded.display_name,
         password_hash = excluded.password_hash,
         bio = excluded.bio,
         avatar_path = excluded.avatar_path,
         avatar_color = excluded.avatar_color,
         role = excluded.role,
         last_seen = excluded.last_seen,
         phone = excluded.phone`
    );
    for (const user of users) {
      if (!user?.id || !user.handle || !user.password_hash) continue;
      const handleOwner = db.prepare("SELECT id FROM users WHERE lower(handle) = lower(?)").get(user.handle);
      if (handleOwner && handleOwner.id !== user.id) continue;
      upsertUser.run(
        user.id,
        user.handle,
        user.display_name || user.displayName || user.handle,
        user.password_hash,
        user.bio || "",
        user.avatar_path || null,
        user.avatar_color || "#0f766e",
        user.role === "admin" ? "admin" : "member",
        user.last_seen || null,
        user.created_at || now(),
        user.phone || ""
      );
      stats.users += 1;
    }

    const upsertInvite = db.prepare(
      `INSERT INTO invite_codes (
         id, code, kind, max_uses, use_count, created_by, revoked_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         code = excluded.code,
         kind = excluded.kind,
         max_uses = excluded.max_uses,
         use_count = excluded.use_count,
         created_by = excluded.created_by,
         revoked_at = excluded.revoked_at`
    );
    for (const invite of inviteCodes) {
      if (!invite?.id || !invite.code) continue;
      const codeOwner = db.prepare("SELECT id FROM invite_codes WHERE code = ?").get(invite.code);
      if (codeOwner && codeOwner.id !== invite.id) continue;
      const createdBy = invite.created_by && db.prepare("SELECT id FROM users WHERE id = ?").get(invite.created_by)
        ? invite.created_by
        : null;
      upsertInvite.run(
        invite.id,
        invite.code,
        invite.kind === "single" ? "single" : "multi",
        invite.max_uses ?? null,
        invite.use_count || 0,
        createdBy,
        invite.revoked_at || null,
        invite.created_at || now()
      );
      stats.inviteCodes += 1;
    }

    const upsertRedemption = db.prepare(
      `INSERT OR IGNORE INTO invite_redemptions (id, invite_id, user_id, redeemed_at)
       VALUES (?, ?, ?, ?)`
    );
    for (const row of inviteRedemptions) {
      if (!row?.id || !row.invite_id || !row.user_id) continue;
      const invite = db.prepare("SELECT id FROM invite_codes WHERE id = ?").get(row.invite_id);
      const user = db.prepare("SELECT id FROM users WHERE id = ?").get(row.user_id);
      if (!invite || !user) continue;
      upsertRedemption.run(row.id, row.invite_id, row.user_id, row.redeemed_at || now());
    }

    const upsertChat = db.prepare(
      `INSERT INTO chats (id, type, name, created_by, created_at, disappearing_seconds)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         type = excluded.type,
         name = excluded.name,
         created_by = excluded.created_by,
         disappearing_seconds = excluded.disappearing_seconds`
    );
    for (const chat of chats) {
      if (!chat?.id || !["direct", "group"].includes(chat.type)) continue;
      const createdBy = chat.created_by && db.prepare("SELECT id FROM users WHERE id = ?").get(chat.created_by)
        ? chat.created_by
        : null;
      upsertChat.run(
        chat.id,
        chat.type,
        chat.name || null,
        createdBy,
        chat.created_at || now(),
        Number(chat.disappearing_seconds) || 0
      );
      stats.chats += 1;
    }

    const upsertMember = db.prepare(
      `INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(chat_id, user_id) DO UPDATE SET
         role = excluded.role,
         last_read_at = excluded.last_read_at`
    );
    for (const member of chatMembers) {
      if (!member?.chat_id || !member.user_id) continue;
      const chat = db.prepare("SELECT id FROM chats WHERE id = ?").get(member.chat_id);
      const user = db.prepare("SELECT id FROM users WHERE id = ?").get(member.user_id);
      if (!chat || !user) continue;
      upsertMember.run(
        member.chat_id,
        member.user_id,
        member.role === "admin" ? "admin" : "member",
        member.joined_at || now(),
        member.last_read_at || 0
      );
    }

    const upsertSticker = db.prepare(
      `INSERT INTO custom_stickers (
         id, user_id, source, image_path, image_mime, emoji, bg_from, bg_to,
         caption, caption_pos, shape, animation, deleted_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         source = excluded.source,
         image_path = excluded.image_path,
         image_mime = excluded.image_mime,
         emoji = excluded.emoji,
         bg_from = excluded.bg_from,
         bg_to = excluded.bg_to,
         caption = excluded.caption,
         caption_pos = excluded.caption_pos,
         shape = excluded.shape,
         animation = excluded.animation,
         deleted_at = excluded.deleted_at`
    );
    for (const sticker of customStickers) {
      if (!sticker?.id || !sticker.user_id) continue;
      const user = db.prepare("SELECT id FROM users WHERE id = ?").get(sticker.user_id);
      if (!user) continue;
      if (sticker.image_path && sticker.imageBase64) writeBase64File(sticker.image_path, sticker.imageBase64);
      upsertSticker.run(
        sticker.id,
        sticker.user_id,
        sticker.source === "photo" ? "photo" : "emoji",
        sticker.image_path || null,
        sticker.image_mime || null,
        sticker.emoji || "",
        sticker.bg_from || "#0f766e",
        sticker.bg_to || "#115e59",
        sticker.caption || "",
        sticker.caption_pos === "top" ? "top" : "bottom",
        ["round", "square", "heart", "star"].includes(sticker.shape) ? sticker.shape : "round",
        ["bounce", "pulse", "shake", "spin", "glow", "rainbow"].includes(sticker.animation) ? sticker.animation : "bounce",
        sticker.deleted_at || null,
        sticker.created_at || now()
      );
      stats.customStickers += 1;
    }

    const upsertMessage = db.prepare(
      `INSERT INTO messages (
         id, chat_id, sender_id, sender_name, type, body,
         attachment_path, attachment_name, attachment_mime, attachment_size,
         reply_to_id, deleted_at, created_at, client_id, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         sender_id = excluded.sender_id,
         sender_name = excluded.sender_name,
         type = excluded.type,
         body = excluded.body,
         attachment_path = excluded.attachment_path,
         attachment_name = excluded.attachment_name,
         attachment_mime = excluded.attachment_mime,
         attachment_size = excluded.attachment_size,
         reply_to_id = excluded.reply_to_id,
         deleted_at = excluded.deleted_at,
         client_id = excluded.client_id,
         expires_at = excluded.expires_at`
    );
    const allowedTypes = new Set(["text", "image", "video", "audio", "file", "sticker", "call", "system"]);
    for (const message of messages) {
      if (!message?.id || !message.chat_id || !allowedTypes.has(message.type)) continue;
      const chat = db.prepare("SELECT id FROM chats WHERE id = ?").get(message.chat_id);
      if (!chat) continue;
      const senderId = message.sender_id && db.prepare("SELECT id FROM users WHERE id = ?").get(message.sender_id)
        ? message.sender_id
        : null;
      if (message.attachment_path && message.attachmentBase64) {
        writeBase64File(message.attachment_path, message.attachmentBase64);
      }
      const plainBody = decryptBody(message.body || "");
      upsertMessage.run(
        message.id,
        message.chat_id,
        senderId,
        message.sender_name || "",
        message.type,
        encryptBody(plainBody),
        message.attachment_path || null,
        message.attachment_name || null,
        message.attachment_mime || null,
        message.attachment_size || null,
        null,
        message.deleted_at || null,
        message.created_at || now(),
        message.client_id || null,
        message.expires_at || null
      );
      stats.messages += 1;
    }

    const setReply = db.prepare("UPDATE messages SET reply_to_id = ? WHERE id = ?");
    for (const message of messages) {
      if (!message?.id || !message.reply_to_id) continue;
      const reply = db.prepare("SELECT id FROM messages WHERE id = ?").get(message.reply_to_id);
      if (reply) setReply.run(message.reply_to_id, message.id);
    }

    const upsertReceipt = db.prepare(
      `INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET
         delivered_at = excluded.delivered_at,
         read_at = excluded.read_at`
    );
    for (const receipt of messageReceipts) {
      if (!receipt?.message_id || !receipt.user_id) continue;
      const message = db.prepare("SELECT id FROM messages WHERE id = ?").get(receipt.message_id);
      const user = db.prepare("SELECT id FROM users WHERE id = ?").get(receipt.user_id);
      if (!message || !user) continue;
      upsertReceipt.run(receipt.message_id, receipt.user_id, receipt.delivered_at || null, receipt.read_at || null);
    }
  });

  tx();
  return stats;
}

module.exports = {
  exportUserBackup,
  exportFamilyBackup,
  importFamilyBackup,
};
