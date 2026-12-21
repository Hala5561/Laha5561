import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ffmpegPath = require("ffmpeg-static");

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function run(bin, args) {
  const result = spawnSync(bin, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `${bin} failed`);
  }
  return result;
}

function probe(file) {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=duration,size", "-of", "json", file],
    { encoding: "utf8" }
  );
  if (result.status !== 0) throw new Error(result.stderr || "ffprobe failed");
  return JSON.parse(result.stdout);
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

function startServer(port, dataDir) {
  return spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      DATABASE_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function stopServer(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
  await wait(200);
}

async function pollJob(base, jobId, timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`${base}/api/convert-jobs/${jobId}`);
    const job = await response.json();
    if (job.status === "done" || job.status === "error") return job;
    await wait(250);
  }
  throw new Error("job poll timed out");
}

async function postJob(base, url, form) {
  const created = await fetch(`${base}${url}`, { method: "POST", body: form });
  const body = await created.json();
  assert.equal(created.status, 202, body.error || `expected 202 from ${url}`);
  assert.match(body.jobId, /^[0-9a-f-]{36}$/i);
  const job = await pollJob(base, body.jobId);
  assert.equal(job.status, "done", job.error || `${url} failed`);
  const download = await fetch(`${base}${job.downloadUrl}`);
  assert.equal(download.status, 200);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.ok(bytes.length > 400, `${url} produced empty output`);
  return { job, bytes, download };
}

