const EMOJIS = [
  "😀","😁","😂","🤣","😊","😍","😘","😜","🤗","🤔","😎","🥳","😢","😭","😡","😴",
  "👍","👎","👏","🙏","💪","🔥","✨","🎉","❤️","🧡","💛","💚","💙","💜","🤍","💯",
  "🌹","🌸","☀️","🌙","⭐","☕","🍀","🎁","🏠","👨‍👩‍👧‍👦","🫶","✅","📌","📷","📎","🎵",
];

const state = {
  user: null,
  token: localStorage.getItem("sohbet_token") || "",
  chats: [],
  users: [],
  activeChatId: null,
  messages: [],
  replyTo: null,
  file: null,
  typing: {},
  socket: null,
  theme: localStorage.getItem("sohbet_theme") || "light",
  authTab: "login",
  needsSetup: false,
  demoEnabled: false,
};

const $ = (sel) => document.querySelector(sel);
const authScreen = $("#auth-screen");
const messenger = $("#messenger");

function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2600);
}

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  localStorage.setItem("sohbet_theme", state.theme);
}

function initials(name) {
  return String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toLocaleUpperCase("tr-TR"))
    .join("");
}

function avatarHtml(person, sizeClass = "") {
  const name = person?.displayName || person?.name || "?";
  const color = person?.avatarColor || "#0f766e";
  const cls = sizeClass ? `avatar ${sizeClass}` : "avatar";
  if (person?.avatarUrl) {
    return `<span class="${cls}" style="background:${color}"><img src="${person.avatarUrl}" alt=""></span>`;
  }
  return `<span class="${cls}" style="background:${color}">${escapeHtml(initials(name))}</span>`;
}

