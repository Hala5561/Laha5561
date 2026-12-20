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
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: viewport.width, height: viewport.height });
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const username = `user_${viewport.name}_${Date.now()}`;
  await page.goto(base, { waitUntil: "networkidle0" });
  await page.waitForSelector("#auth-form");
  await page.click("#tab-register");
  await page.type("#username", username);
  await page.type("#password", "guvenli1");
  await page.click("#auth-submit");
  await page.waitForSelector("#app-shell:not([hidden])");
  const authVisible = await page.$eval("#auth-screen", (el) => !el.hidden && getComputedStyle(el).display !== "none");
  if (authVisible) fail(`${viewport.name}: auth screen still visible after login`);

  await page.click('[data-view="kameralar"]');
  await page.waitForSelector("#camera-form");
  await page.type("#camera-name", `Demo ${viewport.name}`);
  await page.select("#camera-type", "demo");
  await page.click("#camera-form button[type=submit]");
  await page.waitForSelector(".camera-item");

  await page.$eval("#camera-name", (el) => {
    el.value = "";
  });
  await page.type("#camera-name", `Telefon ${viewport.name}`);
  await page.select("#camera-type", "webrtc");
  await page.click("#camera-form button[type=submit]");
  await page.waitForFunction(() => document.querySelectorAll(".camera-item").length >= 2);

  const yayinUrl = await page.$eval(".camera-item input[readonly]", (el) => el.value);
  if (!yayinUrl.includes("/yayin/")) fail(`${viewport.name}: missing broadcast link`);

  await page.click('[data-view="dunya"]');
  await page.waitForSelector("#view-dunya.active");
  const publicTitle = await page.$eval("#view-dunya h1", (el) => el.textContent);
  if (!publicTitle.includes("Herkese Açık Dünya & Türkiye HD Kameraları")) {
    fail(`${viewport.name}: public HD title missing`);
  }
  await page.waitForSelector(".public-card");
  await page.waitForSelector("#public-map .leaflet-container, #public-map.leaflet-container, #public-map");
  const nearbyLabel = await page.$eval("#nearby-btn", (el) => el.textContent);
  if (!nearbyLabel.includes("Yakınımdaki Kameraları Bul")) {
    fail(`${viewport.name}: nearby button missing`);
  }
  await page.click("[data-public-watch]");
  await page.waitForSelector("#public-watch:not([hidden])");
  await page.click("#public-watch-add");
  await page.waitForFunction(() => {
    const toast = document.getElementById("toast");
    return toast && !toast.hidden && toast.textContent.includes("ızgaraya");
  });

  await page.click('[data-view="izle"]');
  await page.waitForSelector(".camera-tile canvas.feed, .camera-tile video, .camera-tile iframe");
  const hdBadge = await page.$(".hd-badge");
  if (!hdBadge) fail(`${viewport.name}: HD badge missing`);
  await page.click('[data-grid="4"]');
  await page.waitForSelector(".camera-grid.grid-4");
  await page.click('[data-grid="9"]');
  await page.waitForSelector(".camera-grid.grid-9");
  await page.click('[data-grid="1"]');
  await page.waitForSelector(".camera-grid.grid-1");

  await page.waitForSelector("[data-snap]");
  await page.click("[data-snap]");
  await page.waitForFunction(() => {
    const toast = document.getElementById("toast");
    return toast && !toast.hidden && toast.textContent.includes("Anlık");
  });

  const yayin = await context.newPage();
  const yayinErrors = [];
  yayin.on("pageerror", (error) => yayinErrors.push(error.message));
  yayin.on("console", (msg) => {
    if (msg.type() === "error") yayinErrors.push(msg.text());
  });
  await yayin.setViewport({ width: viewport.width, height: viewport.height });
  await yayin.goto(yayinUrl, { waitUntil: "networkidle0" });
  await yayin.waitForSelector("#start-btn");
  const consent = await yayin.$eval("#consent", (el) => el.textContent);
  if (!consent.includes("Kendi cihazınızı kamera yapın")) {
    fail(`${viewport.name}: consent screen missing`);
  }
  const liveBefore = await yayin.$eval("#live", (el) => el.hidden && getComputedStyle(el).display === "none");
  if (!liveBefore) fail(`${viewport.name}: live banner visible before consent`);
  const quality = await yayin.$eval("#quality-select", (el) => el.value);
  if (quality !== "1080") fail(`${viewport.name}: default quality is not Full HD 1080p`);
  await yayin.click("#start-btn");
  await yayin.waitForSelector("#live:not([hidden]) #live-banner");
  const consentHidden = await yayin.$eval("#consent", (el) => el.hidden);
  if (!consentHidden) fail(`${viewport.name}: consent stayed visible after start`);
  const banner = await yayin.$eval("#live-banner", (el) => el.textContent);
  if (!banner.includes("Kamera yayını aktif") || !banner.includes("Yayını Durdur")) {
    fail(`${viewport.name}: live consent banner missing`);
  }
  if (yayinErrors.length) fail(`${viewport.name} yayin errors: ${yayinErrors.join(" | ")}`);
  await yayin.close();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  if (overflow) fail(`${viewport.name}: horizontal overflow`);

  if (pageErrors.length) fail(`${viewport.name} page errors: ${pageErrors.join(" | ")}`);
  const serious = consoleErrors.filter(
    (text) => !/favicon|Download the React DevTools|net::ERR_|Failed to load resource/i.test(text)
  );
  if (serious.length) fail(`${viewport.name} console errors: ${serious.join(" | ")}`);
  await page.close();
  await context.close();
  console.log(`${viewport.name} ${viewport.width}x${viewport.height} ok`);
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "/usr/local/bin/google-chrome",
  headless: "new",
  args: [
    "--no-sandbox",
    "--disable-gpu",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
  ],
});

try {
  for (const viewport of viewports) {
    await runViewport(browser, viewport);
  }
} finally {
  await browser.close();
}