test("ffmpeg-static studio filters, Turkish font, and studio APIs", async (t) => {
  assert.ok(ffmpegPath, "ffmpeg-static binary missing");
  const filters = run(ffmpegPath, ["-hide_banner", "-filters"]);
  const filterText = `${filters.stdout}\n${filters.stderr}`;
  for (const name of ["subtitles", "overlay", "concat", "amix", "atempo", "volume", "scale", "pad", "gblur"]) {
    assert.match(filterText, new RegExp(`\\b${name}\\b`));
  }
  assert.doesNotMatch(filterText, /\bdrawtext\b/);
  const encoders = run(ffmpegPath, ["-hide_banner", "-encoders"]);
  const encoderText = `${encoders.stdout}\n${encoders.stderr}`;
  for (const name of ["libx264", "aac", "libmp3lame", "pcm_s16le"]) {
    assert.match(encoderText, new RegExp(`\\b${name}\\b`));
  }
  const fontPath = path.join(ROOT, "fonts", "DejaVuSans.ttf");
  const fontStat = await stat(fontPath);
  assert.ok(fontStat.size > 10_000, "Turkish font missing");

  const work = await mkdtemp(path.join(tmpdir(), "anime-studio-"));
  const clipA = path.join(work, "clip-a.mp4");
  const clipB = path.join(work, "clip-b.mp4");
  const silent = path.join(work, "silent.mp4");
  run(ffmpegPath, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=640x360:rate=24:duration=2.0",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=2.0",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    clipA,
  ]);
  run(ffmpegPath, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=640x360:rate=24:duration=1.6",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=880:duration=1.6",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    clipB,
  ]);
  run(ffmpegPath, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=640x360:rate=24:duration=1.0",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    silent,
  ]);

  const dataDir = await mkdtemp(path.join(tmpdir(), "anime-studyo-"));
  const port = 3900 + Math.floor(Math.random() * 200);
  const child = startServer(port, dataDir);
  t.after(async () => {
    await stopServer(child);
    await rm(dataDir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const health = await waitForHealth(base);
  assert.equal(health.ok, true);
  assert.equal(health.converter, "ffmpeg");
  assert.equal(health.studio.subtitles, true);
  assert.equal(health.studio.font, true);

  const extractForm = new FormData();
  extractForm.append("video", new Blob([await readFile(clipA)]), "sahne.mp4");
  extractForm.append("format", "mp3");
  const extracted = await postJob(base, "/api/studio/extract-audio", extractForm);
  const mp3Path = path.join(work, "out.mp3");
  await writeFile(mp3Path, extracted.bytes);
  const mp3Info = probe(mp3Path);
  assert.ok(mp3Info.streams.some((stream) => stream.codec_name === "mp3"));
  assert.ok(Number(mp3Info.format.size) > 400);

  const replaceForm = new FormData();
  replaceForm.append("video", new Blob([await readFile(clipA)]), "ana.mp4");
  replaceForm.append("source", new Blob([await readFile(clipB)]), "kaynak.mp4");
  replaceForm.append("mode", "replace");
  replaceForm.append("loop", "1");
  replaceForm.append("addedVolume", "1");
  const replaced = await postJob(base, "/api/studio/replace-audio", replaceForm);
  const replacedPath = path.join(work, "replaced.mp4");
  await writeFile(replacedPath, replaced.bytes);
  const replacedInfo = probe(replacedPath);
  assert.ok(replacedInfo.streams.some((stream) => stream.codec_type === "video" && stream.codec_name === "h264"));
  assert.ok(replacedInfo.streams.some((stream) => stream.codec_type === "audio" && stream.codec_name === "aac"));

  const mixForm = new FormData();
  mixForm.append("video", new Blob([await readFile(clipA)]), "ana.mp4");
  mixForm.append("source", new Blob([await readFile(clipB)]), "kaynak.mp4");
  mixForm.append("mode", "mix");
  mixForm.append("originalVolume", "0.8");
  mixForm.append("addedVolume", "1.2");
  mixForm.append("loop", "1");
  const mixed = await postJob(base, "/api/studio/replace-audio", mixForm);
  const mixedPath = path.join(work, "mixed.mp4");
  await writeFile(mixedPath, mixed.bytes);
  const mixedInfo = probe(mixedPath);
  assert.ok(mixedInfo.streams.some((stream) => stream.codec_name === "h264"));
  assert.ok(mixedInfo.streams.some((stream) => stream.codec_name === "aac"));

  const editForm = new FormData();
  editForm.append("video", new Blob([await readFile(clipA)]), "duzen.mp4");
  editForm.append("startSec", "0.2");
  editForm.append("endSec", "1.8");
  editForm.append("speed", "1.5");
  editForm.append("aspect", "9:16");
  editForm.append("quality", "720p");
  editForm.append("volume", "1");
  editForm.append("style", "none");
  editForm.append(
    "subtitles",
    JSON.stringify([{ startSec: 0.3, endSec: 1.6, text: "Türkçe alt yazı testi: ğüşiöç" }])
  );
  editForm.append("subtitlePosition", "bottom");
  editForm.append("subtitleSize", "28");
  editForm.append("subtitleColor", "white");
  const edited = await postJob(base, "/api/studio/edit-video", editForm);
  const editedPath = path.join(work, "edited.mp4");
  await writeFile(editedPath, edited.bytes);
  const editedInfo = probe(editedPath);
  const editedVideo = editedInfo.streams.find((stream) => stream.codec_type === "video");
  assert.equal(editedVideo.codec_name, "h264");
  assert.equal(editedVideo.width, 720);
  assert.equal(editedVideo.height, 1280);
  assert.ok(editedInfo.streams.some((stream) => stream.codec_type === "audio" && stream.codec_name === "aac"));
  const editedDur = Number(editedInfo.format.duration);
  assert.ok(editedDur > 0.7 && editedDur < 1.5, `unexpected edited duration ${editedDur}`);

  const framePath = path.join(work, "edited-frame.png");
  run(ffmpegPath, ["-y", "-ss", "0.3", "-i", editedPath, "-frames:v", "1", framePath]);
  const frameStat = await stat(framePath);
  assert.ok(frameStat.size > 1000, "subtitle frame missing");
  const burned = spawnSync(
    ffmpegPath,
    ["-y", "-i", editedPath, "-vf", "crop=720:220:0:1060,signalstats", "-f", "null", "-"],
    { encoding: "utf8" }
  );
  assert.equal(burned.status, 0, burned.stderr);

  const silentEdit = new FormData();
  silentEdit.append("video", new Blob([await readFile(silent)]), "sessiz.mp4");
  silentEdit.append("speed", "1.5");
  silentEdit.append("aspect", "original");
  silentEdit.append("mute", "0");
  const silentJob = await postJob(base, "/api/studio/edit-video", silentEdit);
  const silentPath = path.join(work, "silent-out.mp4");
  await writeFile(silentPath, silentJob.bytes);
  const silentInfo = probe(silentPath);
  assert.ok(silentInfo.streams.some((stream) => stream.codec_name === "h264"));

  const mergeForm = new FormData();
  mergeForm.append("videos", new Blob([await readFile(clipA)]), "a.mp4");
  mergeForm.append("videos", new Blob([await readFile(clipB)]), "b.mp4");
  mergeForm.append("aspect", "16:9");
  mergeForm.append("quality", "720p");
  const merged = await postJob(base, "/api/studio/merge", mergeForm);
  const mergedPath = path.join(work, "merged.mp4");
  await writeFile(mergedPath, merged.bytes);
  const mergedInfo = probe(mergedPath);
  assert.ok(mergedInfo.streams.some((stream) => stream.codec_type === "video" && stream.codec_name === "h264"));
  assert.ok(mergedInfo.streams.some((stream) => stream.codec_type === "audio" && stream.codec_name === "aac"));
  const mergedDur = Number(mergedInfo.format.duration);
  assert.ok(mergedDur > 3.0 && mergedDur < 4.4, `unexpected merged duration ${mergedDur}`);
});
