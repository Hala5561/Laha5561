"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BROWSER_CHECKLIST,
  PHONE_CHECKLIST,
  computePrivacyScore,
  type BrowserPrivacy,
  type NetworkCheck,
  type PrivacyScore,
  type WebrtcResult,
} from "@/lib/privacy";
import { measurePing, readBrowserPrivacy, runWebrtcLeakTest } from "@/lib/webrtc";

function ScoreRing({ score }: { score: number }) {
  const radius = 54;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (score / 100) * circ;
  const color = score >= 70 ? "var(--good)" : score >= 50 ? "var(--warn)" : "var(--bad)";

  return (
    <svg className="score-ring" viewBox="0 0 128 128" aria-hidden="true">
      <circle cx="64" cy="64" r={radius} fill="none" stroke="var(--line)" strokeWidth="10" />
      <circle
        cx="64"
        cy="64"
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform="rotate(-90 64 64)"
      />
      <text
        x="64"
        y="70"
        textAnchor="middle"
        fontSize="28"
        fontWeight="800"
        fill="currentColor"
      >
        {score}
      </text>
    </svg>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 border-b border-[var(--line)] py-3 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <dt className="text-sm font-bold">{label}</dt>
      <dd className="muted break-all text-sm sm:max-w-[70%] sm:text-right">{value}</dd>
    </div>
  );
}

export function PrivacyAudit() {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [network, setNetwork] = useState<NetworkCheck | null>(null);
  const [webrtc, setWebrtc] = useState<WebrtcResult | null>(null);
  const [browser, setBrowser] = useState<BrowserPrivacy | null>(null);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [score, setScore] = useState<PrivacyScore | null>(null);

  const run = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const browserInfo = readBrowserPrivacy();
      setBrowser(browserInfo);

      const [networkResult, webrtcResult, pingResult] = await Promise.all([
        fetch("/api/network-check", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) {
            throw new Error("Ağ denetimi şu anda yanıt vermedi.");
          }
          return (await response.json()) as NetworkCheck;
        }),
        runWebrtcLeakTest(),
        measurePing(),
      ]);

      setNetwork(networkResult);
      setWebrtc(webrtcResult);
      setPingMs(pingResult);
      setScore(
        computePrivacyScore({
          network: networkResult,
          webrtc: webrtcResult,
          browser: browserInfo,
          pingMs: pingResult,
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kontrol tamamlanamadı.");
    } finally {
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  const geoText = network?.geo
    ? [network.geo.city, network.geo.region, network.geo.country].filter(Boolean).join(", ")
    : network?.geoStatus === "unavailable"
      ? "Konum servisine ulaşılamadı"
      : "Yaklaşık konum yok";

  return (
    <div className="grid gap-5">
      <section className="card p-5 sm:p-7">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-5">
            <div data-testid="privacy-score">{score ? <ScoreRing score={score.total} /> : <div className="score-ring" />}</div>
            <div>
              <p className="muted text-sm font-bold uppercase tracking-[0.16em]">Gizlilik puanı</p>
              <h2
                className="mt-1 text-3xl font-semibold"
                style={{ fontFamily: "var(--font-display), serif" }}
              >
                {score ? `${score.total} / 100 · ${score.grade}` : running ? "Ölçülüyor…" : "Hazır"}
              </h2>
              <p className="muted mt-2 max-w-xl text-sm leading-6">
                {score?.summary ??
                  "Sunucunun gördüğü bağlantı bilgileri, WebRTC sızıntısı ve tarayıcı özeti bir arada değerlendirilir."}
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={running}>
            {running ? "Kontrol sürüyor…" : "Kontrolü yenile"}
          </button>
        </div>
        {error ? <p className="mt-4 text-sm font-semibold text-[var(--bad)]">{error}</p> : null}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <h3 className="text-lg font-bold">Sunucunun gördüğü ağ</h3>
          <p className="muted mt-1 text-sm leading-6">
            Genel IP için yaklaşık konum ve ISS bilgisi, anahtarsız bir konum servisine sorulur. Servis yanıt vermezse denetim yine tamamlanır.
          </p>
          <dl className="mt-3">
            <Row label="Görünen IP" value={network?.ip ?? "Tespit edilemedi"} />
            <Row label="IP kaynağı" value={network?.ipSource ?? "—"} />
            <Row label="HTTPS" value={network ? (network.https ? "Evet" : "Hayır") : "—"} />
            <Row label="Yaklaşık konum" value={geoText} />
            <Row label="ISS / kurum" value={network?.geo?.isp || network?.geo?.org || "—"} />
            <Row label="Tarayıcı dili (başlık)" value={network?.acceptLanguage ?? "—"} />
            <Row label="User-Agent" value={network?.userAgent ?? "—"} />
          </dl>
        </section>

        <section className="card p-5">
          <h3 className="text-lg font-bold">Canlı tarayıcı testleri</h3>
          <dl className="mt-3">
            <Row
              label="WebRTC sonucu"
              value={webrtc ? webrtc.detail : running ? "ICE adayları inceleniyor…" : "—"}
            />
            <Row
              label="WebRTC genel IP"
              value={webrtc?.publicIps.length ? webrtc.publicIps.join(", ") : "Görülmedi"}
            />
            <Row
              label="WebRTC yerel IP"
              value={webrtc?.localIps.length ? webrtc.localIps.join(", ") : "Görülmedi"}
            />
            <Row label="Gecikme (ping)" value={pingMs != null ? `${pingMs} ms` : "—"} />
            <Row label="Do Not Track" value={browser?.doNotTrack ?? "—"} />
            <Row label="Çerezler" value={browser ? (browser.cookiesEnabled ? "Açık" : "Kapalı") : "—"} />
            <Row label="Saat dilimi" value={browser?.timezone ?? "—"} />
            <Row label="Ekran çözünürlüğü" value={browser?.screen ?? "—"} />
            <Row label="Dil" value={browser?.language ?? "—"} />
          </dl>
        </section>
      </div>

      {score ? (
        <section className="card p-5">
          <h3 className="text-lg font-bold">Puan dökümü</h3>
          <div className="mt-3 grid gap-3">
            {score.items.map((item) => (
              <div key={item.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] p-4">
                <div className="flex items-center justify-between gap-3">
                  <strong>{item.label}</strong>
                  <span className="text-sm font-bold">
                    {item.points}/{item.max}
                  </span>
                </div>
                <p className="muted mt-1 text-sm leading-6">{item.note}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <h3 className="text-lg font-bold">Telefon gizliliği kontrol listesi</h3>
          <ul className="mt-3 grid gap-2 text-sm leading-6">
            {PHONE_CHECKLIST.map((item) => (
              <li key={item} className="rounded-xl bg-[var(--surface-2)] px-3 py-2">
                {item}
              </li>
            ))}
          </ul>
        </section>
        <section className="card p-5">
          <h3 className="text-lg font-bold">Tarayıcı gizliliği kontrol listesi</h3>
          <ul className="mt-3 grid gap-2 text-sm leading-6">
            {BROWSER_CHECKLIST.map((item) => (
              <li key={item} className="rounded-xl bg-[var(--surface-2)] px-3 py-2">
                {item}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
