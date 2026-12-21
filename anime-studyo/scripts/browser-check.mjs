import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";

const base = process.env.APP_URL || "http://127.0.0.1:3000";
const viewports = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];

function fail(message) {
  throw new Error(message);
}

async function runViewport(browser, viewport) {
  const page = await browser.newPage();
  await page.setViewport({ width: viewport.width, height: viewport.height });
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto(base, { waitUntil: "networkidle0" });
  await page.waitForSelector("h1");
  const heading = await page.$eval("h1", (el) => el.textContent);
  if (!/anime|sinema/i.test(heading)) fail(`${viewport.name}: unexpected heading ${heading}`);
  const studioTabs = await page.$$eval(".studio-tabs [data-view]", (buttons) => buttons.map((btn) => btn.textContent.trim()));
  for (const label of ["3D / Anime Dönüştür", "Ses Stüdyosu", "Alt Yazı Stüdyosu", "VivaVideo Düzenleyici"]) {
    if (!studioTabs.includes(label)) fail(`${viewport.name}: missing studio tab ${label}`);
  }
  const cancelVisible = await page.$eval("#cancel-btn", (el) => getComputedStyle(el).display !== "none");
  if (cancelVisible) fail(`${viewport.name}: cancel button should start hidden`);
  const hudVisible = await page.$eval("#export-hud", (el) => getComputedStyle(el).display !== "none");
  if (hudVisible) fail(`${viewport.name}: export HUD should start hidden`);

  await page.click("#demo-btn");
  await page.waitForSelector("#preview-wrap:not([hidden])");
  await page.waitForFunction(() => {
    const canvas = document.getElementById("anime-canvas");
    return canvas && canvas.width > 10 && canvas.height > 10;
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  const previewLong = await page.$eval("#anime-canvas", (el) => Math.max(el.width, el.height));
  const previewCap = viewport.width < 700 ? 720 : 960;
  if (previewLong > previewCap) fail(`${viewport.name}: preview canvas too large (${previewLong})`);

  const defaultStyle = await page.$eval(".style-btn.active", (el) => el.dataset.style);
  if (defaultStyle !== "3d-sinema") fail(`${viewport.name}: default style is ${defaultStyle}`);
  const sharpSlider = await page.$("#sharpness");
  const depthSlider = await page.$("#depth3d");
  if (!sharpSlider || !depthSlider) fail(`${viewport.name}: netlik / 3D sliders missing`);
  const styles = ["cizgi-sinema", "ghibli", "shinkai", "modern", "suluboya", "cyberpunk", "3d-sinema"];
  for (const style of styles) {
    await page.click(`[data-style="${style}"]`);
    await new Promise((resolve) => setTimeout(resolve, 180));
  }

  await page.$eval("#compare-slider", (el) => {
    el.value = "28";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const clip = await page.$eval("#anime-canvas", (el) => el.style.clipPath);
  if (!clip.includes("28")) fail(`${viewport.name}: before/after slider did not move`);
  const engineMode = await page.evaluate(() => {
    const canvas = document.getElementById("anime-canvas");
    return canvas && canvas.width > 10 ? document.getElementById("engine-pill")?.textContent || "" : "";
  });
  if (!/GPU WebGL|CPU yedek/i.test(engineMode)) fail(`${viewport.name}: engine pill missing (${engineMode})`);
  const resolution = await page.$eval("#resolution", (el) => el.value);
  if (resolution !== "hd") fail(`${viewport.name}: default resolution is ${resolution}`);

  await page.click('.studio-tabs [data-view="ses"]');
  await page.waitForSelector("#view-ses.active");
  const sesHeading = await page.$eval("#view-ses h1", (el) => el.textContent);
  if (!/Ses Stüdyosu/.test(sesHeading)) fail(`${viewport.name}: ses heading missing`);
  const extractLabel = await page.$eval("#extract-btn", (el) => el.textContent);
  if (!/Sesi Çıkar/.test(extractLabel)) fail(`${viewport.name}: extract button missing`);

  await page.click('.studio-tabs [data-view="altyazi"]');
  await page.waitForSelector("#view-altyazi.active");
  const subHeading = await page.$eval("#view-altyazi h1", (el) => el.textContent);
  if (!/Alt Yazı Stüdyosu/.test(subHeading)) fail(`${viewport.name}: subtitle heading missing`);
  const speechNote = await page.$eval("#speech-status", (el) => el.textContent);
  if (!speechNote) fail(`${viewport.name}: speech status empty`);

  await page.click('.studio-tabs [data-view="duzenleyici"]');
  await page.waitForSelector("#view-duzenleyici.active");
  const editHeading = await page.$eval("#view-duzenleyici h1", (el) => el.textContent);
  if (!/VivaVideo/.test(editHeading)) fail(`${viewport.name}: editor heading missing`);
  const mergeLabel = await page.$eval("#merge-btn", (el) => el.textContent);
  if (!/Birleştir/.test(mergeLabel)) fail(`${viewport.name}: merge button missing`);

  await page.click('.studio-tabs [data-view="donustur"]');
  await page.waitForSelector("#view-donustur.active");

  await page.click('[data-view="ayarlar"]');
  await page.waitForSelector("#view-ayarlar.active");
  await page.type("#preset-name", `Tarayici ${viewport.name}`);
  await page.click("#preset-form button[type='submit']");
  await page.waitForFunction(() => document.getElementById("preset-list")?.textContent.includes("Tarayici"));

  await page.click("#theme-toggle");
  const theme = await page.$eval("html", (el) => el.dataset.theme);
  if (!theme) fail(`${viewport.name}: theme missing`);

  const install = await page.$eval("#install-btn", (el) => el.textContent);
  if (!install.includes("Uygulamayı Yükle")) fail(`${viewport.name}: install button missing`);

  await page.click('[data-view="masaustu"]');
  const download = await page.$eval('a[href="/api/download-desktop-converter"]', (el) => el.textContent);
  if (!download.includes("indir")) fail(`${viewport.name}: download link missing`);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  if (overflow) fail(`${viewport.name}: horizontal overflow`);

  {
    const work = await mkdtemp(path.join(tmpdir(), "anime-browser-"));
    const sample = path.join(work, "ornek.mp4");
    const made = spawnSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "testsrc=size=960x540:rate=24:duration=1.4", "-f", "lavfi", "-i", "sine=frequency=520:duration=1.4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", sample],
      { encoding: "utf8" }
    );
    if (made.status !== 0) fail(`sample mp4 oluşturulamadı: ${made.stderr}`);
    await page.click('[data-view="donustur"]');
    const input = await page.$("#file-input");
    await input.uploadFile(sample);
    await page.waitForSelector("#preview-wrap:not([hidden])");
    await page.waitForFunction(() => {
      const video = document.getElementById("source-video");
      const canvas = document.getElementById("anime-canvas");
      return video && video.src && video.videoWidth > 0 && canvas && canvas.width > 10;
    });
    const uiAlive = await page.evaluate(() => {
      const start = performance.now();
      document.getElementById("theme-toggle").click();
      return performance.now() - start;
    });
    if (uiAlive > 250) fail(`upload froze the UI (${uiAlive}ms)`);
    await page.$eval("#source-video", (video) => video.pause());
    await page.waitForFunction(() => document.getElementById("source-video")?.paused === true);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const idleFps = await page.$eval("#preview-fps", (el) => el.textContent);
    if (idleFps !== "0 FPS") fail(`${viewport.name}: paused preview kept rendering (${idleFps})`);
    await page.$eval("#source-video", (video) => video.play());
    const convertLabel = await page.$eval("#convert-btn", (el) => el.textContent);
    if (!/Dönüştür/.test(convertLabel)) fail("convert button label missing");
    await page.click('.studio-tabs [data-view="ses"]');
    await page.waitForSelector("#view-ses.active");
    const shared = await page.$eval("#ses-shared", (el) => el.textContent);
    if (!/Yüklü video/.test(shared)) fail(`${viewport.name}: studio did not share uploaded video (${shared})`);
    await page.click('.studio-tabs [data-view="donustur"]');
    await page.waitForSelector("#view-donustur.active");
    await page.click("#convert-btn");
    await page.waitForFunction(() => {
      const label = document.getElementById("progress-label")?.textContent || "";
      return /%[1-9]/.test(label) || label === "%100";
    }, { timeout: 20000 });
    await page.waitForSelector("#result-wrap:not([hidden])", { timeout: 60000 });
    await page.waitForFunction(() => {
      const video = document.getElementById("result-video");
      const link = document.getElementById("download-video");
      return video && video.src && link && link.href && /%100/.test(document.getElementById("progress-label")?.textContent || "");
    }, { timeout: 15000 });
    const downloadName = await page.$eval("#download-video", (el) => el.getAttribute("download") || el.href);
    if (!/mp4|webm|download/i.test(downloadName)) fail(`download button not ready (${downloadName})`);
    await rm(work, { recursive: true, force: true });
  }

  if (pageErrors.length) fail(`${viewport.name} page errors: ${pageErrors.join(" | ")}`);
  const serious = consoleErrors.filter((text) => !/favicon|Download the React DevTools/i.test(text));
  if (serious.length) fail(`${viewport.name} console errors: ${serious.join(" | ")}`);
  await page.close();
  console.log(`${viewport.name} ${viewport.width}x${viewport.height} ok`);
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
  headless: "new",
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});

try {
  for (const viewport of viewports) {
    await runViewport(browser, viewport);
  }
} finally {
  await browser.close();
}
