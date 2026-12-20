import { chromium } from "playwright";
import jsQR from "jsqr";

const base = process.env.APP_URL || "http://127.0.0.1:3000";
const viewports = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];

function fail(message) {
  throw new Error(message);
}

async function decodeQr(page) {
  const handle = await page.locator("[data-testid='wg-qr'] canvas").first();
  await handle.waitFor({ state: "visible", timeout: 15000 });
  const image = await handle.evaluate((canvas) => {
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height);
    return { width, height, data: Array.from(data.data) };
  });
  const code = jsQR(Uint8ClampedArray.from(image.data), image.width, image.height);
  if (!code?.data) fail("QR kod okunamadı");
  return code.data;
}

async function runViewport(browser, viewport) {
  const page = await browser.newPage({ viewport });
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Gizlilik Kalkanı" }).waitFor();

  await page.waitForFunction(() => {
    const text = document.querySelector("[data-testid='privacy-score']")?.textContent || "";
    return /\d+/.test(text);
  }, null, { timeout: 20000 });

  const scoreText = await page.locator("[data-testid='privacy-score']").innerText();
  const score = Number((scoreText.match(/\d+/) || [])[0]);
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    fail(`${viewport.name}: gizlilik puanı geçersiz (${scoreText})`);
  }

  await page.getByTestId("tab-vpn").click();
  await page.getByText("Anahtarlar yalnızca tarayıcında üretilir, sunucuya gönderilmez").waitFor();
  await page.getByTestId("wg-endpoint").fill("203.0.113.10");
  await page.getByTestId("wg-keys-valid").waitFor({ timeout: 10000 });

  const serverPublic = (await page.getByTestId("wg-server-public").innerText()).trim();
  const serverPrivate = (await page.getByTestId("wg-server-private").innerText()).trim();
  const clientPublic = (await page.getByTestId("wg-client-public").first().innerText()).replace("Açık anahtar:", "").trim();
  const clientPrivate = (await page.getByTestId("wg-client-private").first().innerText()).replace("Özel anahtar:", "").trim();

  for (const [label, value] of [
    ["server public", serverPublic],
    ["server private", serverPrivate],
    ["client public", clientPublic],
    ["client private", clientPrivate],
  ]) {
    if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) {
      fail(`${viewport.name}: ${label} 44 karakter değil (${value})`);
    }
  }

  const wg0 = await page.getByTestId("wg0-conf").innerText();
  if (!wg0.includes("[Interface]") || !wg0.includes("ListenPort = 51820") || !wg0.includes(serverPrivate)) {
    fail(`${viewport.name}: wg0.conf geçersiz`);
  }
  if (!wg0.includes("[Peer]") || !wg0.includes("AllowedIPs = 10.8.0.2/32")) {
    fail(`${viewport.name}: wg0.conf eşleri eksik`);
  }

  const clientConf = await page.getByTestId("client-conf").first().innerText();
  if (
    !clientConf.includes("[Interface]") ||
    !clientConf.includes(clientPrivate) ||
    !clientConf.includes("Endpoint = 203.0.113.10:51820") ||
    !clientConf.includes("DNS = 1.1.1.1, 9.9.9.9")
  ) {
    fail(`${viewport.name}: istemci conf geçersiz`);
  }

  const qrData = await decodeQr(page);
  if (qrData.trim() !== clientConf.trim()) {
    fail(`${viewport.name}: QR içeriği istemci conf ile eşleşmiyor`);
  }

  const setup = await page.getByTestId("setup-script").innerText();
  if (!setup.includes("wg-quick@wg0") || !setup.includes("apt-get install -y wireguard")) {
    fail(`${viewport.name}: kurulum betiği eksik`);
  }

  await page.getByRole("button", { name: "Koyu tema" }).or(page.getByRole("button", { name: "Açık tema" })).click();

  if (pageErrors.length) fail(`${viewport.name}: sayfa hataları: ${pageErrors.join(" | ")}`);
  const serious = consoleErrors.filter((text) => !/Download the React DevTools/i.test(text));
  if (serious.length) fail(`${viewport.name}: konsol hataları: ${serious.join(" | ")}`);

  console.log(`BROWSER OK: ${viewport.name} score=${score} qr=ok`);
  await page.close();
}

const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of viewports) {
    await runViewport(browser, viewport);
  }
} finally {
  await browser.close();
}
