import type { WebrtcResult } from "./privacy";

const IPV4 =
  /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
const IPV6 = /\b(?:[a-f0-9]{1,4}:){2,7}[a-f0-9]{1,4}\b/gi;
const MDNS = /\b[a-f0-9-]{8,}\.local\b/gi;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts[0] === 10 || parts[0] === 127) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const value = ip.toLowerCase();
  return (
    value === "::1" ||
    value.startsWith("fc") ||
    value.startsWith("fd") ||
    value.startsWith("fe80")
  );
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export async function runWebrtcLeakTest(timeoutMs = 4500): Promise<WebrtcResult> {
  if (typeof RTCPeerConnection === "undefined") {
    return {
      status: "unavailable",
      localIps: [],
      publicIps: [],
      mdnsNames: [],
      detail: "Bu tarayıcı WebRTC desteklemiyor.",
    };
  }

  const localIps: string[] = [];
  const publicIps: string[] = [];
  const mdnsNames: string[] = [];

  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });

  try {
    pc.createDataChannel("gizlilik-kalkani");
    const finished = new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => resolve(), timeoutMs);
      pc.onicecandidate = (event) => {
        if (!event.candidate) {
          window.clearTimeout(timer);
          resolve();
          return;
        }
        const text = event.candidate.candidate || "";
        const mdns = text.match(MDNS) ?? [];
        mdnsNames.push(...mdns);
        const v4 = text.match(IPV4) ?? [];
        const v6 = text.match(IPV6) ?? [];
        for (const ip of [...v4, ...v6]) {
          if (ip.includes(".") ? isPrivateIpv4(ip) : isPrivateIpv6(ip)) {
            localIps.push(ip);
          } else if (!ip.endsWith(".local")) {
            publicIps.push(ip);
          }
        }
      };
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await finished;
  } catch {
    pc.close();
    return {
      status: "error",
      localIps: unique(localIps),
      publicIps: unique(publicIps),
      mdnsNames: unique(mdnsNames),
      detail: "WebRTC testi çalıştırılamadı. Tarayıcı veya eklenti engellemiş olabilir.",
    };
  }

  pc.close();

  const result: WebrtcResult = {
    status: "mdns-only",
    localIps: unique(localIps),
    publicIps: unique(publicIps),
    mdnsNames: unique(mdnsNames),
    detail: "",
  };

  if (result.publicIps.length > 0) {
    result.status = "public-leak";
    result.detail = `WebRTC genel IP gösterdi: ${result.publicIps.join(", ")}`;
  } else if (result.localIps.length > 0) {
    result.status = "private-only";
    result.detail = `Yalnızca yerel IP göründü: ${result.localIps.join(", ")}`;
  } else if (result.mdnsNames.length > 0) {
    result.status = "mdns-only";
    result.detail = "Yerel adresler mDNS ile gizlendi; genel IP sızıntısı yok.";
  } else {
    result.status = "blocked";
    result.detail = "ICE adayı toplanamadı. WebRTC kısıtlanmış olabilir.";
  }

  return result;
}

export function readBrowserPrivacy(): {
  https: boolean;
  doNotTrack: string;
  cookiesEnabled: boolean;
  timezone: string;
  screen: string;
  language: string;
  languages: string;
} {
  const dntRaw =
    navigator.doNotTrack ||
    (window as Window & { doNotTrack?: string }).doNotTrack ||
    (navigator as Navigator & { msDoNotTrack?: string }).msDoNotTrack ||
    "unspecified";

  return {
    https: window.location.protocol === "https:",
    doNotTrack: String(dntRaw),
    cookiesEnabled: navigator.cookieEnabled,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "bilinmiyor",
    screen: `${window.screen.width}×${window.screen.height}`,
    language: navigator.language || "bilinmiyor",
    languages: (navigator.languages || []).join(", ") || navigator.language,
  };
}

export async function measurePing(samples = 3): Promise<number | null> {
  const times: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    const started = performance.now();
    try {
      const response = await fetch(`/api/ping?t=${Date.now()}-${i}`, {
        cache: "no-store",
      });
      if (!response.ok) continue;
      times.push(Math.round(performance.now() - started));
    } catch {
      // Keep going; a later sample may succeed.
    }
  }
  if (times.length === 0) return null;
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}
