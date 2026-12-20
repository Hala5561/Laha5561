import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TINY_JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(base, tries = 50) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return response.json();
    } catch {
      // retry
    }
    await wait(120);
  }
  throw new Error("server did not become healthy");
}

function cookieFrom(response) {
  const raw = response.headers.getSetCookie?.() || [];
  const header = raw[0] || response.headers.get("set-cookie") || "";
  return header.split(";")[0];
}

async function json(base, pathname, { method = "GET", body, cookie } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { response, data, cookie: cookieFrom(response) };
}

function startServer(port, dataDir) {
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      DATABASE_URL: "",
      SESSION_SECRET: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return child;
}

function waitForMessage(socket, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("websocket timeout")), timeoutMs);
    const onMessage = (raw) => {
      const message = JSON.parse(String(raw.data ?? raw));
      if (predicate(message)) {
        clearTimeout(timer);
        socket.removeEventListener("message", onMessage);
        resolve(message);
      }
    };
    socket.addEventListener("message", onMessage);
  });
}

test("KameraMerkezi API", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "kamera-merkezi-"));
  const port = 3400 + Math.floor(Math.random() * 400);
  let child = startServer(port, dataDir);
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  t.after(async () => {
    child.kill("SIGTERM");
    await wait(120);
    await rm(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const health = await waitForHealth(base);
  assert.equal(health.ok, true);
  assert.equal(health.name, "KameraMerkezi");
  assert.equal(health.storage, "Local (fallback)");
  assert.equal(health.persistent, false);

  const unauth = await json(base, "/api/cameras");
  assert.equal(unauth.response.status, 401);

  const registered = await json(base, "/api/auth/register", {
    method: "POST",
    body: { username: "ayse_cam", password: "guvenli1" },
  });
  assert.equal(registered.response.status, 201);
  assert.equal(registered.data.user.username, "ayse_cam");
  assert.ok(registered.cookie.startsWith("km_session="));
  const cookie = registered.cookie;

  const me = await json(base, "/api/auth/me", { cookie });
  assert.equal(me.response.status, 200);
  assert.equal(me.data.user.username, "ayse_cam");

  const demo = await json(base, "/api/cameras", {
    method: "POST",
    cookie,
    body: { name: "Demo Salon", type: "demo" },
  });
  assert.equal(demo.response.status, 201);
  assert.equal(demo.data.camera.type, "demo");

  const webrtc = await json(base, "/api/cameras", {
    method: "POST",
    cookie,
    body: { name: "Telefon", type: "webrtc" },
  });
  assert.equal(webrtc.response.status, 201);
  assert.ok(webrtc.data.camera.streamToken);
  const cameraId = webrtc.data.camera.id;
  const oldToken = webrtc.data.camera.streamToken;

  const publicCatalog = await json(base, "/api/public-cameras");
  assert.equal(publicCatalog.response.status, 200);
  assert.equal(publicCatalog.data.title, "Herkese Açık Dünya & Türkiye HD Kameraları");
  assert.ok(publicCatalog.data.cameras.length >= 20);
  const sample = publicCatalog.data.cameras[0];
  assert.ok(sample.name && sample.city && sample.country && sample.category);
  assert.equal(typeof sample.lat, "number");
  assert.equal(typeof sample.lng, "number");
  assert.ok(sample.quality && sample.streamType && sample.url);
  const istanbul = publicCatalog.data.cameras.find((camera) => camera.city === "İstanbul");
  assert.ok(istanbul);
  const iss = publicCatalog.data.cameras.find((camera) => camera.category === "Uzay & Gökyüzü");
  assert.ok(iss);

  const youtube = await json(base, "/api/cameras", {
    method: "POST",
    cookie,
    body: {
      name: "ISS HD",
      type: "youtube",
      sourceUrl: "https://www.youtube.com/watch?v=1NnJYU17ulc",
    },
  });
  assert.equal(youtube.response.status, 201);
  assert.equal(youtube.data.camera.type, "youtube");
  assert.match(youtube.data.camera.sourceUrl, /1NnJYU17ulc/);

  const iframe = await json(base, "/api/cameras", {
    method: "POST",
    cookie,
    body: {
      name: "Trabzon Portal",
      type: "iframe",
      sourceUrl: "https://trabzon.bel.tr/Web/SehirKameralari",
    },
  });
  assert.equal(iframe.response.status, 201);
  assert.equal(iframe.data.camera.type, "iframe");

  const listed = await json(base, "/api/cameras", { cookie });
  assert.equal(listed.data.cameras.length, 4);

  const patched = await json(base, `/api/cameras/${demo.data.camera.id}`, {
    method: "PATCH",
    cookie,
    body: { name: "Demo Mutfak", motionEnabled: true, motionSensitivity: 50 },
  });
  assert.equal(patched.data.camera.name, "Demo Mutfak");
  assert.equal(patched.data.camera.motionEnabled, true);

  const rotated = await json(base, `/api/cameras/${cameraId}/rotate-token`, {
    method: "POST",
    cookie,
    body: {},
  });
  assert.equal(rotated.response.status, 200);
  assert.notEqual(rotated.data.camera.streamToken, oldToken);
  const newToken = rotated.data.camera.streamToken;

  const stale = await json(base, `/api/yayin/${oldToken}`);
  assert.equal(stale.response.status, 404);
  const liveInfo = await json(base, `/api/yayin/${newToken}`);
  assert.equal(liveInfo.response.status, 200);
  assert.equal(liveInfo.data.camera.name, "Telefon");

  const snapshot = await json(base, "/api/events", {
    method: "POST",
    cookie,
    body: { cameraId: demo.data.camera.id, type: "snapshot", thumbnail: TINY_JPEG, title: "Anlık Fotoğraf" },
  });
  assert.equal(snapshot.response.status, 201);
  assert.equal(snapshot.data.event.type, "snapshot");

  const motion = await json(base, "/api/events", {
    method: "POST",
    cookie,
    body: { cameraId: demo.data.camera.id, type: "motion", thumbnail: TINY_JPEG },
  });
  assert.equal(motion.response.status, 201);
  assert.equal(motion.data.event.title, "Hareket Algılandı");

  const events = await json(base, "/api/events", { cookie });
  assert.equal(events.data.events.length, 2);

  const other = await json(base, "/api/auth/register", {
    method: "POST",
    body: { username: "mehmet_cam", password: "guvenli1" },
  });
  const stolen = await json(base, `/api/cameras/${cameraId}`, {
    method: "PATCH",
    cookie: other.cookie,
    body: { name: "Hack" },
  });
  assert.equal(stolen.response.status, 404);
  const otherList = await json(base, "/api/cameras", { cookie: other.cookie });
  assert.equal(otherList.data.cameras.length, 0);

  const publisher = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const viewer = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: cookie } });
  await Promise.all([
    new Promise((resolve, reject) => {
      publisher.addEventListener("open", resolve);
      publisher.addEventListener("error", reject);
    }),
    new Promise((resolve, reject) => {
      viewer.addEventListener("open", resolve);
      viewer.addEventListener("error", reject);
    }),
  ]);
  publisher.send(JSON.stringify({ type: "join", role: "publisher", token: newToken }));
  const pubJoined = await waitForMessage(publisher, (message) => message.type === "joined");
  assert.equal(pubJoined.role, "publisher");
  viewer.send(JSON.stringify({ type: "join", role: "viewer", cameraId }));
  const viewJoined = await waitForMessage(viewer, (message) => message.type === "joined");
  assert.equal(viewJoined.role, "viewer");
  const viewerJoined = await waitForMessage(publisher, (message) => message.type === "viewer-joined");
  assert.ok(viewerJoined.viewerId);
  publisher.close();
  viewer.close();

  const badViewer = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => {
    badViewer.addEventListener("open", resolve);
    badViewer.addEventListener("error", reject);
  });
  badViewer.send(JSON.stringify({ type: "join", role: "viewer", cameraId }));
  const denied = await waitForMessage(badViewer, (message) => message.type === "error");
  assert.match(denied.error, /Oturum/);
  badViewer.close();

  child.kill("SIGTERM");
  await wait(200);
  child = startServer(port, dataDir);
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  await waitForHealth(base);
  const persisted = await json(base, "/api/auth/me", { cookie });
  assert.equal(persisted.response.status, 200, stderr);
  assert.equal(persisted.data.user.username, "ayse_cam");

  const login = await json(base, "/api/auth/login", {
    method: "POST",
    body: { username: "ayse_cam", password: "guvenli1" },
  });
  assert.equal(login.response.status, 200);

  const deleted = await json(base, `/api/cameras/${demo.data.camera.id}`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(deleted.response.status, 200);

  const logout = await json(base, "/api/auth/logout", { method: "POST", cookie, body: {} });
  assert.equal(logout.response.status, 200);
});
