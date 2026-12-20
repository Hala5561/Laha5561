"use strict";

const http = require("http");
const https = require("https");
const tls = require("tls");
const { URL } = require("url");
const net = require("net");
const { lookupUrlhaus } = require("./threat-intel");
const { assertSafeUrl, parseHttpUrl, resolvePublicAddresses, isPrivateIp } = require("./ssrf");

const SUSPICIOUS_TLDS = new Set([
  "zip",
  "mov",
  "tk",
  "ml",
  "ga",
  "cf",
  "gq",
  "top",
  "xyz",
  "click",
  "country",
  "kim",
  "work",
  "rest",
  "fit",
  "loan",
  "racing",
  "download",
  "gq",
  "pw",
  "icu",
  "buzz",
  "cam",
]);

const SHORTENERS = new Set([
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "cutt.ly",
  "rebrand.ly",
  "shorturl.at",
  "rb.gy",
  "tiny.cc",
  "lnkd.in",
]);

const BRANDS = [
  { keys: ["e-devlet", "edevlet", "turkiye.gov"], brand: "e-Devlet" },
  { keys: ["ziraat"], brand: "Ziraat Bankası" },
  { keys: ["garanti", "garantibbva"], brand: "Garanti BBVA" },
  { keys: ["isbank", "is-bank", "isbnk"], brand: "İş Bankası" },
  { keys: ["yapikredi", "yapikredi"], brand: "Yapı Kredi" },
  { keys: ["akbank"], brand: "Akbank" },
  { keys: ["halkbank"], brand: "Halkbank" },
  { keys: ["vakifbank", "vakif"], brand: "VakıfBank" },
  { keys: ["ptt", "pttavm"], brand: "PTT" },
  { keys: ["turkcell"], brand: "Turkcell" },
  { keys: ["vodafone"], brand: "Vodafone" },
  { keys: ["turktelekom", "ttnet"], brand: "Türk Telekom" },
  { keys: ["google"], brand: "Google" },
  { keys: ["apple", "icloud"], brand: "Apple" },
  { keys: ["paypal"], brand: "PayPal" },
  { keys: ["whatsapp"], brand: "WhatsApp" },
  { keys: ["instagram"], brand: "Instagram" },
  { keys: ["facebook", "meta"], brand: "Facebook" },
  { keys: ["microsoft", "outlook", "office365"], brand: "Microsoft" },
  { keys: ["netflix"], brand: "Netflix" },
  { keys: ["amazon"], brand: "Amazon" },
];

const OFFICIAL_HOSTS = [
  "turkiye.gov.tr",
  "ziraatbank.com.tr",
  "ziraatbank.com",
  "garantibbva.com.tr",
  "garanti.com.tr",
  "isbank.com.tr",
  "yapikredi.com.tr",
  "akbank.com",
  "halkbank.com.tr",
  "vakifbank.com.tr",
  "ptt.gov.tr",
  "pttavm.com",
  "turkcell.com.tr",
  "vodafone.com.tr",
  "turktelekom.com.tr",
  "google.com",
  "apple.com",
  "paypal.com",
  "whatsapp.com",
  "instagram.com",
  "facebook.com",
  "microsoft.com",
  "live.com",
  "netflix.com",
  "amazon.com",
  "amazon.com.tr",
];

function clampScore(score) {
  return Math.max(0, Math.min(100, Math.round(score)));
}

function verdictFromScore(score, forceDanger) {
  if (forceDanger || score >= 70) return "Tehlikeli";
  if (score >= 35) return "Şüpheli";
  return "Güvenli Görünüyor";
}

function levenshtein(a, b) {
  const s = String(a);
  const t = String(b);
  const dp = Array.from({ length: s.length + 1 }, () => Array(t.length + 1).fill(0));
  for (let i = 0; i <= s.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= t.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s.length][t.length];
}

function hostEndsWithOfficial(hostname) {
  const host = hostname.toLowerCase();
  return OFFICIAL_HOSTS.some((official) => host === official || host.endsWith(`.${official}`));
}

