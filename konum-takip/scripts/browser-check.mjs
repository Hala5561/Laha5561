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

  await page.goto(base, { waitUntil: "networkidle0" });
  await page.waitForSelector("#auth-form");
  const note = await page.$eval(".honest-note", (el) => el.textContent);
  if (!note.includes("açık rıza")) fail(`${viewport.name}: missing consent note`);

  const username = `ui_${viewport.name}_${Date.now()}`;
  await page.click("#auth-switch");
  await page.type("#username", username);
  await page.type("#password", "gizli12");
  await page.click("#auth-submit");
  await page.waitForSelector("#view-harita.active", { timeout: 8000 });
  await page.waitForSelector("#map");

  await page.click('[data-view="cihazlar"]');
  await page.waitForSelector("#view-cihazlar.active");
  await page.type("#device-name", `Test ${viewport.name}`);
  await page.select("#device-type", "vehicle");
  await page.type("#device-plate", "34 KT 100");
  await page.type("#device-speed", "80");
  await page.click("#device-form button[type=submit]");
  await page.waitForSelector("#device-list .card", { timeout: 8000 });

  await page.click('[data-view="harita"]');
  await page.waitForSelector("#view-harita.active");
  await page.click("#test-location-btn");
  await page.waitForFunction(() => {
    const text = document.getElementById("route-summary")?.textContent || "";
    return /nokta/.test(text);
  }, { timeout: 8000 });

  await page.click('[data-view="bolgeler"]');
  await page.waitForSelector("#view-bolgeler.active");
  await page.type("#fence-name", "Ev");
  await page.click("#geofence-form button[type=submit]");
  await page.waitForSelector("#geofence-list .card", { timeout: 8000 });

  await page.click('[data-view="uyarilar"]');
  await page.waitForSelector("#view-uyarilar.active");
  await page.click('[data-view="rehber"]');
  const guide = await page.$eval("#view-rehber", (el) => el.textContent);
  if (!guide.includes("OwnTracks") || !guide.includes("OsmAnd")) {
    fail(`${viewport.name}: setup guide incomplete`);
  }

  await page.click("#theme-toggle");
  const theme = await page.$eval("html", (el) => el.dataset.theme);
  if (theme !== "dark" && theme !== "light") fail(`${viewport.name}: theme missing`);

  const install = await page.$eval("#install-btn", (el) => el.textContent);
  if (!install.includes("Uygulamayı Yükle")) fail(`${viewport.name}: install button missing`);

  const sharePath = await page.$eval("#device-list .card code", (el) => {
    const href = el.textContent || "";
    return href.replace(location.origin, "");
  }).catch(() => null);

  await page.click('[data-view="cihazlar"]');
  const shareHref = await page.$eval("#device-list .card code", (el) => el.textContent.trim());
  const sharePage = await context.newPage();
  sharePage.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`share: ${msg.text()}`);
  });
  sharePage.on("pageerror", (error) => pageErrors.push(`share: ${error.message}`));
  await sharePage.setViewport({ width: viewport.width, height: viewport.height });
  await sharePage.goto(shareHref, { waitUntil: "networkidle0" });
  const consent = await sharePage.$eval(".consent", (el) => el.textContent);
  if (!consent.includes("açık rıza") && !consent.includes("Açık rıza") && !consent.includes("açık rıza".toLowerCase())) {
    if (!/rıza/i.test(consent)) fail(`${viewport.name}: share consent missing`);
  }
  const startLabel = await sharePage.$eval("#start-share", (el) => el.textContent);
  if (!startLabel.includes("başlat")) fail(`${viewport.name}: share start missing`);
  await sharePage.close();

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

const executablePath =
  process.env.CHROME_PATH ||
  process.env.PUPPETEER_EXECUTABLE_PATH ||
  "/usr/bin/google-chrome-stable";

const browser = await puppeteer.launch({
  executablePath,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
});

try {
  for (const viewport of viewports) {
    await runViewport(browser, viewport);
  }
} finally {
  await browser.close();
}
