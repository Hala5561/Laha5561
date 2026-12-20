import nacl from "tweetnacl";

export type KeyPair = {
  privateKey: string;
  publicKey: string;
};

const KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function clampPrivateKey(key: Uint8Array): Uint8Array {
  const clamped = new Uint8Array(key);
  clamped[0] &= 248;
  clamped[31] &= 127;
  clamped[31] |= 64;
  return clamped;
}

export function generateKeyPair(): KeyPair {
  const privateKey = clampPrivateKey(nacl.randomBytes(32));
  const publicKey = nacl.scalarMult.base(privateKey);
  return {
    privateKey: bytesToBase64(privateKey),
    publicKey: bytesToBase64(publicKey),
  };
}

export function generatePresharedKey(): string {
  return bytesToBase64(nacl.randomBytes(32));
}

export function isWireGuardKey(value: string): boolean {
  if (!KEY_PATTERN.test(value)) return false;
  try {
    return base64ToBytes(value).length === 32;
  } catch {
    return false;
  }
}

export function publicFromPrivate(privateKeyB64: string): string {
  const priv = clampPrivateKey(base64ToBytes(privateKeyB64));
  return bytesToBase64(nacl.scalarMult.base(priv));
}

export function parseCidr(
  cidr: string,
): { network: number; prefix: number; size: number } | null {
  const match = cidr.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (!match) return null;
  const prefix = Number(match[2]);
  if (!Number.isInteger(prefix) || prefix < 8 || prefix > 30) return null;
  const parts = match[1].split(".").map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  const ip =
    ((parts[0] << 24) >>> 0) +
    (parts[1] << 16) +
    (parts[2] << 8) +
    parts[3];
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  const network = (ip & mask) >>> 0;
  return { network, prefix, size: 2 ** (32 - prefix) };
}

export function hostAddress(cidr: string, hostIndex: number): string | null {
  const parsed = parseCidr(cidr);
  if (!parsed) return null;
  if (hostIndex < 1 || hostIndex >= parsed.size - 1) return null;
  const ip = (parsed.network + hostIndex) >>> 0;
  return [
    (ip >>> 24) & 255,
    (ip >>> 16) & 255,
    (ip >>> 8) & 255,
    ip & 255,
  ].join(".");
}

export function networkAddress(cidr: string): string | null {
  const parsed = parseCidr(cidr);
  if (!parsed) return null;
  const ip = parsed.network >>> 0;
  return `${[(ip >>> 24) & 255, (ip >>> 16) & 255, (ip >>> 8) & 255, ip & 255].join(".")}/${parsed.prefix}`;
}