function requestOnce(parsed, method, timeoutMs) {
  return new Promise((resolve) => {
    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: `${parsed.pathname || "/"}${parsed.search || ""}`,
        method,
        timeout: timeoutMs,
        headers: {
          "User-Agent": "TamKoruma/1.0 (url-scanner)",
          Accept: "*/*",
        },
        servername: parsed.hostname,
        rejectUnauthorized: true,
      },
      (res) => {
        res.resume();
        resolve({
          ok: true,
          status: res.statusCode,
          headers: res.headers,
          tls: parsed.protocol === "https:",
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, error: "timeout" });
    });
    req.on("error", (error) => {
      resolve({ ok: false, error: error.message, code: error.code });
    });
    req.end();
  });
}

async function inspectTls(hostname, port = 443) {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: true,
        timeout: 4000,
      },
      () => {
        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        socket.end();
        resolve({
          ok: true,
          authorized,
          validTo: cert?.valid_to || null,
          issuer: cert?.issuer?.O || cert?.issuer?.CN || null,
          subject: cert?.subject?.CN || null,
        });
      }
    );
    socket.on("error", (error) => {
      resolve({ ok: false, error: error.message });
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve({ ok: false, error: "timeout" });
    });
  });
}

async function followRedirects(startUrl) {
  const chain = [];
  let current = startUrl;
  for (let hop = 0; hop < 5; hop += 1) {
    const parsed = await assertSafeUrl(current);
    await resolvePublicAddresses(parsed.hostname);
    let result = await requestOnce(parsed, "HEAD", 4000);
    if (!result.ok || result.status === 405 || result.status === 501) {
      result = await requestOnce(parsed, "GET", 4000);
    }
    chain.push({
      url: parsed.toString(),
      status: result.status || null,
      error: result.error || null,
    });
    if (!result.ok) break;
    const location = result.headers?.location;
    if (location && result.status >= 300 && result.status < 400) {
      const next = new URL(location, parsed).toString();
      current = next;
      continue;
    }
    break;
  }
  return chain;
}

function structuralFindings(parsed) {
  const findings = [];
  let score = 0;
  let forceDanger = false;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const hostNoWww = hostname.replace(/^www\./, "");
  const labels = hostname.split(".").filter(Boolean);
  const tld = labels[labels.length - 1] || "";

  if (parsed.protocol === "http:") {
    findings.push("Bağlantı HTTPS kullanmıyor; trafik şifrelenmez.");
    score += 18;
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) {
    findings.push("Alan adı yerine doğrudan IP adresi kullanılmış.");
    score += 28;
  }

  if (hostname.includes("xn--") || parsed.host.includes("xn--")) {
    findings.push("Punycode / IDN homograf alan adı (xn--) tespit edildi.");
    score += 32;
  }

  if (labels.length >= 5) {
    findings.push("Aşırı sayıda alt alan adı var; marka gizleme girişimi olabilir.");
    score += 16;
  }

  if (SUSPICIOUS_TLDS.has(tld)) {
    findings.push(`Sık kötüye kullanılan üst düzey alan adı: .${tld}`);
    score += 18;
  }

  if (parsed.username || parsed.password || parsed.href.includes("@")) {
    findings.push("URL içinde kimlik bilgisi veya @ işareti var; oltalama tekniği olabilir.");
    score += 30;
  }

  if (SHORTENERS.has(hostNoWww) || SHORTENERS.has(hostname)) {
    findings.push("Kısaltılmış bağlantı; gerçek hedef gizlenmiş olabilir.");
    score += 20;
  }

  if (!hostEndsWithOfficial(hostname)) {
    for (const brand of BRANDS) {
      const hit = brand.keys.some((key) => hostname.includes(key.replace(/\./g, "")));
      const compactHost = hostname.replace(/[^a-z0-9]/g, "");
      const keyHit = brand.keys.some((key) => compactHost.includes(key.replace(/[^a-z0-9]/g, "")));
      if (hit || keyHit) {
        findings.push(
          `${brand.brand} markasına benzeyen ancak resmi alan adı olmayan bir adres.`
        );
        score += 34;
        break;
      }
      const sld = labels.length >= 2 ? labels[labels.length - 2] : labels[0];
      for (const key of brand.keys) {
        const token = key.replace(/[^a-z0-9]/g, "");
        if (token.length >= 5 && levenshtein(sld.replace(/[^a-z0-9]/g, ""), token) === 1) {
          findings.push(`${brand.brand} adına çok benzeyen yazım (olası typosquat).`);
          score += 30;
          break;
        }
      }
    }
  }

  if (/(login|signin|verify|secure|update|account|odeme|giris|sifre|dogrula)/i.test(parsed.pathname + parsed.search)) {
    if (score >= 18) {
      findings.push("Yol veya sorgu kimlik doğrulama / ödeme ifadesi içeriyor.");
      score += 10;
    }
  }

  if (parsed.href.length > 180) {
    findings.push("Olağandışı uzun URL.");
    score += 8;
  }

  return { findings, score, forceDanger };
}

