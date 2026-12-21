"use strict";

const LANGS = new Set(["tr", "en", "de", "ar", "ru", "fr"]);
const cache = new Map();
const CACHE_LIMIT = 400;

function normalizeLang(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace("_", "-");
  const short = raw.split("-")[0];
  return LANGS.has(short) ? short : "tr";
}

function cacheKey(text, from, to) {
  return `${from}|${to}|${text}`;
}

function remember(key, value) {
  cache.set(key, value);
  if (cache.size > CACHE_LIMIT) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
}

async function fetchJson(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { ok: response.ok, status: response.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}

async function translateGoogle(text, from, to) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" +
    encodeURIComponent(from) +
    "&tl=" +
    encodeURIComponent(to) +
    "&dt=t&q=" +
    encodeURIComponent(text);
  const result = await fetchJson(url, {
    headers: { "User-Agent": "SifaDanisman/1.0" },
  });
  if (!result.ok || !Array.isArray(result.data) || !Array.isArray(result.data[0])) {
    throw new Error("google-translate-failed");
  }
  const translated = result.data[0]
    .map((part) => (Array.isArray(part) ? part[0] : ""))
    .join("")
    .trim();
  if (!translated) throw new Error("google-translate-empty");
  return translated;
}

async function translateMyMemory(text, from, to) {
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text) +
    "&langpair=" +
    encodeURIComponent(`${from}|${to}`);
  const result = await fetchJson(url);
  const translated = String(result.data?.responseData?.translatedText || "").trim();
  if (!result.ok || !translated) throw new Error("mymemory-failed");
  if (/^MYMEMORY WARNING/i.test(translated)) throw new Error("mymemory-quota");
  return translated;
}

async function translateDeepL(text, from, to, apiKey) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("deepl-missing");
  const host = key.endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  const body = new URLSearchParams({
    text,
    source_lang: from.toUpperCase(),
    target_lang: to.toUpperCase() === "EN" ? "EN-US" : to.toUpperCase(),
  });
  const result = await fetchJson(`${host}/v2/translate`, {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const translated = String(result.data?.translations?.[0]?.text || "").trim();
  if (!result.ok || !translated) throw new Error("deepl-failed");
  return translated;
}

async function translateOpenAI(text, from, to, apiKey) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("openai-missing");
  const result = await fetchJson("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You are a professional translator for wellness consultations. Translate the user text accurately. Reply with only the translated text.",
        },
        {
          role: "user",
          content: `Translate from ${from} to ${to}:\n${text}`,
        },
      ],
    }),
  });
  const translated = String(result.data?.choices?.[0]?.message?.content || "").trim();
  if (!result.ok || !translated) throw new Error("openai-failed");
  return translated;
}

async function translateText(text, fromLang, toLang, keys = {}) {
  const original = String(text || "").trim();
  const from = normalizeLang(fromLang);
  const to = normalizeLang(toLang);
  if (!original) return { text: "", from, to, provider: "none" };
  if (from === to) return { text: original, from, to, provider: "same" };

  const key = cacheKey(original, from, to);
  if (cache.has(key)) return cache.get(key);

  const attempts = [];
  if (keys.deeplKey) attempts.push(["deepl", () => translateDeepL(original, from, to, keys.deeplKey)]);
  if (keys.openaiKey) attempts.push(["openai", () => translateOpenAI(original, from, to, keys.openaiKey)]);
  attempts.push(["google", () => translateGoogle(original, from, to)]);
  attempts.push(["mymemory", () => translateMyMemory(original, from, to)]);

  let lastError = null;
  for (const [provider, run] of attempts) {
    try {
      const translated = await run();
      const payload = { text: translated, from, to, provider };
      remember(key, payload);
      return payload;
    } catch (error) {
      lastError = error;
    }
  }
  const fallback = { text: original, from, to, provider: "fallback", error: String(lastError?.message || "translate-failed") };
  return fallback;
}

module.exports = {
  LANGS,
  normalizeLang,
  translateText,
};
