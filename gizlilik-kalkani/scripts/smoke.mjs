import nacl from "tweetnacl";

function fail(message) {
  console.error(`SMOKE FAIL: ${message}`);
  process.exitCode = 1;
}

function ok(message) {
  console.log(`SMOKE OK: ${message}`);
}

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function clamp(key) {
  const clamped = Uint8Array.from(key);
  clamped[0] &= 248;
  clamped[31] &= 127;
  clamped[31] |= 64;
  return clamped;
}

function generateKeyPair() {
  const privateKey = clamp(nacl.randomBytes(32));
  const publicKey = nacl.scalarMult.base(privateKey);
  return {
    privateKey: bytesToBase64(privateKey),
    publicKey: bytesToBase64(publicKey),
  };
}

function isWireGuardKey(value) {
  return /^[A-Za-z0-9+/]{43}=$/.test(value) && Buffer.from(value, "base64").length === 32;
}

const pair = generateKeyPair();
if (!isWireGuardKey(pair.privateKey) || !isWireGuardKey(pair.publicKey)) {
  fail("WireGuard anahtarları 44 karakterlik base64 değil");
} else {
  ok("Curve25519 anahtarları 44 karakter");
}

const derived = bytesToBase64(nacl.scalarMult.base(clamp(Buffer.from(pair.privateKey, "base64"))));
if (derived !== pair.publicKey) {
  fail("Açık anahtar özel anahtardan yeniden üretilemedi");
} else {
  ok("Açık anahtar özel anahtarla eşleşiyor");
}

const psk = bytesToBase64(nacl.randomBytes(32));
if (!isWireGuardKey(psk)) {
  fail("PresharedKey geçersiz");
} else {
  ok("PresharedKey 44 karakter");
}

const base = process.env.APP_URL || "http://127.0.0.1:3000";

try {
  const ping = await fetch(`${base}/api/ping`, { cache: "no-store" });
  if (!ping.ok) fail(`/api/ping ${ping.status}`);
  else ok("/api/ping yanıt verdi");
} catch (error) {
  fail(`/api/ping erişilemedi: ${error.message}`);
}

try {
  const response = await fetch(`${base}/api/network-check`, {
    cache: "no-store",
    headers: {
      "Accept-Language": "tr-TR,tr;q=0.9",
      "User-Agent": "GizlilikKalkaniSmoke/1.0",
      "X-Forwarded-For": "8.8.8.8",
      "X-Forwarded-Proto": "https",
    },
  });
  if (!response.ok) {
    fail(`/api/network-check ${response.status}`);
  } else {
    const data = await response.json();
    if (data.ip !== "8.8.8.8") fail(`beklenen IP 8.8.8.8, gelen ${data.ip}`);
    else ok("network-check X-Forwarded-For okudu");
    if (data.https !== true) fail("HTTPS durumu iletilmedi");
    else ok("HTTPS durumu doğru");
    if (!data.userAgent || !data.acceptLanguage) fail("başlıklar eksik");
    else ok("User-Agent ve Accept-Language döndü");
    if (!["ok", "unavailable", "skipped"].includes(data.geoStatus)) {
      fail("geoStatus beklenen değerlerden biri değil");
    } else {
      ok(`geoStatus=${data.geoStatus}`);
    }
  }
} catch (error) {
  fail(`/api/network-check erişilemedi: ${error.message}`);
}

try {
  const home = await fetch(base);
  const html = await home.text();
  if (!home.ok || !html.includes("Gizlilik Kalkanı")) {
    fail("ana sayfa yüklenmedi");
  } else {
    ok("ana sayfa yüklendi");
  }
} catch (error) {
  fail(`ana sayfa erişilemedi: ${error.message}`);
}

if (process.exitCode) {
  process.exit(process.exitCode);
}
