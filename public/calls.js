(function () {
  const STUN = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" },
    ],
  };

  const callState = {
    pc: null,
    localStream: null,
    remoteStream: null,
    callId: null,
    chatId: null,
    kind: "audio",
    role: null,
    peer: null,
    status: "idle",
    startedAt: 0,
    timer: null,
    pendingIce: [],
    facingMode: "user",
    muted: false,
    cameraOff: false,
    ringtone: null,
    vibrateTimer: null,
    offlinePending: false,
  };

  function app() {
    return window.SohbetApp;
  }

  function $(sel) {
    return document.querySelector(sel);
  }

  function toast(text) {
    app()?.toast(text);
  }

  function haptic(pattern) {
    app()?.haptic(pattern);
  }

  function stopVibrate() {
    try { navigator.vibrate?.(0); } catch { /* unsupported */ }
    clearInterval(callState.vibrateTimer);
    callState.vibrateTimer = null;
  }

  function startCallVibrate() {
    stopVibrate();
    haptic([400, 180, 400, 180, 400]);
    callState.vibrateTimer = setInterval(() => haptic([400, 180, 400, 180, 400]), 1600);
  }

  function stopRingtone() {
    if (!callState.ringtone) return;
    try { callState.ringtone.stop(); } catch { /* already stopped */ }
    callState.ringtone = null;
  }

  function startRingtone() {
    stopRingtone();
    if (window.SohbetApp?.state?.sound === false) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.connect(ctx.destination);
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = 440;
      osc.connect(gain);
      osc.start();
      const beep = () => {
        const t = ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.08, t + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      };
      beep();
      const iv = setInterval(beep, 1400);
      ctx.resume().catch(() => {});
      callState.ringtone = {
        stop() {
          clearInterval(iv);
          try { osc.stop(); } catch { /* ignore */ }
          ctx.close().catch(() => {});
        },
      };
    } catch {
      // Autoplay or AudioContext may be blocked; visual ringing still works.
    }
  }

  function overlay() {
    return $("#call-overlay");
  }

  function setOverlay(html) {
    const el = overlay();
    el.hidden = false;
    el.innerHTML = html;
  }

  function hideOverlay() {
    const el = overlay();
    el.hidden = true;
    el.innerHTML = "";
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function peerCard(person, subtitle) {
    const name = person?.displayName || "Kişi";
    return `
      <div class="call-peer">
        ${app().avatarHtml(person || { displayName: name }, "call-avatar")}
        <h2>${app().escapeHtml(name)}</h2>
        <p>${app().escapeHtml(subtitle)}</p>
      </div>`;
  }

  function outgoingStatus() {
    return callState.offlinePending
      ? "Çevrimdışı — bildirim gönderildi, yanıt bekleniyor..."
      : "Aranıyor...";
  }

  function peerTelHref() {
    return app()?.telHref?.(callState.peer?.phone) || "";
  }

  function renderOutgoing() {
    const label = callState.kind === "video" ? "Görüntülü arama" : "Sesli arama";
    const tel = peerTelHref();
    setOverlay(`
      <div class="call-screen ringing">
        ${peerCard(callState.peer, outgoingStatus())}
        <p class="call-kind">${label}</p>
        <div class="call-actions">
          ${tel ? `<a class="call-btn tel" id="call-tel" href="${tel}">Normal Hattan Ara</a>` : ""}
          <button type="button" class="call-btn hang" id="call-cancel">Kapat / İptal</button>
        </div>
      </div>`);
    $("#call-cancel").onclick = () => hangup("cancel");
  }

  function renderIncoming() {
    const label = callState.kind === "video" ? "Görüntülü arama" : "Sesli arama";
    setOverlay(`
      <div class="call-screen incoming">
        <p class="call-kind">Gelen Arama</p>
        ${peerCard(callState.peer, label)}
        <div class="call-actions split">
          <button type="button" class="call-btn decline" id="call-decline">Reddet</button>
          <button type="button" class="call-btn accept" id="call-accept">Kabul Et</button>
        </div>
      </div>`);
    $("#call-decline").onclick = () => {
      app().state.socket?.emit("call:decline", { callId: callState.callId });
      cleanup("declined");
      toast("Arama reddedildi.");
    };
    $("#call-accept").onclick = () => acceptIncoming().catch((err) => {
      toast(err.message);
      hangup("error");
    });
  }

  function renderActive() {
    const video = callState.kind === "video";
    setOverlay(`
      <div class="call-screen active ${video ? "video" : "audio"}">
        ${video
          ? `<video id="remote-video" class="remote-video" autoplay playsinline></video>
             <video id="local-video" class="local-video" autoplay playsinline muted></video>`
          : `<div class="audio-stage">${peerCard(callState.peer, "Bağlandı")}</div>`}
        <div class="call-top">
          <strong>${app().escapeHtml(callState.peer?.displayName || "Arama")}</strong>
          <span id="call-timer">0:00</span>
        </div>
        <div class="call-actions">
          <button type="button" class="call-btn" id="call-mute">Sessiz</button>
          ${video ? `<button type="button" class="call-btn" id="call-camera">Kamera</button>
          <button type="button" class="call-btn" id="call-flip">Çevir</button>` : ""}
          <button type="button" class="call-btn hang" id="call-hangup">Kapat</button>
        </div>
      </div>`);
    bindLocalRemoteMedia();
    $("#call-mute").onclick = toggleMute;
    $("#call-hangup").onclick = () => hangup("local");
    if (video) {
      $("#call-camera").onclick = toggleCamera;
      $("#call-flip").onclick = () => switchCamera().catch((err) => toast(err.message));
    }
    startTimer();
  }

  function bindLocalRemoteMedia() {
    const remote = $("#remote-video");
    const local = $("#local-video");
    if (remote && callState.remoteStream) remote.srcObject = callState.remoteStream;
    if (local && callState.localStream) local.srcObject = callState.localStream;
  }

  function startTimer() {
    clearInterval(callState.timer);
    callState.startedAt = Date.now();
    callState.timer = setInterval(() => {
      const el = $("#call-timer");
      if (el) el.textContent = formatDuration(Date.now() - callState.startedAt);
    }, 500);
  }

  async function getMedia(kind) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Bu tarayıcı kamera veya mikrofonu desteklemiyor.");
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === "video" ? { facingMode: callState.facingMode } : false,
      });
    } catch (err) {
      if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
        throw new Error("Kamera veya mikrofon izni verilmedi.");
      }
      if (err && err.name === "NotFoundError") {
        throw new Error("Kamera veya mikrofon bulunamadı.");
      }
      throw new Error("Kamera veya mikrofon açılamadı.");
    }
  }

  function createPeer() {
    const pc = new RTCPeerConnection(STUN);
    callState.remoteStream = new MediaStream();
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        app().state.socket?.emit("call:ice", { callId: callState.callId, candidate: event.candidate });
      }
    };
    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => callState.remoteStream.addTrack(track));
      bindLocalRemoteMedia();
    };
    pc.onconnectionstatechange = () => {
      if (["failed", "disconnected"].includes(pc.connectionState) && callState.status === "active") {
        toast("Bağlantı kesildi.");
        hangup("disconnect");
      }
    };
    if (callState.localStream) {
      for (const track of callState.localStream.getTracks()) pc.addTrack(track, callState.localStream);
    }
    callState.pc = pc;
    return pc;
  }

  async function flushIce() {
    if (!callState.pc?.remoteDescription) return;
    const queued = callState.pendingIce.splice(0);
    for (const candidate of queued) {
      try { await callState.pc.addIceCandidate(candidate); } catch { /* ignore stale */ }
    }
  }

  function cleanup() {
    stopRingtone();
    stopVibrate();
    clearInterval(callState.timer);
    callState.timer = null;
    if (callState.pc) {
      callState.pc.onicecandidate = null;
      callState.pc.ontrack = null;
      callState.pc.close();
    }
    callState.pc = null;
    if (callState.localStream) {
      for (const track of callState.localStream.getTracks()) track.stop();
    }
    callState.localStream = null;
    callState.remoteStream = null;
    callState.pendingIce = [];
    callState.callId = null;
    callState.status = "idle";
    callState.role = null;
    callState.offlinePending = false;
    hideOverlay();
    updateHeaderButtons();
  }

  function hangup() {
    if (callState.callId) {
      app().state.socket?.emit("call:hangup", { callId: callState.callId });
    }
    cleanup();
  }

  async function startCall(kind) {
    app()?.stopSpeech?.();
    const chat = app().activeChat();
    if (!chat || chat.type !== "direct" || !chat.peer) {
      toast("Arama yalnızca birebir sohbette yapılabilir.");
      return;
    }
    if (callState.status !== "idle") {
      toast("Zaten bir aramadasınız.");
      return;
    }
    const offline = navigator.onLine === false || app()?.state?.offline || !app()?.state?.socket?.connected;
    if (offline) {
      app()?.promptOfflineCall?.(kind);
      return;
    }
    try {
      callState.kind = kind;
      callState.chatId = chat.id;
      callState.peer = chat.peer;
      callState.role = "caller";
      callState.callId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
      callState.status = "outgoing";
      callState.offlinePending = chat.peer?.online === false;
      callState.localStream = await getMedia(kind);
      renderOutgoing();
      app().state.socket?.emit("call:invite", { callId: callState.callId, chatId: chat.id, kind });
    } catch (err) {
      cleanup();
      toast(err.message);
    }
  }

  async function acceptIncoming() {
    stopRingtone();
    stopVibrate();
    callState.localStream = await getMedia(callState.kind);
    callState.status = "active";
    app().state.socket?.emit("call:accept", { callId: callState.callId });
    createPeer();
    renderActive();
  }

  async function onAccepted() {
    if (callState.role !== "caller") return;
    callState.status = "active";
    const pc = createPeer();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    app().state.socket?.emit("call:offer", { callId: callState.callId, sdp: pc.localDescription });
    renderActive();
  }

  async function onOffer(payload) {
    if (payload.callId !== callState.callId) return;
    if (!callState.pc) createPeer();
    await callState.pc.setRemoteDescription(payload.sdp);
    await flushIce();
    const answer = await callState.pc.createAnswer();
    await callState.pc.setLocalDescription(answer);
    app().state.socket?.emit("call:answer", { callId: callState.callId, sdp: callState.pc.localDescription });
  }

  async function onAnswer(payload) {
    if (payload.callId !== callState.callId || !callState.pc) return;
    await callState.pc.setRemoteDescription(payload.sdp);
    await flushIce();
  }

  async function onIce(payload) {
    if (payload.callId !== callState.callId || !payload.candidate) return;
    if (!callState.pc || !callState.pc.remoteDescription) {
      callState.pendingIce.push(payload.candidate);
      return;
    }
    try { await callState.pc.addIceCandidate(payload.candidate); } catch { /* ignore */ }
  }

  function toggleMute() {
    callState.muted = !callState.muted;
    callState.localStream?.getAudioTracks().forEach((track) => { track.enabled = !callState.muted; });
    const btn = $("#call-mute");
    if (btn) btn.textContent = callState.muted ? "Sesi Aç" : "Sessiz";
  }

  function toggleCamera() {
    callState.cameraOff = !callState.cameraOff;
    callState.localStream?.getVideoTracks().forEach((track) => { track.enabled = !callState.cameraOff; });
    const btn = $("#call-camera");
    if (btn) btn.textContent = callState.cameraOff ? "Kamerayı Aç" : "Kamera";
  }

  async function switchCamera() {
    if (callState.kind !== "video") return;
    callState.facingMode = callState.facingMode === "user" ? "environment" : "user";
    const next = await getMedia("video");
    const newTrack = next.getVideoTracks()[0];
    const oldTrack = callState.localStream.getVideoTracks()[0];
    if (oldTrack) {
      callState.localStream.removeTrack(oldTrack);
      oldTrack.stop();
    }
    callState.localStream.addTrack(newTrack);
    const sender = callState.pc?.getSenders().find((item) => item.track && item.track.kind === "video");
    if (sender) await sender.replaceTrack(newTrack);
    next.getAudioTracks().forEach((track) => track.stop());
    bindLocalRemoteMedia();
  }

  function updateHeaderButtons() {
    const chat = app()?.activeChat();
    const show = Boolean(chat && chat.type === "direct");
    const voice = $("#voice-call-btn");
    const video = $("#video-call-btn");
    if (voice) voice.hidden = !show;
    if (video) video.hidden = !show;
    app()?.updateCallFallbackUi?.();
  }

  function bindSocket(socket) {
    socket.on("call:ringing", (payload) => {
      if (payload.callId !== callState.callId) return;
      callState.status = "outgoing";
      callState.offlinePending = Boolean(payload.offline);
      if (callState.role === "caller") renderOutgoing();
    });
    socket.on("call:incoming", (payload) => {
      if (callState.status !== "idle") {
        socket.emit("call:decline", { callId: payload.callId });
        return;
      }
      callState.callId = payload.callId;
      callState.chatId = payload.chatId;
      callState.kind = payload.kind;
      callState.peer = payload.from;
      callState.role = "callee";
      callState.status = "incoming";
      app()?.stopSpeech?.();
      renderIncoming();
      startRingtone();
      startCallVibrate();
    });
    socket.on("call:accepted", () => {
      stopRingtone();
      stopVibrate();
      onAccepted().catch((err) => {
        toast(err.message || "Arama bağlanamadı.");
        hangup();
      });
    });
    socket.on("call:offer", (payload) => onOffer(payload).catch(() => hangup()));
    socket.on("call:answer", (payload) => onAnswer(payload).catch(() => hangup()));
    socket.on("call:ice", (payload) => onIce(payload));
    socket.on("call:ended", (payload) => {
      if (callState.callId && payload.callId !== callState.callId) return;
      const reason = payload.reason
        || (payload.status === "declined" ? "Arama reddedildi."
          : payload.status === "busy" ? "Kişi şu anda başka bir aramada."
            : payload.status === "unavailable" ? "Kişi çevrimdışı. Arama yapılamadı."
              : payload.status === "missed" ? "Yanıt verilmedi"
                : payload.status === "ended" ? "Arama sonlandı."
                  : "Arama sonlandı.");
      cleanup();
      if (payload.status !== "ended") toast(reason);
    });
    socket.on("call:busy-notice", () => {
      toast("Cevapsız arama: şu anda meşgulsünüz.");
    });
  }

  window.SohbetCalls = {
    startCall,
    hangup,
    bindSocket,
    updateHeaderButtons,
    inCall: () => callState.status !== "idle",
  };
})();
