import { isIP } from "node:net";

const hits = new Map<string, number[]>();

export function allowRequest(key: string, limit = 40, windowMs = 60_000): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    const oldest = hits.keys().next().value;
    if (oldest) hits.delete(oldest);
  }
  return true;
}

export function firstValidIp(value: string | null): string | null {
  if (!value) return null;
  const candidate = value.split(",")[0]?.trim() ?? "";
  const cleaned = candidate.replace(/^\[|\]$/g, "");
  return isIP(cleaned) ? cleaned : null;
}

export function extractClientIp(headers: Headers): { ip: string | null; source: string } {
  const checks: Array<[string, string | null]> = [
    ["cf-connecting-ip", headers.get("cf-connecting-ip")],
    ["x-real-ip", headers.get("x-real-ip")],
    ["x-forwarded-for", headers.get("x-forwarded-for")],
  ];
  for (const [source, raw] of checks) {
    const ip = firstValidIp(raw);
    if (ip) return { ip, source };
  }
  return { ip: null, source: "unavailable" };
}

export function isPublicIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return false;
    if (parts[0] === 192 && parts[1] === 168) return false;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false;
    if (parts[0] === 169 && parts[1] === 254) return false;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return false;
    if (parts[0] >= 224) return false;
    return true;
  }
  if (version === 6) {
    const value = ip.toLowerCase();
    if (value === "::1" || value === "::") return false;
    if (value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe80")) {
      return false;
    }
    return true;
  }
  return false;
}

export type GeoResult = {
  city: string | null;
  region: string | null;
  country: string | null;
  isp: string | null;
  org: string | null;
  timezone: string | null;
};

export async function lookupGeo(ip: string): Promise<GeoResult | null> {
  if (!isIP(ip) || !isPublicIp(ip)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      success?: boolean;
      city?: string;
      region?: string;
      country?: string;
      timezone?: { id?: string };
      connection?: { isp?: string; org?: string };
    };
    if (!data.success) return null;
    return {
      city: data.city ?? null,
      region: data.region ?? null,
      country: data.country ?? null,
      isp: data.connection?.isp ?? null,
      org: data.connection?.org ?? null,
      timezone: data.timezone?.id ?? null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function detectHttps(request: Request): { https: boolean; protocol: string } {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded === "https" || forwarded === "http") {
    return { https: forwarded === "https", protocol: forwarded };
  }
  try {
    const protocol = new URL(request.url).protocol.replace(":", "");
    return { https: protocol === "https", protocol };
  } catch {
    return { https: false, protocol: "unknown" };
  }
}
