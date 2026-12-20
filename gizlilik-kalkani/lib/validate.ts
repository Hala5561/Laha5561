const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?!-)[A-Za-z0-9-]{1,63}(?<!-)(?:\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*$/;

export function isIpv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

export function isIpv6(value: string): boolean {
  if (!value.includes(":")) return false;
  try {
    const url = new URL(`http://[${value}]`);
    return url.hostname.replace(/^\[|\]$/g, "").length > 0;
  } catch {
    return false;
  }
}

export function isEndpointHost(value: string): boolean {
  const host = value.trim();
  if (!host || host.length > 253) return false;
  if (isIpv4(host) || isIpv6(host)) return true;
  return HOSTNAME_PATTERN.test(host);
}

export function isListenPort(value: string | number): boolean {
  const port = typeof value === "number" ? value : Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function parseDnsList(value: string): string[] | null {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length === 0 || items.length > 4) return null;
  if (!items.every((item) => isIpv4(item) || isIpv6(item) || HOSTNAME_PATTERN.test(item))) {
    return null;
  }
  return items;
}

export function sanitizeDeviceName(value: string): string {
  return value.replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 32);
}

export function isSafeDeviceName(value: string): boolean {
  const name = sanitizeDeviceName(value);
  return name.length >= 1 && name === value.trim();
}

export function slugifyFilename(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return slug || "cihaz";
}
