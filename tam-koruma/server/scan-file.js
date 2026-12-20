"use strict";

const { lookupMalwareBazaar } = require("./threat-intel");

const EICAR_SHA256 = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f";
const EICAR_STRING = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

const DANGEROUS_EXTS = new Set([
  "exe",
  "scr",
  "bat",
  "cmd",
  "com",
  "pif",
  "cpl",
  "msi",
  "dll",
  "ps1",
  "psm1",
  "vbs",
  "vbe",
  "js",
  "jse",
  "wsf",
  "wsh",
  "hta",
  "jar",
  "apk",
  "lnk",
  "iso",
  "img",
  "reg",
]);

const DOCUMENT_EXTS = new Set([
  "pdf",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "txt",
  "rtf",
  "csv",
  "mp3",
  "mp4",
  "zip",
]);

const SCRIPT_INDICATORS = [
  { re: /powershell\s+-enc/i, label: "Kodlanmış PowerShell komutu (powershell -enc)" },
  { re: /frombase64string/i, label: "Base64 çözme (FromBase64String)" },
  { re: /\beval\s*\(/i, label: "Dinamik kod çalıştırma (eval()" },
  { re: /wscript\.shell/i, label: "WScript.Shell otomasyonu" },
  { re: /autoopen|document_open|workbook_open/i, label: "Office makro otomatik çalıştırma (AutoOpen)" },
  { re: /cmd\s*\/c/i, label: "Gizli komut satırı (cmd /c)" },
  { re: /invoke-expression|\biex\b/i, label: "PowerShell Invoke-Expression" },
  { re: /downloadstring|downloadfile|bitsadmin|certutil\s+-decode/i, label: "Uzaktan yük indirme izi" },
  { re: /new-object\s+net\.webclient/i, label: "PowerShell WebClient indirme" },
  { re: /regsvr32|rundll32|mshta/i, label: "Living-off-the-land çalıştırıcı (regsvr32/rundll32/mshta)" },
  { re: /base64,|atob\s*\(/i, label: "Gömülü Base64 yük" },
];

function extname(filename) {
  const base = String(filename || "").split(/[/\\]/).pop() || "";
  const parts = base.toLowerCase().split(".");
  if (parts.length < 2) return "";
  return parts[parts.length - 1];
}

function extensions(filename) {
  const base = String(filename || "").split(/[/\\]/).pop() || "";
  return base
    .toLowerCase()
    .split(".")
    .slice(1)
    .filter(Boolean);
}

function magicKind(hex) {
  const h = String(hex || "").replace(/\s+/g, "").toLowerCase();
  if (h.startsWith("4d5a")) return "pe";
  if (h.startsWith("7f454c46")) return "elf";
  if (h.startsWith("25504446")) return "pdf";
  if (h.startsWith("ffd8ff")) return "jpeg";
  if (h.startsWith("89504e47")) return "png";
  if (h.startsWith("47494638")) return "gif";
  if (h.startsWith("504b0304") || h.startsWith("504b0506") || h.startsWith("504b0708")) return "zip";
  if (h.startsWith("52617221")) return "rar";
  if (h.startsWith("377abcaf")) return "7z";
  if (h.startsWith("d0cf11e0")) return "ole";
  if (h.startsWith("cafebabe")) return "class";
  if (h.startsWith("2321")) return "shebang";
  return "unknown";
}

function expectedKinds(ext) {
  const map = {
    pdf: ["pdf"],
    jpg: ["jpeg"],
    jpeg: ["jpeg"],
    png: ["png"],
    gif: ["gif"],
    zip: ["zip"],
    jar: ["zip"],
    apk: ["zip"],
    docx: ["zip"],
    xlsx: ["zip"],
    pptx: ["zip"],
    exe: ["pe"],
    dll: ["pe"],
    scr: ["pe"],
    elf: ["elf"],
    rar: ["rar"],
    "7z": ["7z"],
    doc: ["ole"],
    xls: ["ole"],
  };
  return map[ext] || null;
}

function clampScore(score) {
  return Math.max(0, Math.min(100, Math.round(score)));
}

function verdictFromScore(score, forceDanger) {
  if (forceDanger || score >= 70) return "Tehlikeli";
  if (score >= 35) return "Şüpheli";
  return "Temiz";
}

async function scanFile(input) {
  const filename = String(input.filename || "").slice(0, 260);
  const size = Number(input.size || 0);
  const mime = String(input.mime || "").slice(0, 120);
  const sha256 = String(input.sha256 || "")
    .trim()
    .toLowerCase();
  const magicHex = String(input.magicHex || "")
    .replace(/[^0-9a-fA-F]/g, "")
    .slice(0, 128)
    .toLowerCase();
  const textSample = String(input.textSample || "").slice(0, 4096);

  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    const err = new Error("Geçerli bir SHA-256 özeti gerekli.");
    err.code = "INVALID_HASH";
    throw err;
  }

  const reasons = [];
  let score = 0;
  let forceDanger = false;
  const ext = extname(filename);
  const exts = extensions(filename);
  const kind = magicKind(magicHex);

  if (sha256 === EICAR_SHA256 || textSample.includes(EICAR_STRING)) {
    reasons.push("EICAR standart antivirüs test imzası tespit edildi.");
    score += 100;
    forceDanger = true;
  }

  if (exts.length >= 2) {
    const last = exts[exts.length - 1];
    const prev = exts[exts.length - 2];
    if (DANGEROUS_EXTS.has(last) && (DOCUMENT_EXTS.has(prev) || DANGEROUS_EXTS.has(prev) || prev.length <= 4)) {
      reasons.push(`Çift uzantı tespit edildi: .${prev}.${last} (ör. fatura.pdf.exe).`);
      score += 55;
      forceDanger = true;
    }
  }

  if (DANGEROUS_EXTS.has(ext)) {
    reasons.push(`Çalıştırılabilir veya betik uzantısı: .${ext}`);
    score += 28;
  }

  const expected = expectedKinds(ext);
  if (expected && kind !== "unknown" && !expected.includes(kind)) {
    reasons.push(
      `Sihirli bayt uyuşmazlığı: .${ext} uzantısı ${kind.toUpperCase()} içeriği gibi görünüyor.`
    );
    score += 50;
    if (kind === "pe" || kind === "elf") forceDanger = true;
  }

  if ((kind === "pe" || kind === "elf") && DOCUMENT_EXTS.has(ext)) {
    reasons.push("Çalıştırılabilir dosya belge veya görsel gibi gizlenmiş.");
    score += 40;
    forceDanger = true;
  }

  if (kind === "pe" && !ext) {
    reasons.push("Dosya Windows PE/MZ çalıştırılabilir imzası taşıyor.");
    score += 25;
  }

  for (const indicator of SCRIPT_INDICATORS) {
    if (indicator.re.test(textSample) || indicator.re.test(filename)) {
      reasons.push(`Şüpheli betik/makro göstergesi: ${indicator.label}`);
      score += 18;
    }
  }

  if (/\.(ps1|bat|cmd|vbs|hta|js)$/i.test(filename) && /hidden|bypass|noprofile/i.test(textSample)) {
    reasons.push("Betik gizleme veya yürütme ilkesi atlatma bayrakları içeriyor.");
    score += 16;
  }

  if (size > 0 && size < 200 && DANGEROUS_EXTS.has(ext)) {
    reasons.push("Çok küçük çalıştırılabilir/betik dosyası; damlatıcı olabilir.");
    score += 8;
  }

  const intel = await lookupMalwareBazaar(sha256);
  if (intel.found) {
    reasons.push(
      `MalwareBazaar kaydı bulundu${intel.signature ? `: ${intel.signature}` : ""}.`
    );
    score += 80;
    forceDanger = true;
  } else if (!intel.available) {
    reasons.push(
      intel.authRequired
        ? "MalwareBazaar canlı sorgusu için Auth-Key gerekli veya yetkisiz; sezgisel analiz uygulandı."
        : "MalwareBazaar şu anda yanıt vermedi; sezgisel analiz uygulandı."
    );
  } else {
    reasons.push("MalwareBazaar bu SHA-256 özetini bilinen zararlı olarak listelemedi.");
  }

  if (!reasons.length) {
    reasons.push("Bilinen imza, uzantı hilesi veya şüpheli betik göstergesi bulunamadı.");
  }

  score = clampScore(score);
  const verdict = verdictFromScore(score, forceDanger);

  return {
    verdict,
    riskScore: score,
    reasons,
    filename: filename || null,
    size: size || null,
    mime: mime || null,
    sha256,
    magicHex: magicHex || null,
    magicKind: kind,
    intel: {
      malwareBazaar: intel,
    },
  };
}

module.exports = {
  scanFile,
  EICAR_SHA256,
  EICAR_STRING,
};
