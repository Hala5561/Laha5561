import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const engineSource = await readFile(path.join(ROOT, "public", "anime-engine.js"), "utf8");
const appSource = await readFile(path.join(ROOT, "public", "app.js"), "utf8");

assert.match(engineSource, /FRAG_SMOOTH/);
assert.match(engineSource, /FRAG_LOOK/);
assert.match(engineSource, /webglcontextlost/);
assert.match(engineSource, /3d-sinema/);
assert.match(engineSource, /cizgi-sinema/);
assert.match(engineSource, /uDepth3d/);
assert.match(engineSource, /casSharpen/);
assert.doesNotMatch(engineSource, /for \(int i = -3; i <= 3; i\+\+\)/);
assert.match(appSource, /requestVideoFrameCallback/);
assert.match(appSource, /captureStream\(30\)|captureStream\(fps\)/);
assert.match(appSource, /recorder\.start\(250\)/);
assert.match(appSource, /video\/webm;codecs=vp9/);
assert.match(appSource, /İptal Et|cancel-btn/);
assert.match(appSource, /Hızlı Sunucu HD MP4|convert-mode/);

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
  headless: "new",
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});

try {
  const page = await browser.newPage();
  await page.setContent(`<!DOCTYPE html><canvas id="c" width="320" height="180"></canvas>`);
  await page.addScriptTag({ content: engineSource });
  const result = await page.evaluate(() => {
    const canvas = document.getElementById("c");
    const engine = new AnimeEngine(canvas);
    const src = document.createElement("canvas");
    src.width = 320;
    src.height = 180;
    const ctx = src.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 320, 180);
    gradient.addColorStop(0, "#79c4ff");
    gradient.addColorStop(1, "#ffb36b");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 320, 180);
    ctx.fillStyle = "#2b2144";
    ctx.fillRect(40, 40, 80, 90);
    const preview = AnimeSize.previewSize(1920, 1080);
    const started = performance.now();
    engine.render(src, ANIME_STYLES["3d-sinema"], "3d-sinema", 320, 180);
    const elapsed = performance.now() - started;
    return new Promise((resolve) => {
      const finish = () => {
        const out = canvas.getContext("2d").getImageData(0, 0, 320, 180).data;
        let nonzero = 0;
        for (let i = 0; i < out.length; i += 16) {
          if (out[i] || out[i + 1] || out[i + 2]) nonzero += 1;
        }
        const info = {
          mode: engine.mode,
          label: engine.backendLabel,
          hardware: engine.hardwareAccelerated,
          nonzero,
          elapsed,
          preview,
          styles: Object.keys(ANIME_STYLES),
        };
        engine.dispose();
        resolve(info);
      };
      if (engine.hardwareAccelerated) finish();
      else setTimeout(finish, 80);
    });
  });

  assert.ok(result.nonzero > 20, "işlenen kare boş görünüyor");
  assert.ok(Math.max(result.preview.width, result.preview.height) <= 960, "önizleme 960px sınırını aşıyor");
  if (result.hardware) {
    assert.ok(result.elapsed < 80, `kare süresi yüksek: ${result.elapsed}ms`);
  }
  assert.ok(result.styles.includes("3d-sinema"));
  assert.ok(result.styles.includes("cizgi-sinema"));
  assert.ok(result.styles.includes("ghibli"));
  assert.ok(result.styles.includes("shinkai"));
  assert.ok(result.styles.includes("modern"));
  assert.ok(result.styles.includes("suluboya"));
  assert.ok(result.styles.includes("cyberpunk"));
  if (result.hardware) {
    assert.match(result.label, /GPU WebGL Aktif/);
    assert.match(result.mode, /webgl/);
  } else {
    assert.equal(result.mode, "cpu");
  }
  console.log(`shader check ok · ${result.mode} · ${result.label}`);
} finally {
  await browser.close();
}
