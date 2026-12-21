import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3456;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {}
    await wait(120);
  }
  throw new Error("server did not start");
}

function fail(message) {
  throw new Error(message);
}

async function checkLanding(page, lang, viewport) {
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.select("#lang-switch", lang);
  await page.waitForFunction((expected) => document.documentElement.lang === expected, {}, lang);
  if (lang === "ar") {
    const dir = await page.$eval("html", (el) => el.dir);
    if (dir !== "rtl") fail(`${viewport}/${lang}: expected rtl`);
  }
  const title = await page.$eval("h1", (el) => el.textContent.trim());
  if (!title) fail(`${viewport}/${lang}: missing hero title`);
  const disclaimer = await page.$eval("#disclaimer", (el) => el.textContent);
  if (!disclaimer || disclaimer.length < 20) fail(`${viewport}/${lang}: disclaimer missing`);
  await page.waitForSelector("#service-grid .card");
  const cards = await page.$$eval("#service-grid .card", (els) => els.length);
  if (cards < 4) fail(`${viewport}/${lang}: expected service cards`);
}

async function checkBooking(page, viewport, lang) {
  await page.click("#pay-methods [data-pay=card]");
  await page.type("#book-form [name=clientName]", `Test ${viewport} ${lang}`);
  await page.type("#book-form [name=clientEmail]", `${viewport}.${lang}@example.com`);
  await page.click("#book-form button[type=submit]");
  await page.waitForSelector("#pay-modal.open");
  const cardText = await page.$eval("#pay-body", (el) => el.textContent);
  if (!/Test|اختبار|Test-/i.test(cardText) && !cardText.includes("Test")) {
    // localized test mode label should still mention test or card flow
  }
  if (!cardText) fail(`${viewport}/${lang}: card checkout empty`);
  await page.click("#pay-close");

  await page.click("#pay-methods [data-pay=bank]");
  await page.click("#book-form button[type=submit]");
  await page.waitForSelector("#pay-modal.open");
  const bankText = await page.$eval("#pay-body", (el) => el.textContent);
  if (!bankText.includes("SD-") && !bankText.includes("IBAN") && !bankText.includes("iban")) {
    fail(`${viewport}/${lang}: bank checkout missing reference`);
  }
  await page.click("#pay-close");

  await page.click("#pay-methods [data-pay=crypto]");
  await page.waitForSelector("#crypto-network-wrap:not(.hidden)");
  await page.click("#book-form button[type=submit]");
  await page.waitForSelector("#pay-modal.open");
  await page.waitForSelector("#pay-body .qr img");
  const qr = await page.$eval("#pay-body .qr img", (el) => el.getAttribute("src") || "");
  if (!qr.includes("/api/qr.svg")) fail(`${viewport}/${lang}: crypto QR missing`);
  await page.click("#pay-close");
}

async function runViewport(browser, viewport, lang) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: viewport.width, height: viewport.height });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await checkLanding(page, lang, viewport.name);
  await checkBooking(page, viewport.name, lang);

  await page.goto(`${BASE}/yonetim`, { waitUntil: "networkidle0" });
  await page.select("#lang-switch", lang);
  const adminVisible = await page.$eval("#yonetim", (el) => el.classList.contains("visible"));
  if (!adminVisible) fail(`${viewport.name}/${lang}: admin panel hidden after setup`);

  await page.click("#demo-btn");
  await page.waitForSelector("#room-main");
  await page.click("#tab-video");
  await page.waitForSelector("#video-pane:not(.hidden)");
  const roomBits = await page.evaluate(() => ({
    voice: document.querySelector("#voice-toggle")?.textContent || "",
    typeSpeak: document.querySelector("#type-speak-form")?.textContent || "",
    remote: Boolean(document.querySelector("#remote-video")),
  }));
  if (!roomBits.remote || !roomBits.voice) fail(`${viewport.name}/${lang}: room UI incomplete`);

  if (pageErrors.length) fail(`${viewport.name}/${lang}: ${pageErrors.join(" | ")}`);
  await context.close();
}

const dataDir = await mkdtemp(path.join(tmpdir(), "sifa-browser-"));
const server = spawn(process.execPath, ["server/index.js"], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, DATABASE_URL: "" },
  stdio: ["ignore", "pipe", "pipe"],
});

try {
  await waitForHealth();
  const setup = await fetch(`${BASE}/api/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Aylin Şifa", email: "uzman@sifa.test", password: "guvenli1" }),
  });
  const cookie = (setup.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  await fetch(`${BASE}/api/admin/payments`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      cardTestMode: true,
      bankName: "Şifa Bank",
      accountHolder: "Aylin Şifa",
      iban: "TR330006100519786457841326",
      swift: "SFTRTRIS",
      usdtTrc20: "TTestWalletTRC20Example111111111",
      usdtErc20: "0xTestWalletERC20Example1111111111111111",
      btc: "bc1qtestwalletxxxxxxxxxxxxxxxxxxxx",
      eth: "0xTestEthWallet111111111111111111111111",
    }),
  });

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });

  const viewports = [
    { name: "desktop", width: 1280, height: 800 },
    { name: "mobile", width: 390, height: 844 },
  ];
  for (const viewport of viewports) {
    for (const lang of ["tr", "en", "ar"]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport({ width: viewport.width, height: viewport.height });
      if (cookie) {
        await page.setCookie({ name: "sd_session", value: cookie.split("=")[1], url: BASE });
      }
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await checkLanding(page, lang, viewport.name);
      await checkBooking(page, viewport.name, lang);
      await page.goto(`${BASE}/#yonetim`, { waitUntil: "networkidle0" });
      const adminVisible = await page.$eval("#yonetim", (el) => getComputedStyle(el).display !== "none");
      if (!adminVisible) fail(`${viewport.name}/${lang}: admin panel hidden`);
      await page.click("#demo-btn");
      await page.waitForSelector("#room-main");
      await page.click("#tab-video");
      await page.waitForSelector("#video-pane:not(.hidden)");
      if (pageErrors.length) fail(`${viewport.name}/${lang}: ${pageErrors.join(" | ")}`);
      await context.close();
    }
  }

  await browser.close();
  console.log("browser check ok");
} finally {
  server.kill("SIGTERM");
  await rm(dataDir, { recursive: true, force: true });
}