function paintAvatar(el, person) {
  if (!el) return;
  const name = person?.displayName || person?.name || "?";
  el.style.background = person?.avatarColor || "#0f766e";
  if (person?.avatarUrl) {
    el.innerHTML = `<img src="${person.avatarUrl}" alt="">`;
  } else {
    el.textContent = initials(name);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

function formatDay(ts) {
  const date = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Bugün";
  if (date.toDateString() === yesterday.toDateString()) return "Dün";
  return date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
}

function formatLastSeen(ts) {
  if (!ts) return "Son görülme bilinmiyor";
  const date = new Date(ts);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `Son görülme bugün ${formatTime(ts)}`;
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Son görülme dün ${formatTime(ts)}`;
  return `Son görülme ${date.toLocaleDateString("tr-TR")} ${formatTime(ts)}`;
}

function receiptLabel(receipt) {
  if (receipt === "read") return "✓✓";
  if (receipt === "delivered") return "✓✓";
  return "✓";
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, { credentials: "include", ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Bir hata oluştu.");
  return data;
}

function setAuthError(id, message) {
  const el = $(id);
  el.hidden = !message;
  el.textContent = message || "";
}

function showAuth() {
  authScreen.hidden = false;
  messenger.hidden = true;
  disconnectSocket();
}

function showMessenger() {
  authScreen.hidden = true;
  messenger.hidden = false;
  const isAdmin = Boolean(state.user?.isAdmin);
  $("#rail-admin").hidden = !isAdmin;
  $("#sidebar-admin").hidden = !isAdmin;
  renderRailAvatar();
}

function paintProfileButton(btn) {
  if (!btn) return;
  btn.innerHTML = state.user?.avatarUrl
    ? `<img src="${state.user.avatarUrl}" alt="">`
    : escapeHtml(initials(state.user?.displayName));
  btn.style.background = state.user?.avatarColor || "#0f766e";
}

function renderRailAvatar() {
  paintProfileButton($("#open-profile"));
  paintProfileButton($("#sidebar-profile"));
}

function activeChat() {
  return state.chats.find((chat) => chat.id === state.activeChatId) || null;
}

function renderChatList() {
  const q = $("#chat-search").value.trim().toLocaleLowerCase("tr-TR");
  const list = $("#chat-list");
  const chats = state.chats.filter((chat) => {
    if (!q) return true;
    return `${chat.name} ${chat.lastMessage?.body || ""} ${chat.peer?.handle || ""}`
      .toLocaleLowerCase("tr-TR")
      .includes(q);
  });
  const people = q
    ? state.users.filter((user) =>
        `${user.displayName} ${user.handle}`.toLocaleLowerCase("tr-TR").includes(q)
      )
    : [];

  if (!chats.length && !people.length) {
    list.innerHTML = `<p class="hero-copy" style="padding:1rem">Sonuç yok. Yeni bir sohbet başlatabilirsiniz.</p>`;
    return;
  }

  const chatHtml = chats.map((chat) => {
    const typing = state.typing[chat.id];
    const preview = typing
      ? "yazıyor..."
      : chat.lastMessage
        ? `${chat.lastMessage.senderId === state.user.id ? "Siz: " : ""}${chat.lastMessage.body}`
        : "Henüz mesaj yok";
    const person = chat.peer || { displayName: chat.name, avatarColor: "#0f766e" };
    return `
      <button type="button" class="chat-item ${chat.id === state.activeChatId ? "active" : ""}" data-chat-id="${chat.id}">
        ${avatarHtml(person)}
        <span class="meta">
          <strong>${escapeHtml(chat.name)}</strong>
          <p>${escapeHtml(preview)}</p>
        </span>
        <span class="chat-side">
          <div>${chat.lastMessage ? formatTime(chat.lastMessage.createdAt) : ""}</div>
          ${chat.unread ? `<span class="badge">${chat.unread}</span>` : ""}
        </span>
      </button>`;
  }).join("");

  const peopleHtml = people.length
    ? `<p class="eyebrow" style="padding:0.8rem 0.6rem 0.3rem">Kişiler</p>` +
      people.map((user) => `
        <button type="button" class="user-row" data-user-id="${user.id}">
          ${avatarHtml(user)}
          <span class="meta">
            <strong>${escapeHtml(user.displayName)}</strong>
            <p>@${escapeHtml(user.handle)}</p>
          </span>
        </button>`).join("")
    : "";

  list.innerHTML = chatHtml + peopleHtml;
}

function chatStatusText(chat) {
  if (!chat) return "";
  const typing = state.typing[chat.id];
  if (typing) return `${typing} yazıyor...`;
  if (chat.type === "group") return `${chat.members.length} üye`;
  if (chat.peer?.online) return "Çevrimiçi";
  return formatLastSeen(chat.peer?.lastSeen);
}

function renderConversation() {
  const chat = activeChat();
  $("#empty-state").hidden = Boolean(chat);
  $("#chat-pane").hidden = !chat;
  messenger.classList.toggle("chat-open", Boolean(chat));
  if (!chat) return;

  $("#chat-title").textContent = chat.name;
  $("#chat-status").textContent = chatStatusText(chat);
  const person = chat.peer || { displayName: chat.name, avatarColor: "#0f766e" };
  paintAvatar($("#chat-avatar"), person);

  const list = $("#message-list");
  let lastDay = "";
  list.innerHTML = state.messages.map((msg) => {
    const day = formatDay(msg.createdAt);
    const chip = day !== lastDay ? `<div class="day-chip">${escapeHtml(day)}</div>` : "";
    lastDay = day;
    if (msg.type === "system") {
      return `${chip}<div class="bubble-row system"><div class="bubble system">${escapeHtml(msg.body)}</div></div>`;
    }
    const mine = msg.senderId === state.user.id;
    const quote = msg.replyTo
      ? `<div class="quote"><strong>${escapeHtml(msg.replyTo.senderName)}</strong><p>${escapeHtml(msg.replyTo.deleted ? "Bu mesaj silindi" : msg.replyTo.body || (msg.replyTo.type === "image" ? "Fotoğraf" : "Dosya"))}</p></div>`
      : "";
    let content = "";
    if (msg.deleted) content = `<p><em>Bu mesaj silindi</em></p>`;
    else {
      if (msg.attachment && msg.type === "image") {
        content += `<img class="inline-image" src="${msg.attachment.url}" alt="${escapeHtml(msg.attachment.name || "Fotoğraf")}">`;
      } else if (msg.attachment) {
        content += `<a class="file-card" href="${msg.attachment.url}" target="_blank" rel="noopener">📎 ${escapeHtml(msg.attachment.name || "Dosya")}</a>`;
      }
      if (msg.body) content += `<p>${escapeHtml(msg.body)}</p>`;
    }
    const checks = mine && !msg.deleted
      ? `<span class="checks ${msg.receipt === "read" ? "read" : ""}" title="${msg.receipt === "read" ? "Okundu" : msg.receipt === "delivered" ? "İletildi" : "Gönderildi"}">${receiptLabel(msg.receipt)}</span>`
      : "";
    const actions = msg.deleted
      ? ""
      : `<div class="msg-actions">
          <button type="button" data-reply="${msg.id}">Yanıtla</button>
          ${mine ? `<button type="button" data-delete="${msg.id}">Sil</button>` : ""}
        </div>`;
    return `${chip}
      <div class="bubble-row ${mine ? "mine" : ""}">
        <div class="bubble">
          ${!mine && chat.type === "group" ? `<div class="sender-name">${escapeHtml(msg.senderName)}</div>` : ""}
          ${quote}
          ${content}
          <div class="bubble-meta"><span>${formatTime(msg.createdAt)}</span>${checks}</div>
          ${actions}
        </div>
      </div>`;
  }).join("");
  list.scrollTop = list.scrollHeight;

  const typing = state.typing[chat.id];
  $("#typing-bar").hidden = !typing;
  $("#typing-bar").textContent = typing ? `${typing} yazıyor...` : "";
}

function renderReplyBar() {
  const bar = $("#reply-bar");
  if (!state.replyTo) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $("#reply-name").textContent = state.replyTo.senderName;
  $("#reply-text").textContent = state.replyTo.deleted
    ? "Bu mesaj silindi"
    : state.replyTo.body || (state.replyTo.type === "image" ? "Fotoğraf" : "Dosya");
}

function renderAttachPreview() {
  const box = $("#attach-preview");
  if (!state.file) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  box.innerHTML = `<p>${escapeHtml(state.file.name)}</p><button type="button" class="icon-btn" id="clear-file">Kaldır</button>`;
  $("#clear-file").onclick = () => {
    state.file = null;
    $("#file-input").value = "";
    renderAttachPreview();
  };
}

function upsertChat(chat) {
  const idx = state.chats.findIndex((item) => item.id === chat.id);
  if (idx >= 0) state.chats[idx] = chat;
  else state.chats.unshift(chat);
  state.chats.sort((a, b) => (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt));
  renderChatList();
  if (state.activeChatId === chat.id) renderConversation();
}

async function loadChats() {
  const data = await api("/api/chats");
  state.chats = data.chats;
  renderChatList();
}

async function loadUsers() {
  const data = await api("/api/users");
  state.users = data.users;
}

async function openChat(chatId) {
  state.activeChatId = chatId;
  state.replyTo = null;
  state.file = null;
  $("#emoji-picker").hidden = true;
  $("#message-search-wrap").hidden = true;
  $("#message-search").value = "";
  renderReplyBar();
  renderAttachPreview();
  const data = await api(`/api/chats/${chatId}/messages`);
  state.messages = data.messages;
  renderChatList();
  renderConversation();
  await api(`/api/chats/${chatId}/read`, { method: "POST" });
  state.socket?.emit("chat:read", { chatId });
}

async function startDirect(userId) {
  const data = await api("/api/chats/direct", { method: "POST", body: { userId } });
  upsertChat(data.chat);
  closeModal();
  await openChat(data.chat.id);
}

function connectSocket() {
  disconnectSocket();
  state.socket = io({ auth: { token: state.token } });
  state.socket.on("message:new", async (message) => {
    if (message.chatId === state.activeChatId) {
      if (!state.messages.some((item) => item.id === message.id)) state.messages.push(message);
      renderConversation();
      if (message.senderId !== state.user.id) {
        await api(`/api/chats/${message.chatId}/read`, { method: "POST" });
      }
    }
  });
  state.socket.on("message:deleted", (message) => {
    state.messages = state.messages.map((item) => (item.id === message.id ? message : item));
    if (message.chatId === state.activeChatId) renderConversation();
  });
  state.socket.on("receipt", ({ messageId, chatId, receipt }) => {
    if (chatId !== state.activeChatId) return;
    state.messages = state.messages.map((item) => (item.id === messageId ? { ...item, receipt } : item));
    renderConversation();
  });
  state.socket.on("typing", ({ chatId, displayName, isTyping }) => {
    if (isTyping) state.typing[chatId] = displayName;
    else delete state.typing[chatId];
    renderChatList();
    if (chatId === state.activeChatId) renderConversation();
  });
  state.socket.on("presence", ({ userId, online, lastSeen }) => {
    state.users = state.users.map((user) => (user.id === userId ? { ...user, online, lastSeen } : user));
    state.chats = state.chats.map((chat) => {
      if (chat.peer?.id === userId) return { ...chat, peer: { ...chat.peer, online, lastSeen } };
      return {
        ...chat,
        members: chat.members.map((member) => (member.id === userId ? { ...member, online, lastSeen } : member)),
      };
    });
    renderChatList();
    renderConversation();
  });
  state.socket.on("chat:upsert", (chat) => upsertChat(chat));
  state.socket.on("session:ended", (payload) => {
    toast(payload.reason || "Oturum sona erdi.");
    logout(false);
  });
}

function disconnectSocket() {
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
}

function closeModal() {
  $("#modal-root").innerHTML = "";
}

function openModal(title, bodyHtml) {
  $("#modal-root").innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="icon-btn" id="modal-close">Kapat</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>`;
  $("#modal-close").onclick = closeModal;
  $("#modal-backdrop").addEventListener("click", (event) => {
    if (event.target.id === "modal-backdrop") closeModal();
  });
}

async function openNewChat() {
  await loadUsers();
  openModal("Yeni Sohbet", `
    <label class="search-box" style="padding:0">Kişi ara
      <input id="user-search" type="search" placeholder="Ad veya kullanıcı adı">
    </label>
    <div id="user-pick-list"></div>
  `);
  const render = () => {
    const q = $("#user-search").value.trim().toLocaleLowerCase("tr-TR");
    const users = state.users.filter((user) => `${user.displayName} ${user.handle}`.toLocaleLowerCase("tr-TR").includes(q));
    $("#user-pick-list").innerHTML = users.map((user) => `
      <button type="button" class="user-row" data-user-id="${user.id}">
        ${avatarHtml(user)}
        <span class="meta"><strong>${escapeHtml(user.displayName)}</strong><p>@${escapeHtml(user.handle)}</p></span>
      </button>`).join("") || "<p>Kişi bulunamadı.</p>";
  };
  $("#user-search").oninput = render;
  $("#user-pick-list").onclick = (event) => {
    const btn = event.target.closest("[data-user-id]");
    if (btn) startDirect(btn.dataset.userId).catch((err) => toast(err.message));
  };
  render();
}

async function openNewGroup() {
  await loadUsers();
  openModal("Yeni Grup", `
    <form id="group-form" class="stack-form">
      <label>Grup adı<input name="name" required maxlength="60" placeholder="ör. Aile Grubu"></label>
      <div class="member-pick">
        ${state.users.map((user) => `
          <label><input type="checkbox" name="member" value="${user.id}"> ${avatarHtml(user)} <span>${escapeHtml(user.displayName)}</span></label>
        `).join("")}
      </div>
      <button class="btn primary" type="submit">Grubu Oluştur</button>
    </form>
  `);
  $("#group-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    const memberIds = [...form.querySelectorAll("input[name=member]:checked")].map((el) => el.value);
    try {
      const data = await api("/api/chats/group", {
        method: "POST",
        body: { name: form.name.value, memberIds },
      });
      upsertChat(data.chat);
      closeModal();
      await openChat(data.chat.id);
    } catch (err) {
      toast(err.message);
    }
  };
}

function openProfile() {
  openModal("Profil", `
    <form id="profile-form" class="stack-form">
      <div style="display:flex;gap:0.8rem;align-items:center">
        ${avatarHtml(state.user)}
        <div>
          <strong>${escapeHtml(state.user.displayName)}</strong>
          <p style="margin:0.2rem 0 0;color:var(--muted)">@${escapeHtml(state.user.handle)}${state.user.isAdmin ? " · Yönetici" : ""}</p>
        </div>
      </div>
      <label>Görünen ad<input name="displayName" value="${escapeHtml(state.user.displayName)}" maxlength="40"></label>
      <label>Hakkımda<textarea name="bio" maxlength="140" rows="3">${escapeHtml(state.user.bio || "")}</textarea></label>
      <label>Avatar yükle<input name="avatar" type="file" accept="image/*"></label>
      <button class="btn primary" type="submit">Kaydet</button>
    </form>
  `);
  $("#profile-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    try {
      const data = await api("/api/me", {
        method: "PATCH",
        body: { displayName: form.displayName.value, bio: form.bio.value },
      });
      state.user = data.user;
      if (form.avatar.files[0]) {
        const fd = new FormData();
        fd.append("avatar", form.avatar.files[0]);
        const uploaded = await api("/api/me/avatar", { method: "POST", body: fd });
        state.user = uploaded.user;
      }
      renderRailAvatar();
      closeModal();
      toast("Profil güncellendi.");
    } catch (err) {
      toast(err.message);
    }
  };
}

function openChatInfo() {
  const chat = activeChat();
  if (!chat) return;
  const members = chat.members.map((member) => `
    <div class="member-row">
      <div style="display:flex;gap:0.6rem;align-items:center">
        ${avatarHtml(member)}
        <div>
          <strong>${escapeHtml(member.displayName)}</strong>
          <p>@${escapeHtml(member.handle)} · ${member.online ? "Çevrimiçi" : formatLastSeen(member.lastSeen)}</p>
          ${member.bio ? `<p>${escapeHtml(member.bio)}</p>` : ""}
        </div>
      </div>
    </div>`).join("");
  const canAdd = chat.type === "group" && (chat.myRole === "admin" || state.user.isAdmin);
  openModal(chat.type === "group" ? "Grup Bilgisi" : "Kişi Bilgisi", `
    <div>${members}</div>
    ${canAdd ? `<button type="button" class="btn ghost" id="add-member-btn">Üye Ekle</button>` : ""}
  `);
  if (canAdd) {
    $("#add-member-btn").onclick = async () => {
      await loadUsers();
      const existing = new Set(chat.members.map((m) => m.id));
      const candidates = state.users.filter((user) => !existing.has(user.id));
      openModal("Üye Ekle", `
        <form id="add-member-form" class="stack-form">
          <div class="member-pick">
            ${candidates.map((user) => `
              <label><input type="checkbox" name="member" value="${user.id}"> ${escapeHtml(user.displayName)}</label>
            `).join("") || "<p>Eklenecek kişi yok.</p>"}
          </div>
          <button class="btn primary" type="submit">Ekle</button>
        </form>
      `);
      $("#add-member-form").onsubmit = async (event) => {
        event.preventDefault();
        const userIds = [...event.target.querySelectorAll("input[name=member]:checked")].map((el) => el.value);
        try {
          const data = await api(`/api/chats/${chat.id}/members`, { method: "POST", body: { userIds } });
          upsertChat(data.chat);
          closeModal();
        } catch (err) {
          toast(err.message);
        }
      };
    };
  }
}

function inviteStatusLabel(status) {
  if (status === "revoked") return "İptal edildi";
  if (status === "exhausted") return "Kullanıldı";
  return "Aktif";
}

async function openAdmin() {
  const data = await api("/api/admin/overview");
  const active = data.activeInvites;
  openModal("Aile Yönetimi", `
    <section>
      <h3>Davet Kodları</h3>
      <p style="color:var(--muted);margin-top:0">Aktif kodlar yeni aile üyelerinin kayıt olması için kullanılır.</p>
      <div class="choice-row" style="margin:0.6rem 0">
        ${active.map((invite) => `<span class="status-pill">${escapeHtml(invite.code)}</span>`).join("") || "<span>Aktif davet kodu yok.</span>"}
      </div>
      <form id="invite-form" class="stack-form">
        <div class="choice-row">
          <label><input type="radio" name="kind" value="multi" checked> Çok kullanımlık</label>
          <label><input type="radio" name="kind" value="single"> Tek kullanımlık</label>
        </div>
        <button class="btn primary" type="submit">Yeni Davet Kodu Oluştur</button>
      </form>
      <div id="invite-list" style="display:grid;gap:0.45rem;margin-top:0.8rem">
        ${data.invites.map((invite) => `
          <div class="invite-row">
            <div>
              <div class="invite-code">${escapeHtml(invite.code)}</div>
              <p>${invite.kind === "single" ? "Tek kullanımlık" : "Çok kullanımlık"} · ${invite.useCount}${invite.maxUses ? ` / ${invite.maxUses}` : ""} kullanım</p>
            </div>
            <div style="display:grid;gap:0.35rem;justify-items:end">
              <span class="status-pill ${invite.status}">${inviteStatusLabel(invite.status)}</span>
              ${invite.status === "active" ? `<button type="button" class="btn ghost" data-revoke="${invite.id}">İptal Et</button>` : ""}
            </div>
          </div>`).join("")}
      </div>
    </section>
    <section>
      <h3>Aile Üyeleri</h3>
      <div id="member-list" style="display:grid;gap:0.45rem">
        ${data.members.map((member) => `
          <div class="member-row">
            <div style="display:flex;gap:0.6rem;align-items:center">
              ${avatarHtml(member)}
              <div>
                <strong>${escapeHtml(member.displayName)}</strong>
                <p>@${escapeHtml(member.handle)} · ${member.isAdmin ? "Yönetici" : "Üye"}</p>
              </div>
            </div>
            ${member.isAdmin ? "" : `<button type="button" class="btn danger" data-remove="${member.id}">Kaldır</button>`}
          </div>`).join("")}
      </div>
    </section>
  `);

  $("#invite-form").onsubmit = async (event) => {
    event.preventDefault();
    const kind = event.target.kind.value;
    try {
      await api("/api/admin/invites", { method: "POST", body: { kind } });
      toast("Yeni davet kodu oluşturuldu.");
      openAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
  $("#invite-list").onclick = async (event) => {
    const btn = event.target.closest("[data-revoke]");
    if (!btn) return;
    try {
      await api(`/api/admin/invites/${btn.dataset.revoke}/revoke`, { method: "POST" });
      toast("Davet kodu iptal edildi.");
      openAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
  $("#member-list").onclick = async (event) => {
    const btn = event.target.closest("[data-remove]");
    if (!btn) return;
    if (!confirm("Bu üyeyi aileden kaldırmak istiyor musunuz?")) return;
    try {
      await api(`/api/admin/members/${btn.dataset.remove}`, { method: "DELETE" });
      toast("Üye kaldırıldı.");
      await loadUsers();
      await loadChats();
      openAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
}

async function sendMessage(event) {
  event.preventDefault();
  const chat = activeChat();
  if (!chat) return;
  const input = $("#message-input");
  const body = input.value.trim();
  if (!body && !state.file) return;
  const fd = new FormData();
  fd.append("body", body);
  if (state.replyTo) fd.append("replyToId", state.replyTo.id);
  if (state.file) fd.append("file", state.file);
  try {
    const data = await api(`/api/chats/${chat.id}/messages`, { method: "POST", body: fd });
    if (!state.messages.some((item) => item.id === data.message.id)) state.messages.push(data.message);
    input.value = "";
    state.replyTo = null;
    state.file = null;
    $("#file-input").value = "";
    $("#emoji-picker").hidden = true;
    renderReplyBar();
    renderAttachPreview();
    renderConversation();
    state.socket?.emit("typing", { chatId: chat.id, isTyping: false });
  } catch (err) {
    toast(err.message);
  }
}

let typingTimer = null;
function handleTyping() {
  const chat = activeChat();
  if (!chat || !state.socket) return;
  state.socket.emit("typing", { chatId: chat.id, isTyping: true });
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    state.socket?.emit("typing", { chatId: chat.id, isTyping: false });
  }, 1200);
}

async function afterLogin(payload) {
  state.user = payload.user;
  state.token = payload.token || state.token;
  if (payload.token) localStorage.setItem("sohbet_token", payload.token);
  showMessenger();
  connectSocket();
  await Promise.all([loadChats(), loadUsers()]);
}

async function logout(callApi = true) {
  if (callApi) await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  state.user = null;
  state.token = "";
  state.chats = [];
  state.activeChatId = null;
  localStorage.removeItem("sohbet_token");
  showAuth();
}

function renderDemoBox() {
  const root = $("#demo-box-root");
  if (!root) return;
  if (!state.demoEnabled) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = `
    <aside class="demo-box">
      <h2>Test hesapları</h2>
      <p>Aile yöneticisi ve örnek üyeler. Şifrelerin tümü <strong>demo123</strong>.</p>
      <div class="demo-grid">
        <button type="button" class="demo-chip" data-demo="ayse">
          <span>Ayşe Yılmaz</span>
          <small>Yönetici · ayse</small>
        </button>
        <button type="button" class="demo-chip" data-demo="mehmet">
          <span>Mehmet Kaya</span>
          <small>Üye · mehmet</small>
        </button>
        <button type="button" class="demo-chip" data-demo="zeynep">
          <span>Zeynep Demir</span>
          <small>Üye · zeynep</small>
        </button>
        <button type="button" class="demo-chip" data-demo="05551234567">
          <span>Can Öztürk</span>
          <small>Üye · 05551234567</small>
        </button>
      </div>
      <p class="demo-note">Yeni üye kaydı için örnek davet kodu: <code>AILE-SOHBET</code></p>
    </aside>
  `;
  root.querySelectorAll("[data-demo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelector('[data-auth-tab="login"]').click();
      $("#login-form").handle.value = btn.dataset.demo;
      $("#login-form").password.value = "demo123";
      $("#login-form").requestSubmit();
    });
  });
}

async function boot() {
  applyTheme();
  $("#emoji-picker").innerHTML = EMOJIS.map((emoji) => `<button type="button" data-emoji="${emoji}">${emoji}</button>`).join("");
  try {
    const status = await api("/api/auth/status");
    state.needsSetup = status.needsSetup;
    state.demoEnabled = status.demoEnabled === true;
    if (state.needsSetup) {
      $("#invite-field").hidden = true;
      $("#invite-hint").hidden = false;
      $("#invite-hint").textContent = "İlk kayıt olan kişi Aile Yöneticisi olur, davet kodu gerekmez.";
      document.querySelector('[data-auth-tab="register"]').click();
    }
  } catch {
    // ignore
  }
  renderDemoBox();

  if (state.token) {
    try {
      const data = await api("/api/me");
      await afterLogin({ user: data.user, token: state.token });
      return;
    } catch {
      localStorage.removeItem("sohbet_token");
      state.token = "";
    }
  }
  showAuth();
}

document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.authTab = btn.dataset.authTab;
    document.querySelectorAll("[data-auth-tab]").forEach((el) => el.classList.toggle("active", el === btn));
    $("#login-form").hidden = state.authTab !== "login";
    $("#register-form").hidden = state.authTab !== "register";
  });
});

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthError("#login-error", "");
  const form = event.target;
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: { handle: form.handle.value, password: form.password.value },
    });
    await afterLogin(data);
  } catch (err) {
    setAuthError("#login-error", err.message);
  }
});

