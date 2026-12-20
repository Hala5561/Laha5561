(() => {
  const token = location.pathname.split("/").filter(Boolean).pop();
  const consent = document.getElementById("consent");
  const live = document.getElementById("live");
  const startBtn = document.getElementById("start-btn");
  const stopBtn = document.getElementById("stop-btn");
  const switchBtn = document.getElementById("switch-cam");
  const audioBtn = document.getElementById("toggle-audio");
  const preview = document.getElementById("preview");
  const cameraName = document.getElementById("camera-name");
  const consentError = document.getElementById("consent-error");
  const liveStatus = document.getElementById("live-status");
  const qualitySelect = document.getElementById("quality-select");
  const qualityLive = document.getElementById("quality-live");

  const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  let facingMode = "environment";
  let audioEnabled = false;
  let mediaStream = null;
  let socket = null;
  const peers = new Map();

  const QUALITY = {
    1080: { width: { ideal: 1920, min: 1280 }, height: { ideal: 1080, min: 720 }, frameRate: { ideal: 30 } },
    720: { width: { ideal: 1280, min: 960 }, height: { ideal: 720, min: 540 }, frameRate: { ideal: 30 } },
    480: { width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
  };

  function currentQuality() {
    return QUALITY[qualitySelect.value] || QUALITY[1080];
  }

  function showError(message) {
    consentError.hidden = false;
    consentError.textContent = message;
  }

  async function loadInfo() {
    const response = await fetch(`/api/yayin/${encodeURIComponent(token)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      cameraName.textContent = data.error || "Yayın bağlantısı geçersiz.";
      startBtn.disabled = true;
      return;
    }
    cameraName.textContent = `Kamera: ${data.camera.name}`;
  }

  async function openMedia() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
    }
    const video = { facingMode, ...currentQuality() };
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video,
        audio: audioEnabled,
      });
    } catch {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: audioEnabled,
      });
    }
    preview.srcObject = mediaStream;
    await preview.play().catch(() => {});
  }

  function wsUrl() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${location.host}/ws`;
  }

  function send(payload) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }

  function closePeer(viewerId) {
    const pc = peers.get(viewerId);
    if (pc) {
      pc.close();
      peers.delete(viewerId);
    }
  }

  async function applyBitrate(pc) {
    const sender = pc.getSenders().find((item) => item.track && item.track.kind === "video");
    if (!sender || !sender.getParameters) return;
    const params = sender.getParameters();
    if (!params.encodings || !params.encodings.length) params.encodings = [{}];
    const quality = qualitySelect.value;
    params.encodings[0].maxBitrate = quality === "480" ? 800_000 : quality === "720" ? 2_000_000 : 4_000_000;
    params.encodings[0].maxFramerate = quality === "480" ? 24 : 30;
    try {
      await sender.setParameters(params);
    } catch {
      // some browsers reject bitrate changes before negotiation finishes
    }
  }

  async function createOffer(viewerId) {
    closePeer(viewerId);
    const pc = new RTCPeerConnection({ iceServers });
    peers.set(viewerId, pc);
    mediaStream.getTracks().forEach((track) => pc.addTrack(track, mediaStream));
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        send({ type: "ice", viewerId, candidate: event.candidate });
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await applyBitrate(pc);
    send({ type: "offer", viewerId, sdp: pc.localDescription });
    liveStatus.textContent = "İzleyici bağlandı, canlı yayın sürüyor.";
  }

  function connectSocket() {
    socket = new WebSocket(wsUrl());
    socket.addEventListener("open", () => {
      send({ type: "join", role: "publisher", token });
    });
    socket.addEventListener("message", async (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "joined") {
        liveStatus.textContent = "Yayın hazır. Panelden izlenebilir.";
      } else if (message.type === "viewer-joined") {
        await createOffer(message.viewerId);
      } else if (message.type === "viewer-left") {
        closePeer(message.viewerId);
        liveStatus.textContent = "İzleyici ayrıldı. Yayın devam ediyor.";
      } else if (message.type === "answer") {
        const pc = peers.get(message.viewerId);
        if (pc) {
          await pc.setRemoteDescription(message.sdp);
          await applyBitrate(pc);
        }
      } else if (message.type === "ice") {
        const pc = peers.get(message.viewerId);
        if (pc && message.candidate) {
          await pc.addIceCandidate(message.candidate).catch(() => {});
        }
      } else if (message.type === "stopped" || message.type === "error") {
        liveStatus.textContent = message.reason || message.error || "Yayın durdu.";
        stopBroadcast(false);
      }
    });
    socket.addEventListener("close", () => {
      if (!live.hidden) liveStatus.textContent = "Sinyal bağlantısı kapandı.";
    });
  }

  async function startBroadcast() {
    consentError.hidden = true;
    try {
      await openMedia();
    } catch (error) {
      showError("Kamera izni alınamadı. Tarayıcı ayarlarından izin verip yeniden deneyin.");
      return;
    }
    qualityLive.value = qualitySelect.value;
    consent.hidden = true;
    live.hidden = false;
    connectSocket();
  }

  function stopBroadcast(notify = true) {
    peers.forEach((pc) => pc.close());
    peers.clear();
    if (socket) {
      socket.close();
      socket = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
    preview.srcObject = null;
    live.hidden = true;
    consent.hidden = false;
    if (notify) liveStatus.textContent = "Yayın durduruldu.";
  }

  async function changeQuality(value) {
    qualitySelect.value = value;
    qualityLive.value = value;
    if (!mediaStream) return;
    try {
      await openMedia();
      for (const viewerId of peers.keys()) {
        await createOffer(viewerId);
      }
      liveStatus.textContent = `Kalite güncellendi: ${value}p`;
    } catch {
      liveStatus.textContent = "Kalite değiştirilemedi.";
    }
  }

  startBtn.addEventListener("click", startBroadcast);
  stopBtn.addEventListener("click", () => stopBroadcast(true));
  qualitySelect.addEventListener("change", () => {
    qualityLive.value = qualitySelect.value;
  });
  qualityLive.addEventListener("change", () => changeQuality(qualityLive.value));
  switchBtn.addEventListener("click", async () => {
    facingMode = facingMode === "environment" ? "user" : "environment";
    try {
      await openMedia();
      for (const viewerId of peers.keys()) {
        await createOffer(viewerId);
      }
    } catch {
      liveStatus.textContent = "Kamera değiştirilemedi.";
    }
  });
  audioBtn.addEventListener("click", async () => {
    audioEnabled = !audioEnabled;
    audioBtn.textContent = audioEnabled ? "Ses: Açık" : "Ses: Kapalı";
    try {
      await openMedia();
      for (const viewerId of peers.keys()) {
        await createOffer(viewerId);
      }
    } catch {
      audioEnabled = !audioEnabled;
      audioBtn.textContent = audioEnabled ? "Ses: Açık" : "Ses: Kapalı";
      liveStatus.textContent = "Ses açılamadı.";
    }
  });

  loadInfo().catch(() => {
    cameraName.textContent = "Yayın bilgisi alınamadı.";
    startBtn.disabled = true;
  });
})();
