import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(base, tries = 40) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return response.json();
    } catch {
      // retry
    }
    await wait(150);
  }
  throw new Error("server did not become healthy");
}

function unzipNames(buffer) {
  const data = Buffer.from(buffer);
  const names = [];
  let offset = 0;
  while (offset + 30 < data.length) {
    if (data.readUInt32LE(offset) !== 0x04034b50) break;
    const method = data.readUInt16LE(offset + 8);
    const compSize = data.readUInt32LE(offset + 18);
    const nameLen = data.readUInt16LE(offset + 26);
    const extraLen = data.readUInt16LE(offset + 28);
    const name = data.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extraLen;
    const compressed = data.subarray(start, start + compSize);
    const content = method === 8 ? inflateRawSync(compressed) : compressed;
    names.push({ name, content });
    offset = start + compSize;
  }
  return names;
}

function startServer(port, dataDir) {
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      DATABASE_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  child.stderrText = () => stderr;
  return child;
}

async function stopServer(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
  await wait(150);
}

test("AnimeStüdyo API", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "anime-studyo-"));
  const port = 3200 + Math.floor(Math.random() * 400);
  let child = startServer(port, dataDir);

  t.after(async () => {
    await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const health = await waitForHealth(base);
  assert.equal(health.ok, true);
  assert.equal(health.name, "AnimeStüdyo");
  assert.equal(health.storage, "Local (fallback)");
  assert.equal(health.persistent, false);

  const badPreset = await fetch(`${base}/api/presets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "", style: "klasik", settings: {} }),
  });
  assert.equal(badPreset.status, 400);

  const createdPreset = await fetch(`${base}/api/presets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Akşam Ghibli",
      style: "cizgi-sinema",
      settings: {
        lineStrength: 0.5,
        saturation: 0.9,
        smoothing: 0.8,
        celLevels: 8,
        brightness: 1.1,
        contrast: 0.96,
      },
    }),
  });
  assert.equal(createdPreset.status, 201);
  const preset = await createdPreset.json();
  assert.equal(preset.name, "Akşam Ghibli");
  assert.equal(preset.style, "cizgi-sinema");
  assert.equal(preset.settings.celLevels, 8);

  const listedPresets = await fetch(`${base}/api/presets`).then((res) => res.json());
  assert.equal(listedPresets.items.length, 1);
  assert.equal(listedPresets.items[0].id, preset.id);

  const tinyJpeg =
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
  const createdConversion = await fetch(`${base}/api/conversions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "ornek-sahne.webm",
      style: "Çizgi Sinema HD",
      duration: 6,
      width: 960,
      height: 540,
      settings: { lineStrength: 0.92, saturation: 1.22, smoothing: 0.64, celLevels: 6, brightness: 1.04, contrast: 1.14 },
      thumbnail: tinyJpeg,
    }),
  });
  assert.equal(createdConversion.status, 201);
  const conversion = await createdConversion.json();
  assert.equal(conversion.filename, "ornek-sahne.webm");
  assert.equal(conversion.width, 960);

  const huge = `data:image/jpeg;base64,${"A".repeat(210000)}`;
  const tooBig = await fetch(`${base}/api/conversions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "buyuk.mp4",
      style: "klasik",
      thumbnail: huge,
    }),
  });
  assert.equal(tooBig.status, 400);

  const listedConversions = await fetch(`${base}/api/conversions`).then((res) => res.json());
  assert.equal(listedConversions.items.length, 1);

  await stopServer(child);
  child = startServer(port, dataDir);
  await waitForHealth(base);
  const persistedPresets = await fetch(`${base}/api/presets`).then((res) => res.json());
  const persistedConversions = await fetch(`${base}/api/conversions`).then((res) => res.json());
  assert.equal(persistedPresets.items.length, 1);
  assert.equal(persistedConversions.items.length, 1);
  assert.equal(persistedPresets.items[0].name, "Akşam Ghibli");

  const deletedPreset = await fetch(`${base}/api/presets/${preset.id}`, { method: "DELETE" });
  assert.equal(deletedPreset.status, 200);
  const deletedConversion = await fetch(`${base}/api/conversions/${conversion.id}`, { method: "DELETE" });
  assert.equal(deletedConversion.status, 200);
  const missing = await fetch(`${base}/api/presets/${preset.id}`, { method: "DELETE" });
  assert.equal(missing.status, 404);

  const zipResponse = await fetch(`${base}/api/download-desktop-converter`);
  assert.equal(zipResponse.status, 200);
  assert.match(zipResponse.headers.get("content-type") || "", /zip/);
  assert.match(zipResponse.headers.get("content-disposition") || "", /animestudyo-masaustu\.zip/);
  const zipBuffer = Buffer.from(await zipResponse.arrayBuffer());
  assert.equal(zipBuffer.subarray(0, 2).toString(), "PK");
  const files = unzipNames(zipBuffer);
  const names = files.map((file) => file.name);
  for (const required of [
    "anime_cevirici.py",
    "requirements.txt",
    "animestudyo_baslat.bat",
    "animestudyo_baslat.sh",
    "BENI_OKU.txt",
  ]) {
    assert.ok(names.includes(required), `ZIP must contain ${required}`);
  }
  const py = files.find((file) => file.name === "anime_cevirici.py");
  const pyText = py.content.toString("utf8");
  assert.match(pyText, /AnimeGANv2/);
  assert.match(pyText, /3d-sinema/);
  assert.match(pyText, /cizgi-sinema/);
  assert.match(pyText, /CUDAExecutionProvider/);
  assert.match(pyText, /DmlExecutionProvider/);
  assert.match(pyText, /CoreMLExecutionProvider/);
  assert.match(pyText, /--kalite/);

  if (child.exitCode && child.exitCode !== 0) {
    throw new Error(child.stderrText() || "server exited");
  }
});
