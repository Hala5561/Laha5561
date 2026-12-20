import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const EICAR_SHA256 = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f";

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

function unzipContains(buffer, filename) {
  const data = Buffer.from(buffer);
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
    if (name === filename) return content;
    offset = start + compSize;
  }
  return null;
}

test("Tam Koruma API", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "tam-koruma-"));
  const port = 3100 + Math.floor(Math.random() * 400);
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

  t.after(async () => {
    child.kill("SIGTERM");
    await wait(100);
    await rm(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const health = await waitForHealth(base);
  assert.equal(health.ok, true);
  assert.equal(health.name, "Tam Koruma");
  assert.equal(health.storage, "Local (fallback)");
  assert.equal(health.persistent, false);

  const clean = await fetch(`${base}/api/scan-file`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "notlar.txt",
      size: 24,
      mime: "text/plain",
      sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      magicHex: "6d657268616261",
      textSample: "Merhaba, bu temiz bir not.",
    }),
  }).then((res) => res.json());
  assert.equal(clean.verdict, "Temiz");
  assert.ok(clean.riskScore < 35);

  const eicar = await fetch(`${base}/api/scan-file`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "eicar.com",
      size: 68,
      mime: "application/octet-stream",
      sha256: EICAR_SHA256,
      magicHex: "58354f21",
      textSample: "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
    }),
  }).then((res) => res.json());
  assert.equal(eicar.verdict, "Tehlikeli");
  assert.ok(eicar.riskScore >= 70);

  const disguised = await fetch(`${base}/api/scan-file`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "fatura.pdf.exe",
      size: 1200,
      mime: "application/pdf",
      sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      magicHex: "4d5a90000300000004000000ffff0000",
      textSample: "",
    }),
  }).then((res) => res.json());
  assert.equal(disguised.verdict, "Tehlikeli");

  const safeUrl = await fetch(`${base}/api/scan-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://example.com/" }),
  });
  const safeBody = await safeUrl.json();
  assert.equal(safeUrl.status, 200);
  assert.equal(safeBody.verdict, "Güvenli Görünüyor");

  const phish = await fetch(`${base}/api/scan-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "http://ziraat-giris.xyz/login" }),
  }).then((res) => res.json());
  assert.ok(["Şüpheli", "Tehlikeli"].includes(phish.verdict));
  assert.ok(phish.riskScore >= 35);

  const ssrf = await fetch(`${base}/api/scan-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "http://127.0.0.1/admin" }),
  });
  assert.equal(ssrf.status, 400);
  const ssrfBody = await ssrf.json();
  assert.equal(ssrfBody.code, "SSRF_BLOCKED");

  const history = await fetch(`${base}/api/history`).then((res) => res.json());
  assert.ok(history.items.length >= 4);
  assert.ok(history.summary.total >= 4);
  const firstId = history.items[0].id;
  const deleted = await fetch(`${base}/api/history/${firstId}`, { method: "DELETE" });
  assert.equal(deleted.status, 200);

  const zipResponse = await fetch(`${base}/api/download-desktop-scanner`);
  assert.equal(zipResponse.status, 200);
  assert.match(zipResponse.headers.get("content-type") || "", /zip/);
  const zipBuffer = Buffer.from(await zipResponse.arrayBuffer());
  assert.equal(zipBuffer.subarray(0, 2).toString(), "PK");
  const scanner = unzipContains(zipBuffer, "tam_koruma_scanner.py");
  assert.ok(scanner, "ZIP must contain tam_koruma_scanner.py");
  assert.match(scanner.toString("utf8"), /Tam Koruma/);

  if (child.exitCode && child.exitCode !== 0) {
    throw new Error(stderr || "server exited");
  }
});
