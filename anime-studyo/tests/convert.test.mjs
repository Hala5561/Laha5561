import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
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

async function pollJob(base, jobId, timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`${base}/api/convert-jobs/${jobId}`);
    const job = await response.json();
    if (job.status === "done" || job.status === "error") return job;
    await wait(250);
  }
  throw new Error("job poll timed out");
}

test("ffmpeg-static Çizgi Sinema pipeline and convert API", async (t) => {
  assert.ok(ffmpegPath, "ffmpeg-static binary missing");
  const filters = run(ffmpegPath, ["-hide_banner", "-filters"]);
  const filterText = `${filters.stdout}\n${filters.stderr}`;
  for (const name of ["hqdn3d", "smartblur", "edgedetect", "unsharp", "lutrgb", "eq", "blend"]) {
    assert.match(filterText, new RegExp(`\\b${name}\\b`));
  }

  const work = await mkdtemp(path.join(tmpdir(), "anime-convert-"));
  const withAudio = path.join(work, "with-audio.mp4");
  const silent = path.join(work, "silent.mp4");
  run("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=640x360:rate=24:duration=1.2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1.2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    withAudio,
  ]);
  run("ffmpeg", [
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

  const graph =
    "[0:v]scale=-2:720:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2,hqdn3d=3.2:2.4:4.5:3.6,smartblur=lr=1.1:ls=-0.35:lt=-3.5:cr=0.9:cs=-0.25,format=rgb24,eq=saturation=1.28:contrast=1.12:brightness=0.03,lutrgb=r='floor(val/28)*28':g='floor(val/28)*28':b='floor(val/28)*28',unsharp=5:5:0.65:3:3:0.0,format=yuv420p,split[base][edgein];[edgein]edgedetect=mode=colormix:low=0.05:high=0.18,negate,format=yuv420p[edges];[base][edges]blend=all_mode=multiply:all_opacity=0.42,unsharp=3:3:0.4,format=yuv420p[vout]";

  for (const [input, output] of [
    [withAudio, path.join(work, "out-audio.mp4")],
    [silent, path.join(work, "out-silent.mp4")],
  ]) {
    const started = Date.now();
    run(ffmpegPath, [
      "-y",
      "-i",
      input,
      "-filter_complex",
      graph,
      "-map",
      "[vout]",
      "-map",
      "0:a?",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-threads",
      "2",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      output,
    ]);
    const info = await stat(output);
    assert.ok(info.size > 1000, `${output} empty`);
    assert.ok(Date.now() - started < 20_000, "ffmpeg conversion too slow");
    const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name", "-of", "csv=p=0", output], {
      encoding: "utf8",
    });
    assert.match(probe.stdout, /h264,1280,720/);
  }

  const dataDir = await mkdtemp(path.join(tmpdir(), "anime-studyo-"));
  const port = 3600 + Math.floor(Math.random() * 300);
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

  const form = new FormData();
  form.append("video", new Blob([await (await import("node:fs/promises")).readFile(withAudio)]), "ornek.mp4");
  form.append("style", "cizgi-sinema");
  form.append("quality", "720p");
  const created = await fetch(`${base}/api/convert-video`, { method: "POST", body: form });
  assert.equal(created.status, 202);
  const { jobId } = await created.json();
  assert.match(jobId, /^[0-9a-f-]{36}$/i);

  const job = await pollJob(base, jobId);
  assert.equal(job.status, "done", job.error || "job failed");
  assert.equal(job.progress, 100);
  assert.ok(job.sizeBytes > 1000);
  assert.ok(job.downloadUrl);

  const download = await fetch(`${base}${job.downloadUrl}`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-type") || "", /video\/mp4/);
  assert.match(download.headers.get("content-disposition") || "", /cizgi-sinema-hd\.mp4/);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.ok(bytes.length > 1000);

  const ranged = await fetch(`${base}${job.downloadUrl}?inline=1`, { headers: { Range: "bytes=0-31" } });
  assert.equal(ranged.status, 206);
  assert.match(ranged.headers.get("content-range") || "", /bytes 0-31\//);
  assert.equal(ranged.headers.get("content-disposition")?.includes("inline"), true);

  const history = await fetch(`${base}/api/conversions`).then((res) => res.json());
  assert.ok(history.items.some((item) => item.filename === "ornek.mp4"));
});
