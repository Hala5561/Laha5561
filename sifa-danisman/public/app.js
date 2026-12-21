(function () {
  const state = {
    profile: null,
    services: [],
    payments: null,
    user: null,
    consultantReady: false,
    payMethod: "card",
    booking: null,
    checkout: null,
    deferredInstall: null,
    authMode: "login",
  };

  const $ = (sel) => document.querySelector(sel);
  const t = (key) => window.SDI18n.t(key);

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || t("error"));
    return data;
  }

  function fillLangSwitch() {
    const select = $("#lang-switch");
    select.innerHTML = window.SDI18n.LANGS.map((lang) => `<option value="${lang.id}">${lang.label}</option>`).join("");
    const bookLang = $("#book-lang");
    bookLang.innerHTML = window.SDI18n.LANGS.map((lang) => `<option value="${lang.id}">${lang.label}</option>`).join("");
  }

  function priceOf(service, currency) {
    if (currency === "USD") return `${service.priceUsd} $`;
    if (currency === "TRY") return `${service.priceTry} ₺`;
    return `${service.priceEur} €`;
  }

  function serviceName(service) {
    return service.names[window.SDI18n.lang] || service.names.tr || service.names.en;
  }

  function serviceDesc(service) {
    return service.descriptions[window.SDI18n.lang] || service.descriptions.tr || "";
  }

  function renderProfile() {
    const profile = state.profile || {};
    const title = window.SDI18n.localizedProfileValue(profile.title, "consultantTitle");
    const bio = window.SDI18n.localizedProfileValue(profile.bio, "consultantBio");
    $("#hero-name").textContent = profile.name || "ŞifaDanışman";
    $("#bio-name").textContent = profile.name || "ŞifaDanışman";
    $("#hero-title").textContent = title || "";
    $("#bio-title").textContent = title || "";
    $("#bio-text").textContent = bio || "";
    const letter = (profile.name || "Ş").slice(0, 1);
    ["hero-avatar", "bio-avatar"].forEach((id) => {
      const el = document.getElementById(id);
      if (profile.photoUrl) el.innerHTML = `<img src="${escapeHtml(profile.photoUrl)}" alt="" />`;
      else el.textContent = letter;
    });
  }

  function renderServices() {
    const currency = $("#book-currency").value || "EUR";
    $("#service-grid").innerHTML = state.services
      .map(
        (service) => `
        <article class="card">
          <h3>${escapeHtml(serviceName(service))}</h3>
          <p>${escapeHtml(serviceDesc(service))}</p>
          <div class="price">${escapeHtml(priceOf(service, currency))}</div>
          <button class="gold" type="button" data-book="${service.id}">${escapeHtml(t("bookService"))}</button>
        </article>`
      )
      .join("");
    $("#book-service").innerHTML = state.services
      .map((service) => `<option value="${service.id}">${escapeHtml(serviceName(service))}</option>`)
      .join("");
  }

  function renderAuth() {
    const consultant = state.user && (state.user.role === "consultant" || state.user.role === "admin");
    $("#nav-admin").classList.toggle("hidden", !consultant);
    $("#yonetim").classList.toggle("visible", Boolean(consultant));
    $("#logout-btn").classList.toggle("hidden", !state.user);
    $("#setup-btn").classList.toggle("hidden", state.consultantReady);
    $("#auth-name").parentElement.classList.toggle("hidden", state.authMode === "login" && state.consultantReady);
    $("#login-lead").textContent = state.consultantReady ? t("loginLead") : t("setupLead");
    $("#auth-submit").textContent = state.authMode === "register" ? t("register") : t("login");
    if (state.user) {
      $("#auth-status").classList.remove("hidden");
      $("#auth-status").textContent = `${state.user.name} · ${state.user.email}`;
    }
  }

  function copyText(value) {
    navigator.clipboard.writeText(value).catch(() => {});
  }

  function sharePayload() {
    const url = window.SDI18n.shareUrl(window.SDI18n.lang);
    const text = t("shareMessage");
    return { url, text, title: t("seoTitle") };
  }

  function updateShareLinks() {
    const { url, text } = sharePayload();
    const encodedUrl = encodeURIComponent(url);
    const encodedText = encodeURIComponent(`${text} ${url}`);
    const x = $("#share-x");
    const whatsapp = $("#share-whatsapp");
    const telegram = $("#share-telegram");
    if (x) x.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodedUrl}`;
    if (whatsapp) whatsapp.href = `https://wa.me/?text=${encodedText}`;
    if (telegram) telegram.href = `https://t.me/share/url?url=${encodedUrl}&text=${encodeURIComponent(text)}`;
  }

  function copyRow(label, value) {
    return `<div class="muted">${escapeHtml(label)}</div>
      <div class="copy-row"><code>${escapeHtml(value || "—")}</code>
      <button class="ghost" type="button" data-copy="${escapeHtml(value || "")}">${escapeHtml(t("copy"))}</button></div>`;
  }

  function openPayModal() {
    const booking = state.booking;
    const checkout = state.checkout;
    const body = $("#pay-body");
    if (booking.paymentMethod === "card") {
      const live = checkout.cardPaymentLink;
      body.innerHTML = `
        <p class="muted">${escapeHtml(t("amount"))}: <strong>${booking.amount} ${booking.currency}</strong></p>
        ${
          live
            ? `<p><a class="primary" href="${escapeHtml(live)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("cardLive"))}</a></p>
               <form id="card-ref-form" class="form-grid"><label class="full"><span>${escapeHtml(t("reference"))}</span><input name="reference" /></label>
               <div class="full"><button class="gold" type="submit">${escapeHtml(t("receipt"))}</button></div></form>`
            : ""
        }
        ${
          checkout.cardTestMode || !live
            ? `<div class="notice"><strong>${escapeHtml(t("cardTest"))}</strong><p>${escapeHtml(t("cardTestHelp"))}</p>
               <button class="primary" type="button" id="card-test-btn">${escapeHtml(t("cardTestPay"))}</button></div>`
            : ""
        }
        <div id="pay-result"></div>`;
    } else if (booking.paymentMethod === "bank") {
      body.innerHTML = `
        ${copyRow(t("bankName"), checkout.bankName)}
        ${copyRow(t("accountHolder"), checkout.accountHolder)}
        ${copyRow(t("iban"), checkout.iban)}
        ${copyRow(t("swift"), checkout.swift)}
        ${copyRow(t("reference"), checkout.paymentReference)}
        ${copyRow(t("amount"), `${booking.amount} ${booking.currency}`)}
        <form id="receipt-form" class="form-grid" style="margin-top:12px">
          <label class="full"><span>${escapeHtml(t("receipt"))}</span><input name="receiptNote" data-i18n-placeholder="receiptPlaceholder" placeholder="${escapeHtml(t("receiptPlaceholder"))}" required /></label>
          <div class="full"><button class="primary" type="submit">${escapeHtml(t("sendReceipt"))}</button></div>
        </form>
        <div id="pay-result"></div>`;
    } else {
      const wallet = checkout.walletAddress || "";
      body.innerHTML = `
        ${copyRow(t("cryptoNetwork"), checkout.cryptoNetwork)}
        ${copyRow(t("wallet"), wallet)}
        ${copyRow(t("amount"), `${booking.amount} ${booking.currency}`)}
        <div class="qr">${wallet ? `<img alt="QR" src="/api/qr.svg?data=${encodeURIComponent(wallet)}" />` : ""}</div>
        <form id="txid-form" class="form-grid">
          <label class="full"><span>${escapeHtml(t("txid"))}</span><input name="cryptoTxid" required /></label>
          <div class="full"><button class="primary" type="submit">${escapeHtml(t("sendTxid"))}</button></div>
        </form>
        <div id="pay-result"></div>`;
    }
    $("#pay-modal").classList.add("open");
  }

  function showPayResult(consultation) {
    const room = consultation.roomPath;
    $("#pay-result").innerHTML = `
      <p class="notice">${escapeHtml(t("waitingApproval"))}</p>
      ${
        room
          ? `<p>${escapeHtml(t("roomLink"))}: <a href="${escapeHtml(room)}">${escapeHtml(location.origin + room)}</a></p>`
          : ""
      }`;
  }

  async function loadAdmin() {
    if (!state.user || (state.user.role !== "consultant" && state.user.role !== "admin")) return;
    const data = await api("/api/admin/overview");
    const profileForm = $("#profile-form");
    profileForm.name.value = data.profile.name || "";
    profileForm.title.value = data.profile.title || "";
    profileForm.bio.value = data.profile.bio || "";
    profileForm.photoUrl.value = data.profile.photoUrl || "";
    profileForm.languages.value = (data.profile.languages || []).join(",");
    const payForm = $("#pay-form");
    ["cardPaymentLink", "bankName", "accountHolder", "iban", "swift", "usdtTrc20", "usdtErc20", "btc", "eth"].forEach((key) => {
      payForm[key].value = data.payments[key] || "";
    });
    payForm.cardTestMode.checked = data.payments.cardTestMode !== false;
    $("#admin-services").innerHTML = data.services
      .map(
        (service) => `<div class="booking-item">
          <strong>${escapeHtml(service.names.tr || service.names.en)}</strong>
          <div class="form-grid">
            <label>EUR <input data-svc="${service.id}" data-field="priceEur" type="number" value="${service.priceEur}" /></label>
            <label>USD <input data-svc="${service.id}" data-field="priceUsd" type="number" value="${service.priceUsd}" /></label>
            <label>TRY <input data-svc="${service.id}" data-field="priceTry" type="number" value="${service.priceTry}" /></label>
          </div>
          <div class="row-actions">
            <button class="ghost" type="button" data-save-svc="${service.id}">${escapeHtml(t("save"))}</button>
            <button class="ghost" type="button" data-del-svc="${service.id}">${escapeHtml(t("delete"))}</button>
          </div>
        </div>`
      )
      .join("");
    $("#admin-bookings").innerHTML = data.consultations
      .map((item) => {
        const link = `${location.origin}/oda/${item.roomCode}`;
        return `<div class="booking-item">
          <strong>${escapeHtml(item.clientName)}</strong> · ${escapeHtml(item.paymentMethod)} · ${escapeHtml(item.paymentStatus)} · ${escapeHtml(item.status)}
          <div class="muted">${escapeHtml(item.clientEmail || item.clientPhone || "")} · ${item.amount} ${item.currency}</div>
          <div class="muted">${escapeHtml(item.paymentReference || "")} ${escapeHtml(item.receiptNote || "")} ${escapeHtml(item.cryptoTxid || "")}</div>
          <div class="row-actions">
            <button class="primary" type="button" data-approve="${item.id}">${escapeHtml(t("approve"))}</button>
            <button class="ghost" type="button" data-copy="${escapeHtml(link)}">${escapeHtml(t("shareRoom"))}</button>
            <a class="gold" href="/oda/${encodeURIComponent(item.roomCode)}?rol=uzman">${escapeHtml(t("joinRoom"))}</a>
          </div>
        </div>`;
      })
      .join("");
  }

  async function refresh() {
    const data = await api("/api/bootstrap");
    state.profile = data.profile;
    state.services = data.services;
    state.payments = data.payments;
    state.user = data.user;
    state.consultantReady = data.consultantReady;
    renderProfile();
    renderServices();
    renderAuth();
    if (state.user) await loadAdmin();
  }

  function bind() {
    fillLangSwitch();
    window.SDI18n.apply(window.SDI18n.lang);
    updateShareLinks();
    $("#lang-switch").addEventListener("change", (event) => {
      window.SDI18n.apply(event.target.value, { updateUrl: true });
      $("#book-lang").value = event.target.value;
      renderProfile();
      renderServices();
      renderAuth();
      updateShareLinks();
    });
    document.addEventListener("sd:lang", () => {
      renderProfile();
      renderServices();
      renderAuth();
      updateShareLinks();
    });
    $("#share-native").addEventListener("click", async () => {
      const payload = sharePayload();
      if (navigator.share) {
        try {
          await navigator.share(payload);
          return;
        } catch (error) {
          if (error && error.name === "AbortError") return;
        }
      }
      copyText(payload.url);
      $("#share-copy").textContent = t("shareCopied");
    });
    $("#share-copy").addEventListener("click", () => {
      copyText(sharePayload().url);
      $("#share-copy").textContent = t("shareCopied");
    });
    $("#book-currency").addEventListener("change", renderServices);
    $("#book-lang").value = window.SDI18n.lang;

    $("#pay-methods").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-pay]");
      if (!btn) return;
      state.payMethod = btn.dataset.pay;
      [...$("#pay-methods").children].forEach((el) => el.classList.toggle("active", el === btn));
      $("#crypto-network-wrap").classList.toggle("hidden", state.payMethod !== "crypto");
    });

    $("#service-grid").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-book]");
      if (!btn) return;
      $("#book-service").value = btn.dataset.book;
      $("#randevu").scrollIntoView({ behavior: "smooth" });
    });

    $("#book-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      try {
        const data = await api("/api/consultations", {
          method: "POST",
          body: {
            clientName: form.get("clientName"),
            clientEmail: form.get("clientEmail"),
            clientPhone: form.get("clientPhone"),
            clientLanguage: form.get("clientLanguage"),
            serviceId: form.get("serviceId"),
            consultationType: form.get("consultationType"),
            scheduledSlot: form.get("scheduledSlot"),
            currency: form.get("currency"),
            paymentMethod: state.payMethod,
            cryptoNetwork: form.get("cryptoNetwork"),
          },
        });
        state.booking = data.consultation;
        state.checkout = data.checkout;
        openPayModal();
      } catch (error) {
        alert(error.message);
      }
    });

    $("#pay-close").addEventListener("click", () => $("#pay-modal").classList.remove("open"));
    $("#pay-modal").addEventListener("click", async (event) => {
      const copyBtn = event.target.closest("[data-copy]");
      if (copyBtn) copyText(copyBtn.dataset.copy);
      if (event.target.id === "card-test-btn") {
        const data = await api(`/api/consultations/${state.booking.id}/card-test`, { method: "POST", body: {} });
        showPayResult(data.consultation);
      }
    });
    $("#pay-body").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const payload = Object.fromEntries(form.entries());
      const data = await api(`/api/consultations/${state.booking.id}/payment-notice`, { method: "POST", body: payload });
      showPayResult(data.consultation);
    });

    $("#auth-toggle").addEventListener("click", () => {
      state.authMode = state.authMode === "login" ? "register" : "login";
      renderAuth();
    });
    $("#setup-btn").addEventListener("click", async () => {
      const form = $("#auth-form");
      try {
        await api("/api/setup", {
          method: "POST",
          body: { name: form.name.value, email: form.email.value, password: form.password.value, language: window.SDI18n.lang },
        });
        await refresh();
      } catch (error) {
        alert(error.message);
      }
    });
    $("#auth-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const path = state.authMode === "register" && state.consultantReady ? "/api/register" : "/api/login";
      try {
        if (state.authMode === "register" && !state.consultantReady) {
          await api("/api/setup", {
            method: "POST",
            body: { name: form.name.value, email: form.email.value, password: form.password.value, language: window.SDI18n.lang },
          });
        } else {
          await api(path, {
            method: "POST",
            body: { name: form.name.value, email: form.email.value, password: form.password.value, language: window.SDI18n.lang },
          });
        }
        await refresh();
      } catch (error) {
        alert(error.message);
      }
    });
    $("#logout-btn").addEventListener("click", async () => {
      await api("/api/logout", { method: "POST", body: {} });
      state.user = null;
      await refresh();
    });

    $("#profile-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      await api("/api/admin/profile", {
        method: "PUT",
        body: {
          name: form.name.value,
          title: form.title.value,
          bio: form.bio.value,
          photoUrl: form.photoUrl.value,
          languages: form.languages.value.split(",").map((item) => item.trim()).filter(Boolean),
        },
      });
      await refresh();
    });
    $("#pay-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      await api("/api/admin/payments", {
        method: "PUT",
        body: {
          cardPaymentLink: form.cardPaymentLink.value,
          cardTestMode: form.cardTestMode.checked,
          bankName: form.bankName.value,
          accountHolder: form.accountHolder.value,
          iban: form.iban.value,
          swift: form.swift.value,
          usdtTrc20: form.usdtTrc20.value,
          usdtErc20: form.usdtErc20.value,
          btc: form.btc.value,
          eth: form.eth.value,
          deeplKey: form.deeplKey.value,
          openaiKey: form.openaiKey.value,
        },
      });
      alert(t("saved"));
    });
    $("#service-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      await api("/api/admin/services", {
        method: "POST",
        body: {
          names: { tr: form.nameTr.value, en: form.nameEn.value || form.nameTr.value },
          descriptions: { tr: form.nameTr.value, en: form.nameEn.value || form.nameTr.value },
          priceEur: Number(form.priceEur.value || 0),
          priceUsd: Number(form.priceUsd.value || 0),
          priceTry: Number(form.priceTry.value || 0),
        },
      });
      form.reset();
      await refresh();
    });
    $("#admin-services").addEventListener("click", async (event) => {
      const saveId = event.target.dataset.saveSvc;
      const delId = event.target.dataset.delSvc;
      if (saveId) {
        const fields = [...document.querySelectorAll(`[data-svc="${saveId}"]`)];
        const body = {};
        fields.forEach((input) => {
          body[input.dataset.field] = Number(input.value);
        });
        await api(`/api/admin/services/${saveId}`, { method: "PUT", body });
        await refresh();
      }
      if (delId) {
        await api(`/api/admin/services/${delId}`, { method: "DELETE" });
        await refresh();
      }
    });
    $("#admin-bookings").addEventListener("click", async (event) => {
      const copyBtn = event.target.closest("[data-copy]");
      if (copyBtn) copyText(copyBtn.dataset.copy);
      const id = event.target.dataset.approve;
      if (id) {
        await api(`/api/admin/consultations/${id}/approve`, { method: "POST", body: {} });
        await loadAdmin();
      }
    });

    $("#demo-btn").addEventListener("click", async () => {
      const data = await api("/api/demo-room", { method: "POST", body: { clientLanguage: window.SDI18n.lang } });
      location.href = data.consultantPath;
    });

    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      state.deferredInstall = event;
    });
    $("#install-btn").addEventListener("click", async () => {
      if (state.deferredInstall) {
        state.deferredInstall.prompt();
        await state.deferredInstall.userChoice;
        state.deferredInstall = null;
      } else {
        alert(t("install"));
      }
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }

  bind();
  refresh().catch((error) => console.error(error));
})();