async function scanUrl(rawUrl) {
  const parsed = parseHttpUrl(rawUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if ((net.isIP(hostname) && isPrivateIp(hostname)) || hostnameLooksInternalSafe(hostname)) {
    const err = new Error("Özel, yerel veya bağlantı-yerel IP adresleri taranamaz.");
    err.code = "SSRF_BLOCKED";
    throw err;
  }

  try {
    await resolvePublicAddresses(hostname);
  } catch (error) {
    if (error.code === "SSRF_BLOCKED") throw error;
    // DNS failure is a finding, not a hard reject, unless it resolved privately.
  }

  const { findings, score: baseScore } = structuralFindings(parsed);
  let score = baseScore;
  let forceDanger = false;

  const intel = await lookupUrlhaus(parsed.toString());
  if (intel.found) {
    findings.push(
      `URLhaus bu adresi zararlı olarak listeliyor${intel.threat ? ` (${intel.threat})` : ""}.`
    );
    score += 80;
    forceDanger = true;
  } else if (!intel.available) {
    findings.push(
      intel.authRequired
        ? "URLhaus canlı sorgusu için Auth-Key gerekli veya yetkisiz; yapısal analiz uygulandı."
        : "URLhaus şu anda yanıt vermedi; yapısal analiz uygulandı."
    );
  } else {
    findings.push("URLhaus bu adresi bilinen zararlı dağıtım noktası olarak listelemedi.");
  }

  let redirectChain = [];
  let tlsInfo = null;
  try {
    await assertSafeUrl(parsed.toString());
    redirectChain = await followRedirects(parsed.toString());
    const last = redirectChain[redirectChain.length - 1];
    if (redirectChain.length > 1) {
      findings.push(`Yönlendirme zinciri: ${redirectChain.length} adım.`);
      score += 8;
    }
    if (last?.error) {
      findings.push("Hedefe güvenli HEAD/GET isteği tamamlanamadı.");
    }
    if (parsed.protocol === "https:") {
      tlsInfo = await inspectTls(parsed.hostname, Number(parsed.port) || 443);
      if (tlsInfo.ok && tlsInfo.authorized) {
        findings.push("TLS sertifikası doğrulandı.");
      } else if (tlsInfo.ok && !tlsInfo.authorized) {
        findings.push("TLS sertifikası doğrulanamadı.");
        score += 24;
      } else if (tlsInfo && !tlsInfo.ok) {
        findings.push("TLS denetimi tamamlanamadı.");
      }
    }
  } catch (error) {
    if (error.code === "SSRF_BLOCKED") throw error;
    findings.push("Canlı bağlantı denetimi yapılamadı; yapısal analiz esas alındı.");
  }

  if (!findings.length) {
    findings.push("Belirgin oltalama veya yapısal risk işareti bulunamadı.");
  }

  score = clampScore(score);
  return {
    verdict: verdictFromScore(score, forceDanger),
    riskScore: score,
    findings,
    url: parsed.toString(),
    hostname,
    redirectChain,
    tls: tlsInfo,
    intel: { urlhaus: intel },
  };
}

function hostnameLooksInternalSafe(hostname) {
  const host = String(hostname || "").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  );
}

module.exports = { scanUrl };