$("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthError("#register-error", "");
  const form = event.target;
  try {
    const data = await api("/api/auth/register", {
      method: "POST",
      body: {
        handle: form.handle.value,
        displayName: form.displayName.value,
        password: form.password.value,
        inviteCode: form.inviteCode.value,
      },
    });
    await afterLogin(data);
  } catch (err) {
    setAuthError("#register-error", err.message);
  }
});

$("#chat-search").addEventListener("input", renderChatList);
$("#chat-list").addEventListener("click", (event) => {
  const chatBtn = event.target.closest("[data-chat-id]");
  const userBtn = event.target.closest("[data-user-id]");
  if (chatBtn) openChat(chatBtn.dataset.chatId).catch((err) => toast(err.message));
  if (userBtn) startDirect(userBtn.dataset.userId).catch((err) => toast(err.message));
});

$("#new-chat-btn").onclick = () => openNewChat().catch((err) => toast(err.message));
$("#rail-new-chat").onclick = () => openNewChat().catch((err) => toast(err.message));
$("#new-group-btn").onclick = () => openNewGroup().catch((err) => toast(err.message));
$("#open-profile").onclick = openProfile;
$("#sidebar-profile").onclick = openProfile;
$("#rail-admin").onclick = () => openAdmin().catch((err) => toast(err.message));
$("#sidebar-admin").onclick = () => openAdmin().catch((err) => toast(err.message));
function toggleTheme() {
  state.theme = state.theme === "dark" ? "light" : "dark";
  applyTheme();
}
$("#theme-toggle").onclick = toggleTheme;
$("#sidebar-theme").onclick = toggleTheme;
$("#logout-btn").onclick = () => logout();
$("#sidebar-logout").onclick = () => logout();
$("#back-btn").onclick = () => {
  state.activeChatId = null;
  renderConversation();
  renderChatList();
};
$("#chat-info-btn").onclick = openChatInfo;
$("#chat-peer-btn").onclick = openChatInfo;
$("#chat-search-btn").onclick = () => {
  const wrap = $("#message-search-wrap");
  wrap.hidden = !wrap.hidden;
  if (!wrap.hidden) $("#message-search").focus();
};
$("#message-search").addEventListener("input", async () => {
  const chat = activeChat();
  if (!chat) return;
  const q = $("#message-search").value.trim();
  const data = await api(`/api/chats/${chat.id}/messages?q=${encodeURIComponent(q)}`);
  state.messages = data.messages;
  renderConversation();
});
$("#composer").addEventListener("submit", sendMessage);
$("#message-input").addEventListener("input", handleTyping);
$("#message-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});
$("#emoji-btn").onclick = () => {
  $("#emoji-picker").hidden = !$("#emoji-picker").hidden;
};
$("#emoji-picker").onclick = (event) => {
  const btn = event.target.closest("[data-emoji]");
  if (!btn) return;
  const input = $("#message-input");
  input.value += btn.dataset.emoji;
  input.focus();
};
$("#attach-btn").onclick = () => $("#file-input").click();
$("#file-input").onchange = () => {
  state.file = $("#file-input").files[0] || null;
  renderAttachPreview();
};
$("#cancel-reply").onclick = () => {
  state.replyTo = null;
  renderReplyBar();
};
$("#message-list").addEventListener("click", async (event) => {
  const replyId = event.target.dataset.reply;
  const deleteId = event.target.dataset.delete;
  const image = event.target.closest(".inline-image");
  if (replyId) {
    state.replyTo = state.messages.find((msg) => msg.id === replyId);
    renderReplyBar();
  }
  if (deleteId) {
    try {
      const data = await api(`/api/messages/${deleteId}`, { method: "DELETE" });
      state.messages = state.messages.map((msg) => (msg.id === deleteId ? data.message : msg));
      renderConversation();
    } catch (err) {
      toast(err.message);
    }
  }
  if (image) {
    $("#lightbox-image").src = image.src;
    $("#lightbox").hidden = false;
  }
});
$("#lightbox-close").onclick = () => { $("#lightbox").hidden = true; };
$("#lightbox").onclick = (event) => {
  if (event.target.id === "lightbox") $("#lightbox").hidden = true;
};

boot();
