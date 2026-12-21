(function () {
  const t = (key) => window.SDI18n.t(key);
  const roomCode = decodeURIComponent(location.pathname.split("/").pop() || "").toUpperCase();
  const params = new URLSearchParams(location.search);
  const state = {
    role: params.get("rol") === "uzman" ? "consultant" : "client",
    lang: window.SDI18n.lang,
    consultation: null,
    ws: null,
    pc: null,
    localStream: null,
    peerId: null,
    recognition: null,
    voiceOn: false,
    ttsMuted: false,
    camOn: true,
    micOn: true,
  };

  const $ = (sel) => document.querySelector(sel);

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function speak(text, lang) {
    if (state.ttsMuted || !text || !window.speechSynthesis) return;
    const utter = new SpeechSynthesisUtterance(text);
    const target = window.SDI18n.speechLang(lang);
    utter.lang = target;
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((voice) => voice.lang === target) || voices.find((voice) => voice.lang.startsWith(lang));
    if (match) utter.voice = match;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  }

  function renderMessage(msg, target) {
    const mine = msg.senderRole === state.role;
    const translated = mine ? msg.originalText : msg.translatedText || msg.originalText;
    const original = msg.originalText;
    const el = document.createElement("div");
    el.className = `bubble${mine ? " me" : ""}`;
    el.innerHTML = `<div class="tr">${escapeHtml(translated)}</div>
      <div class="og">${escapeHtml(t("original"))}: ${escapeHtml(original)}</div>
      <button class="ghost" type="button" data-speak="${escapeHtml(translated)}" data-lang="${escapeHtml(mine ? msg.originalLang : msg.translatedLang)}">${escapeHtml(t("speak"))}</button>`;
    target.appendChild(el);
    target.scrollTop = target.scrollHeight;
  }

  function setSubtitles(original, translated) {
    $("#sub-orig").textContent = original ? `${t("original")}: ${original}` : "";
    $("#sub-tr").textContent = translated ? `${t("translated")}: ${translated}` : "";
  }

  function send(payload) {
    if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(payload));
  }

  function connectWs() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    state.ws = new WebSocket(`${proto}://${location.host}/ws`);
    state.ws.addEventListener("open", () => {
      send({
        type: "join",
        roomCode,
        role: state.role,
        lang: $("#spoken-lang").value || state.lang,
        name: state.role === "consultant" ? t("consultantRole") : t("clientRole"),
      });
    });
    state.ws.addEventListener("message", async (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === "error") {
        $("#room-error").classList.remove("hidden");
        $("#room-error").textContent = msg.error;
        return;
      }
      if (msg.type === "joined") {
        state.peerId = msg.peerId;
        $("#peer-status").textContent = msg.peers.length > 1 ? t("connected") : t("waitingPeer");
      }
      if (msg.type === "peer-joined") $("#peer-status").textContent = t("connected");
      if (msg.type === "peer-left") $("#peer-status").textContent = t("waitingPeer");
      if (msg.type === "chat") renderMessage(msg, $("#chat-log"));
      if (msg.type === "voice") {
        renderMessage(msg, $("#voice-log"));
        const incoming = msg.senderRole !== state.role;
        const shown = incoming ? msg.translatedText : msg.originalText;
        setSubtitles(msg.originalText, incoming ? msg.translatedText : msg.originalText);
        if (incoming) speak(msg.translatedText, msg.translatedLang);
        else setSubtitles(msg.originalText, shown);
      }
      if (msg.type === "offer") await onOffer(msg);
      if (msg.type === "answer" && state.pc) await state.pc.setRemoteDescription(msg.sdp);
      if (msg.type === "ice" && state.pc && msg.candidate) {
        try { await state.pc.addIceCandidate(msg.candidate); } catch {}
      }
      if (msg.type === "hangup") hangup(false);
    });
  }

  function createPeer() {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] });
    pc.onicecandidate = (event) => {
      if (event.candidate) send({ type: "ice", candidate: event.candidate });
    };
    pc.ontrack = (event) => {
      $("#remote-video").srcObject = event.streams[0];
    };
    if (state.localStream) state.localStream.getTracks().forEach((track) => pc.addTrack(track, state.localStream));
    state.pc = pc;
    return pc;
  }

  async function startMedia() {
    const quality = $("#quality").value === "1080" ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
    state.localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: { width: { ideal: quality.width }, height: { ideal: quality.height } },
    });
    $("#local-video").srcObject = state.localStream;
  }

  async function startCall() {
    try {
      if (!state.localStream) await startMedia();
      const pc = state.pc || createPeer();
      if (state.role === "consultant") {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send({ type: "offer", sdp: pc.localDescription });
      }
    } catch (error) {
      $("#peer-status").textContent = error.message;
    }
  }

  async function onOffer(msg) {
    if (!state.localStream) {
      try { await startMedia(); } catch {}
    }
    const pc = state.pc || createPeer();
    await pc.setRemoteDescription(msg.sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    send({ type: "answer", sdp: pc.localDescription });
  }

  function hangup(notify) {
    if (notify) send({ type: "hangup" });
    if (state.pc) state.pc.close();
    state.pc = null;
    if (state.localStream) state.localStream.getTracks().forEach((track) => track.stop());
    state.localStream = null;
    $("#local-video").srcObject = null;
    $("#remote-video").srcObject = null;
  }

  function startRecognition() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = window.SDI18n.speechLang($("#spoken-lang").value);
    rec.onresult = (event) => {
      let finalText = "";
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += piece;
        else interim += piece;
      }
      if (interim) setSubtitles(interim, "");
      if (finalText.trim()) send({ type: "voice", text: finalText.trim(), lang: $("#spoken-lang").value });
    };
    rec.onend = () => {
      if (state.voiceOn) rec.start();
    };
    rec.start();
    state.recognition = rec;
  }

  function stopRecognition() {
    if (state.recognition) {
      state.recognition.onend = null;
      state.recognition.stop();
      state.recognition = null;
    }
  }

  function updateVoiceButtons() {
    $("#voice-toggle").textContent = `${t("liveVoice")} (${state.voiceOn ? t("liveOn") : t("liveOff")})`;
    $("#tts-toggle").textContent = state.ttsMuted ? t("unmuteTranslated") : t("muteTranslated");
  }

  async function boot() {
    window.SDI18n.apply(window.SDI18n.lang);
    $("#lang-switch").innerHTML = window.SDI18n.LANGS.map((lang) => `<option value="${lang.id}">${lang.label}</option>`).join("");
    $("#spoken-lang").innerHTML = window.SDI18n.LANGS.map((lang) => `<option value="${lang.id}">${lang.label}</option>`).join("");
    $("#lang-switch").value = window.SDI18n.lang;
    $("#spoken-lang").value = window.SDI18n.lang;
    $("#room-code").textContent = roomCode;
    updateVoiceButtons();

    $("#lang-switch").addEventListener("change", (event) => {
      window.SDI18n.apply(event.target.value);
      updateVoiceButtons();
    });
    $("#spoken-lang").addEventListener("change", () => {
      send({ type: "lang", lang: $("#spoken-lang").value });
      if (state.voiceOn) {
        stopRecognition();
        startRecognition();
      }
    });

    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}`, { credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) {
        $("#room-error").classList.remove("hidden");
        $("#room-error").textContent = data.error || t("missingRoom");
        $("#room-main").classList.add("hidden");
        return;
      }
      state.consultation = data.consultation;
      if (data.roleHint === "consultant" && params.get("rol") !== "danisan") state.role = "consultant";
      (data.messages || []).forEach((msg) => renderMessage(msg, msg.kind === "voice" ? $("#voice-log") : $("#chat-log")));
    } catch {
      $("#room-error").classList.remove("hidden");
      $("#room-error").textContent = t("missingRoom");
      return;
    }

    connectWs();

    $("#tab-chat").addEventListener("click", () => {
      $("#chat-pane").classList.remove("hidden");
      $("#video-pane").classList.add("hidden");
      $("#tab-chat").classList.add("active");
      $("#tab-video").classList.remove("active");
    });
    $("#tab-video").addEventListener("click", () => {
      $("#video-pane").classList.remove("hidden");
      $("#chat-pane").classList.add("hidden");
      $("#tab-video").classList.add("active");
      $("#tab-chat").classList.remove("active");
    });
    $("#chat-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const text = $("#chat-input").value.trim();
      if (!text) return;
      send({ type: "chat", text, lang: $("#spoken-lang").value });
      $("#chat-input").value = "";
    });
    $("#chat-log").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-speak]");
      if (btn) speak(btn.dataset.speak, btn.dataset.lang);
    });
    $("#voice-log").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-speak]");
      if (btn) speak(btn.dataset.speak, btn.dataset.lang);
    });
    $("#voice-toggle").addEventListener("click", () => {
      state.voiceOn = !state.voiceOn;
      if (state.voiceOn) startRecognition();
      else stopRecognition();
      updateVoiceButtons();
    });
    $("#tts-toggle").addEventListener("click", () => {
      state.ttsMuted = !state.ttsMuted;
      if (state.ttsMuted) window.speechSynthesis?.cancel();
      updateVoiceButtons();
    });
    $("#type-speak-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const text = $("#type-speak-input").value.trim();
      if (!text) return;
      send({ type: "voice", text, lang: $("#spoken-lang").value });
      $("#type-speak-input").value = "";
    });
    $("#start-call").addEventListener("click", startCall);
    $("#hangup").addEventListener("click", () => hangup(true));
    $("#toggle-cam").addEventListener("click", () => {
      state.camOn = !state.camOn;
      state.localStream?.getVideoTracks().forEach((track) => {
        track.enabled = state.camOn;
      });
      $("#toggle-cam").textContent = state.camOn ? t("camOn") : t("camOff");
    });
    $("#toggle-mic").addEventListener("click", () => {
      state.micOn = !state.micOn;
      state.localStream?.getAudioTracks().forEach((track) => {
        track.enabled = state.micOn;
      });
      $("#toggle-mic").textContent = state.micOn ? t("micOn") : t("micOff");
    });
  }

  boot();
})();
