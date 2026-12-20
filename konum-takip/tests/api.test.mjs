import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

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
  const raw = response.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

async function json(base, pathName, { method = "GET", body, cookie } = {}) {
  const response = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

test("KonumTakip API", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "konum-takip-"));
  const port = 3400 + Math.floor(Math.random() * 400);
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
  assert.equal(health.name, "KonumTakip");
  assert.equal(health.storage, "Local (fallback)");
  assert.equal(health.persistent, false);

  const unauth = await json(base, "/api/devices");
  assert.equal(unauth.response.status, 401);
  const guest = await json(base, "/api/auth/me");
  assert.equal(guest.response.status, 200);
  assert.equal(guest.data.user, null);

  const register = await json(base, "/api/auth/register", {
    method: "POST",
    body: { username: "ayse_aile", password: "gizli12" },
  });
  assert.equal(register.response.status, 201);
  assert.equal(register.data.user.username, "ayse_aile");
  const cookie = cookieFrom(register.response);
  assert.match(cookie, /konumtakip_session=/);
  assert.match(register.response.headers.get("set-cookie") || "", /HttpOnly/i);

  const me = await json(base, "/api/auth/me", { cookie });
  assert.equal(me.response.status, 200);
  assert.equal(me.data.user.username, "ayse_aile");

  const created = await json(base, "/api/devices", {
    method: "POST",
    cookie,
    body: {
      name: "Aile Arabası",
      type: "vehicle",
      plate_number: "34 abc 123",
      speed_limit: 50,
    },
  });
  assert.equal(created.response.status, 201);
  const device = created.data.device;
  assert.ok(device.share_token);
  assert.equal(device.status, "never");
  assert.equal(device.plate_number, "34 ABC 123");
  assert.equal(device.plate, "34 ABC 123");

  const listed = await json(base, "/api/devices", { cookie });
  assert.equal(listed.data.devices.length, 1);

  const patched = await json(base, `/api/devices/${device.id}`, {
    method: "PATCH",
    cookie,
    body: { name: "Aile Arabası 2" },
  });
  assert.equal(patched.data.device.name, "Aile Arabası 2");

  const phone = await json(base, "/api/devices", {
    method: "POST",
    cookie,
    body: { name: "Ayşe Telefon", type: "phone", phone_number: "+90 532 123 45 67" },
  });
  assert.equal(phone.response.status, 201);
  assert.equal(phone.data.device.phone_number, "0532 123 45 67");

  const lookupPlate = await json(base, "/api/devices/lookup?q=34ABC123", { cookie });
  assert.equal(lookupPlate.response.status, 200);
  assert.equal(lookupPlate.data.found, true);
  assert.equal(lookupPlate.data.devices[0].id, device.id);

  const lookupPlateSpaced = await json(base, "/api/devices/lookup?q=34%20abc%20123", { cookie });
  assert.equal(lookupPlateSpaced.data.devices[0].plate_number, "34 ABC 123");

  const lookupPhone = await json(base, "/api/devices/lookup?q=0532%20123%2045%2067", { cookie });
  assert.equal(lookupPhone.data.found, true);
  assert.equal(lookupPhone.data.devices[0].id, phone.data.device.id);
  assert.equal(lookupPhone.data.devices[0].share_url, `/paylas/${phone.data.device.share_token}`);

  const lookupPhoneCompact = await json(base, "/api/devices/lookup?q=5321234567", { cookie });
  assert.equal(lookupPhoneCompact.data.devices[0].id, phone.data.device.id);

  const lookupMiss = await json(base, "/api/devices/lookup?q=06%20ZZ%20999", { cookie });
  assert.equal(lookupMiss.data.found, false);

  const lookupUnauth = await json(base, "/api/devices/lookup?q=34ABC123");
  assert.equal(lookupUnauth.response.status, 401);

  const plateIngestDenied = await fetch(
    `${base}/api/ingest?plate=34ABC123&lat=41.01&lon=28.98`
  );
  assert.equal(plateIngestDenied.status, 401);

  const plateIngest = await fetch(
    `${base}/api/ingest/${device.share_token}?plate=34ABC123&lat=41.012&lon=28.982&speed=8`
  );
  assert.equal(plateIngest.status, 200);

  const fence = await json(base, "/api/geofences", {
    method: "POST",
    cookie,
    body: {
      name: "Ev",
      lat: 41.01,
      lng: 28.98,
      radius_m: 400,
      device_id: device.id,
    },
  });
  assert.equal(fence.response.status, 201);

  const outside = await fetch(`${base}/api/ingest/${device.share_token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lat: 41.05, lng: 29.05, speed: 20, battery: 90, accuracy: 8 }),
  });
  assert.equal(outside.status, 200);

  const inside = await fetch(`${base}/api/ingest/${device.share_token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lat: 41.0102, lng: 28.9801, speed: 82, battery: 88, accuracy: 6 }),
  });
  assert.equal(inside.status, 200);
  const insideBody = await inside.json();
  assert.equal(insideBody.ok, true);

  const owntracks = await fetch(`${base}/api/ingest/${phone.data.device.share_token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      _type: "location",
      lat: 41.02,
      lon: 28.97,
      vel: 5,
      batt: 64,
      acc: 15,
      tst: Math.floor(Date.now() / 1000),
    }),
  });
  assert.equal(owntracks.status, 200);
  assert.deepEqual(await owntracks.json(), []);

  const osmand = await fetch(
    `${base}/api/ingest/${phone.data.device.share_token}?lat=41.021&lon=28.971&speed=10&batt=60&accuracy=9&heading=90&timestamp=${Date.now()}`
  );
  assert.equal(osmand.status, 200);

  const history = await json(base, `/api/devices/${device.id}/history?hours=24`, { cookie });
  assert.equal(history.response.status, 200);
  assert.ok(history.data.points.length >= 2);
  assert.ok(history.data.total_km > 0);
  assert.ok(history.data.max_speed >= 82);

  const phoneHistory = await json(base, `/api/devices/${phone.data.device.id}/history?hours=1`, { cookie });
  const osmandPoint = phoneHistory.data.points.find((point) => point.source === "osmand");
  assert.ok(osmandPoint);
  assert.equal(osmandPoint.speed, 18.5);

  const alerts = await json(base, "/api/alerts", { cookie });
  assert.ok(alerts.data.alerts.some((alert) => alert.type === "geofence_enter"));
  assert.ok(alerts.data.alerts.some((alert) => alert.type === "speed"));
  assert.ok(alerts.data.unread >= 1);

  const exit = await fetch(`${base}/api/ingest/${device.share_token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lat: 41.06, lng: 29.06, speed: 30, battery: 80, accuracy: 7 }),
  });
  assert.equal(exit.status, 200);
  const alertsAfter = await json(base, "/api/alerts", { cookie });
  assert.ok(alertsAfter.data.alerts.some((alert) => alert.type === "geofence_exit"));

  const oldToken = device.share_token;
  const rotated = await json(base, `/api/devices/${device.id}/rotate-token`, {
    method: "POST",
    cookie,
    body: {},
  });
  assert.equal(rotated.response.status, 200);
  assert.notEqual(rotated.data.device.share_token, oldToken);

  const stale = await fetch(`${base}/api/ingest/${oldToken}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lat: 41.01, lng: 28.98 }),
  });
  assert.equal(stale.status, 404);

  const freshIngest = await fetch(`${base}/api/ingest/${rotated.data.device.share_token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ latitude: 41.011, longitude: 28.981, speed: 12 }),
  });
  assert.equal(freshIngest.status, 200);

  const other = await json(base, "/api/auth/register", {
    method: "POST",
    body: { username: "mehmet_aile", password: "gizli12" },
  });
  const otherCookie = cookieFrom(other.response);
  const stolen = await json(base, `/api/devices/${device.id}`, { cookie: otherCookie });
  assert.equal(stolen.response.status, 404);
  const stolenLookup = await json(base, "/api/devices/lookup?q=34ABC123", { cookie: otherCookie });
  assert.equal(stolenLookup.data.found, false);

  const testLoc = await json(base, `/api/devices/${phone.data.device.id}/test-location`, {
    method: "POST",
    cookie,
    body: {},
  });
  assert.equal(testLoc.response.status, 200);
  assert.equal(testLoc.data.ok, true);

  const logout = await json(base, "/api/auth/logout", { method: "POST", cookie, body: {} });
  assert.equal(logout.response.status, 200);

  const login = await json(base, "/api/auth/login", {
    method: "POST",
    body: { username: "ayse_aile", password: "gizli12" },
  });
  assert.equal(login.response.status, 200);

  const badLogin = await json(base, "/api/auth/login", {
    method: "POST",
    body: { username: "ayse_aile", password: "yanlis" },
  });
  assert.equal(badLogin.response.status, 401);

  const deleted = await json(base, `/api/devices/${phone.data.device.id}`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(deleted.response.status, 200);

  if (child.exitCode && child.exitCode !== 0) {
    throw new Error(stderr || "server exited");
  }
});
