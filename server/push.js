const webpush = require("web-push");
const { v4: uuid } = require("uuid");
const { db, now, getSetting, setSetting, getMeta, setMeta } = require("./db");

const DEFAULT_SUBJECT = "mailto:sohbet@localhost";

function persistVapid(publicKey, privateKey, subject) {
  setSetting("vapid_public_key", publicKey);
  setSetting("vapid_private_key", privateKey);
  setSetting("vapid_subject", subject);
  setMeta("vapid_public_key", publicKey);
  setMeta("vapid_private_key", privateKey);
  setMeta("vapid_subject", subject);
}

function loadVapid() {
  const envPublic = String(process.env.VAPID_PUBLIC_KEY || "").trim();
  const envPrivate = String(process.env.VAPID_PRIVATE_KEY || "").trim();
  const envSubject = String(process.env.VAPID_SUBJECT || "").trim();
  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject: envSubject || DEFAULT_SUBJECT,
      source: "env",
    };
  }

  const storedPublic = getSetting("vapid_public_key") || getMeta("vapid_public_key");
  const storedPrivate = getSetting("vapid_private_key") || getMeta("vapid_private_key");
  const storedSubject = getSetting("vapid_subject") || getMeta("vapid_subject");
  if (storedPublic && storedPrivate) {
    const subject = envSubject || storedSubject || DEFAULT_SUBJECT;
    persistVapid(storedPublic, storedPrivate, subject);
    return {
      publicKey: storedPublic,
      privateKey: storedPrivate,
      subject,
      source: "db",
    };
  }

  const generated = webpush.generateVAPIDKeys();
  const subject = envSubject || DEFAULT_SUBJECT;
  persistVapid(generated.publicKey, generated.privateKey, subject);
  return {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
    source: "generated",
  };
}

const vapid = loadVapid();
webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

function publicKey() {
  return vapid.publicKey;
}

function saveSubscription(userId, subscription, userAgent) {
  const endpoint = String(subscription?.endpoint || "").trim();
  const p256dh = String(subscription?.keys?.p256dh || "").trim();
  const auth = String(subscription?.keys?.auth || "").trim();
  if (!endpoint || !p256dh || !auth) {
    const err = new Error("Geçerli bir bildirim aboneliği gerekli.");
    err.status = 400;
    throw err;
  }
  const existing = db.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?").get(endpoint);
  if (existing) {
    db.prepare(
      `UPDATE push_subscriptions
       SET user_id = ?, p256dh = ?, auth = ?, user_agent = ?
       WHERE endpoint = ?`
    ).run(userId, p256dh, auth, userAgent || existing.user_agent, endpoint);
    return db.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?").get(endpoint);
  }
  const id = uuid();
  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, userId, endpoint, p256dh, auth, userAgent || null, now());
  return db.prepare("SELECT * FROM push_subscriptions WHERE id = ?").get(id);
}

function deleteSubscription(userId, endpoint) {
  const value = String(endpoint || "").trim();
  if (!value) {
    const err = new Error("Abonelik adresi gerekli.");
    err.status = 400;
    throw err;
  }
  db.prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").run(userId, value);
}

function deleteSubscriptionByEndpoint(endpoint) {
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
}

function subscriptionsFor(userId) {
  return db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?").all(userId);
}

function hasSubscriptions(userId) {
  return db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(userId).n > 0;
}

async function sendToUser(userId, payload, options = {}) {
  const rows = subscriptionsFor(userId);
  if (!rows.length) return { sent: 0, removed: 0 };
  const body = JSON.stringify(payload);
  let sent = 0;
  let removed = 0;
  await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification(
        {
          endpoint: row.endpoint,
          keys: { p256dh: row.p256dh, auth: row.auth },
        },
        body,
        {
          TTL: options.TTL ?? 60 * 60,
          urgency: options.urgency || "normal",
          vapidDetails: {
            subject: vapid.subject,
            publicKey: vapid.publicKey,
            privateKey: vapid.privateKey,
          },
        }
      );
      sent += 1;
    } catch (err) {
      const status = err.statusCode || err.status;
      if (status === 404 || status === 410) {
        deleteSubscriptionByEndpoint(row.endpoint);
        removed += 1;
        return;
      }
      console.error("Push gönderilemedi:", status || err.message);
    }
  }));
  return { sent, removed };
}

function previewForMessage(message) {
  if (!message) return "Yeni mesaj";
  if (message.type === "image") return "Fotoğraf";
  if (message.type === "video") return "Video";
  if (message.type === "audio") return "🎤 Sesli mesaj";
  if (message.type === "sticker") return "Sticker";
  if (message.type === "file") return message.attachment?.name || "Dosya";
  return message.body || "Yeni mesaj";
}

module.exports = {
  vapid,
  publicKey,
  saveSubscription,
  deleteSubscription,
  subscriptionsFor,
  hasSubscriptions,
  sendToUser,
  previewForMessage,
};
