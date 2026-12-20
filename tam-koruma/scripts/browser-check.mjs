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
  if (!heading.includes("Güvenlik özeti")) fail(`${viewport.name}: unexpected heading ${heading}`);

  const note = await page.$eval(".honest-note", (el) => el.textContent);
  if (!note.includes("yerini tutmaz")) fail(`${viewport.name}: missing honest antivirus note`);

  await page.click('[data-view="dosya"]');
  await page.waitForSelector("#view-dosya.active");
  await page.click('[data-view="link"]');
  await page.waitForSelector("#view-link.active");
  await page.click('[data-view="sifre"]');
  await page.waitForSelector("#view-sifre.active");
  await page.click("#theme-toggle");
  const theme = await page.$eval("html", (el) => el.dataset.theme);
  if (!theme) fail(`${viewport.name}: theme missing`);

  await page.click('[data-view="masaustu"]');
  const download = await page.$eval('a[href="/api/download-desktop-scanner"]', (el) => el.textContent);
  if (!download.includes("indir")) fail(`${viewport.name}: download link missing`);

  await page.click('[data-view="rehber"]');
  const guide = await page.$eval("#view-rehber", (el) => el.textContent);
  if (!guide.includes("Windows Defender") || !guide.includes("Play Protect")) {
    fail(`${viewport.name}: device guide incomplete`);
  }

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  if (overflow) fail(`${viewport.name}: horizontal overflow`);

  if (pageErrors.length) fail(`${viewport.name} page errors: ${pageErrors.join(" | ")}`);
  const serious = consoleErrors.filter((text) => !/favicon|Download the React DevTools/i.test(text));
  if (serious.length) fail(`${viewport.name} console errors: ${serious.join(" | ")}`);
  await page.close();
  console.log(`${viewport.name} ${viewport.width}x${viewport.height} ok`);
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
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
