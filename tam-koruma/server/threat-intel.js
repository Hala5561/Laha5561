"use strict";

const DEFAULT_TIMEOUT_MS = 4500;

function abuseKey() {
  return (
    process.env.ABUSECH_AUTH_KEY ||
    process.env.MALWAREBAZAAR_API_KEY ||
    process.env.URLHAUS_AUTH_KEY ||
    ""
  ).trim();
}

async function postForm(url, fields, extraHeaders = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = new URLSearchParams(fields);
    const headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "User-Agent": "TamKoruma/1.0 (security-scanner; +https://github.com/Hala5561/Laha5561)",
      ...extraHeaders,
    };
    const key = abuseKey();
    if (key) headers["Auth-Key"] = key;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: response.ok, status: response.status, json, text };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      json: null,
      error: error.name === "AbortError" ? "timeout" : error.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function lookupMalwareBazaar(sha256) {
  const hash = String(sha256 || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    return { available: false, found: false, reason: "invalid_hash" };
  }
  const result = await postForm("https://mb-api.abuse.ch/api/v1/", {
    query: "get_info",
    hash,
  });
  if (!result.ok || !result.json) {
    return {
      available: false,
      found: false,
      reason: result.error || `http_${result.status || "error"}`,
      authRequired: result.status === 401 || result.status === 403,
    };
  }
  const status = result.json.query_status;
  if (status === "ok" && Array.isArray(result.json.data) && result.json.data.length) {
    const sample = result.json.data[0];
    return {
      available: true,
      found: true,
      signature: sample.signature || null,
      fileType: sample.file_type || null,
      fileName: sample.file_name || null,
      tags: sample.tags || [],
      firstSeen: sample.first_seen || null,
    };
  }
  if (status === "hash_not_found") {
    return { available: true, found: false, reason: "hash_not_found" };
  }
  return {
    available: false,
    found: false,
    reason: status || "unknown",
    authRequired: status === "unauthorized" || status === "no_api_key",
  };
}

async function lookupUrlhaus(url) {
  const result = await postForm("https://urlhaus-api.abuse.ch/v1/url/", { url });
  if (!result.ok || !result.json) {
    return {
      available: false,
      found: false,
      reason: result.error || `http_${result.status || "error"}`,
      authRequired: result.status === 401 || result.status === 403,
    };
  }
  const status = result.json.query_status;
  if (status === "ok") {
    return {
      available: true,
      found: true,
      threat: result.json.threat || "malware_download",
      urlStatus: result.json.url_status || null,
      tags: result.json.tags || [],
      host: result.json.host || null,
      reference: result.json.urlhaus_reference || null,
    };
  }
  if (status === "no_results") {
    return { available: true, found: false, reason: "no_results" };
  }
  return {
    available: false,
    found: false,
    reason: status || "unknown",
    authRequired: status === "unauthorized" || status === "no_api_key",
  };
}

async function lookupPwnedPrefix(prefix) {
  const clean = String(prefix || "").trim().toUpperCase();
  if (!/^[A-F0-9]{5}$/.test(clean)) {
    const err = new Error("SHA-1 öneki 5 hex karakter olmalıdır.");
    err.code = "INVALID_PREFIX";
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.pwnedpasswords.com/range/${clean}`, {
      headers: {
        "Add-Padding": "true",
        "User-Agent": "TamKoruma/1.0 (k-anonymity password check)",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return { available: false, suffixes: [], reason: `http_${response.status}` };
    }
    const text = await response.text();
    const suffixes = [];
    for (const line of text.split(/\r?\n/)) {
      const [suffix, count] = line.split(":");
      if (!suffix) continue;
      suffixes.push({ suffix: suffix.trim().toUpperCase(), count: Number(count) || 0 });
    }
    return { available: true, suffixes };
  } catch (error) {
    return {
      available: false,
      suffixes: [],
      reason: error.name === "AbortError" ? "timeout" : error.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  lookupMalwareBazaar,
  lookupUrlhaus,
  lookupPwnedPrefix,
  abuseKey,
};
