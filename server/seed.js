const { v4: uuid } = require("uuid");
const { db, now } = require("./db");
const { hashPassword } = require("./auth");
const { encryptBody } = require("./crypto");

const DEMO_INVITE_CODE = "AILE-SOHBET";

const DEMO_USERS = [
  {
    handle: "ayse",
    displayName: "Ayşe Yılmaz",
    password: "demo123",
    bio: "Aile yöneticisi. Davet kodlarını buradan yönetirim.",
    color: "#0f766e",
    role: "admin",
    phone: "05551112233",
  },
  {
    handle: "mehmet",
    displayName: "Mehmet Kaya",
    password: "demo123",
    bio: "Toplantıdayım, yazabilirsiniz.",
    color: "#1d4ed8",
    role: "member",
    phone: "05552223344",
  },
  {
    handle: "zeynep",
    displayName: "Zeynep Demir",
    password: "demo123",
    bio: "Yeni projeler üzerinde çalışıyorum.",
    color: "#b45309",
    role: "member",
    phone: "05553334455",
  },
  {
    handle: "05551234567",
    displayName: "Can Öztürk",
    password: "demo123",
    bio: "Telefon numarasıyla giriş örneği.",
    color: "#7c3aed",
    role: "member",
    phone: "05551234567",
  },
];

function insertUser(user, createdAt) {
  const id = uuid();
  db.prepare(
    `INSERT INTO users (id, handle, display_name, password_hash, bio, phone, avatar_color, role, last_seen, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    user.handle,
    user.displayName,
    hashPassword(user.password),
    user.bio,
    user.phone || "",
    user.color,
    user.role || "member",
    createdAt - 1000 * 60 * 18,
    createdAt
  );
  return id;
}

function insertChat({ type, name, createdBy, memberIds, createdAt, adminId }) {
  const id = uuid();
  db.prepare(
    `INSERT INTO chats (id, type, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(id, type, name || null, createdBy, createdAt);
  const add = db.prepare(
    `INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const userId of memberIds) {
    add.run(id, userId, userId === adminId ? "admin" : "member", createdAt, createdAt);
  }
  return id;
}

function insertMessage({ chatId, senderId, senderName, body, createdAt, replyToId, memberIds }) {
  const id = uuid();
  db.prepare(
    `INSERT INTO messages (id, chat_id, sender_id, sender_name, type, body, reply_to_id, created_at)
     VALUES (?, ?, ?, ?, 'text', ?, ?, ?)`
  ).run(id, chatId, senderId, senderName, encryptBody(body), replyToId || null, createdAt);
  const receipt = db.prepare(
    `INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
     VALUES (?, ?, ?, ?)`
  );
  for (const userId of memberIds) {
    if (userId === senderId) continue;
    receipt.run(id, userId, createdAt + 400, createdAt + 1200);
  }
  return id;
}

function seedIfEmpty() {
  if (process.env.SEED_DEMO === "0") return false;
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (count > 0) return false;

  const t0 = now() - 1000 * 60 * 60 * 6;
  const ids = {};
  const names = {};
  const tx = db.transaction(() => {
    for (const user of DEMO_USERS) {
      ids[user.handle] = insertUser(user, t0);
      names[user.handle] = user.displayName;
    }

    db.prepare(
      `INSERT INTO invite_codes (id, code, kind, max_uses, use_count, created_by, created_at)
       VALUES (?, ?, 'multi', NULL, 0, ?, ?)`
    ).run(uuid(), DEMO_INVITE_CODE, ids.ayse, t0);

    const dmMembers = [ids.ayse, ids.mehmet];
    const dm = insertChat({
      type: "direct",
      createdBy: ids.ayse,
      memberIds: dmMembers,
      createdAt: t0 + 1000,
      adminId: ids.ayse,
    });

    const m1 = insertMessage({
      chatId: dm,
      senderId: ids.ayse,
      senderName: names.ayse,
      body: "Merhaba Mehmet, yarınki toplantı saat kaçta?",
      createdAt: t0 + 2000,
      memberIds: dmMembers,
    });
    insertMessage({
      chatId: dm,
      senderId: ids.mehmet,
      senderName: names.mehmet,
      body: "Saat 10:00'da. Sunumu hazırladın mı?",
      createdAt: t0 + 8000,
      memberIds: dmMembers,
    });
    insertMessage({
      chatId: dm,
      senderId: ids.ayse,
      senderName: names.ayse,
      body: "Evet, son dokunuşları yapıyorum.",
      createdAt: t0 + 14000,
      replyToId: m1,
      memberIds: dmMembers,
    });
    insertMessage({
      chatId: dm,
      senderId: ids.mehmet,
      senderName: names.mehmet,
      body: "Harika, görüşürüz.",
      createdAt: t0 + 20000,
      memberIds: dmMembers,
    });

    const groupMembers = [ids.ayse, ids.mehmet, ids.zeynep, ids["05551234567"]];
    const group = insertChat({
      type: "group",
      name: "Aile Grubu",
      createdBy: ids.zeynep,
      memberIds: groupMembers,
      createdAt: t0 + 30000,
      adminId: ids.zeynep,
    });
    db.prepare(
      `INSERT INTO messages (id, chat_id, sender_id, sender_name, type, body, created_at)
       VALUES (?, ?, ?, ?, 'system', ?, ?)`
    ).run(uuid(), group, ids.zeynep, names.zeynep, encryptBody("Zeynep Demir grubu oluşturdu"), t0 + 30000);
    insertMessage({
      chatId: group,
      senderId: ids.zeynep,
      senderName: names.zeynep,
      body: "Herkese merhaba, grup hazır.",
      createdAt: t0 + 36000,
      memberIds: groupMembers,
    });
    insertMessage({
      chatId: group,
      senderId: ids.ayse,
      senderName: names.ayse,
      body: "Hoş geldiniz! Akşam yemeğini burada konuşalım.",
      createdAt: t0 + 42000,
      memberIds: groupMembers,
    });

    const canDm = insertChat({
      type: "direct",
      createdBy: ids.zeynep,
      memberIds: [ids.zeynep, ids["05551234567"]],
      createdAt: t0 + 50000,
      adminId: ids.zeynep,
    });
    insertMessage({
      chatId: canDm,
      senderId: ids["05551234567"],
      senderName: names["05551234567"],
      body: "Selam Zeynep, fotoğrafları birazdan gönderirim.",
      createdAt: t0 + 56000,
      memberIds: [ids.zeynep, ids["05551234567"]],
    });
  });
  tx();
  return true;
}

module.exports = { seedIfEmpty, DEMO_USERS, DEMO_INVITE_CODE };
