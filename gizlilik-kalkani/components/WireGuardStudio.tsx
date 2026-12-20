"use client";

import { useEffect, useMemo, useState } from "react";
import { CopyBlock, downloadText } from "@/components/CopyBlock";
import { QrCode } from "@/components/QrCode";
import { SetupGuide } from "@/components/SetupGuide";
import {
  buildClientConf,
  buildServerConf,
  buildSetupScript,
  clientAddress,
  type DeviceConfig,
  type VpnSettings,
} from "@/lib/configs";
import {
  isEndpointHost,
  isListenPort,
  parseDnsList,
  sanitizeDeviceName,
  slugifyFilename,
} from "@/lib/validate";
import {
  generateKeyPair,
  generatePresharedKey,
  isWireGuardKey,
  parseCidr,
  type KeyPair,
} from "@/lib/wireguard";

const DNS_PRESETS = {
  "cloudflare-quad9": "1.1.1.1, 9.9.9.9",
  cloudflare: "1.1.1.1, 1.0.0.1",
  quad9: "9.9.9.9, 149.112.112.112",
  custom: "",
} as const;

type DnsPreset = keyof typeof DNS_PRESETS;

function newDevice(name: string, usePsk: boolean, subnet: string, index: number): DeviceConfig | null {
  const address = clientAddress(subnet, index);
  if (!address) return null;
  return {
    id: crypto.randomUUID(),
    name,
    keys: generateKeyPair(),
    presharedKey: usePsk ? generatePresharedKey() : undefined,
    address,
  };
}

export function WireGuardStudio() {
  const [endpoint, setEndpoint] = useState("");
  const [port, setPort] = useState("51820");
  const [subnet, setSubnet] = useState("10.8.0.0/24");
  const [dnsPreset, setDnsPreset] = useState<DnsPreset>("cloudflare-quad9");
  const [customDns, setCustomDns] = useState("1.1.1.1, 9.9.9.9");
  const [usePresharedKey, setUsePresharedKey] = useState(true);
  const [serverKeys, setServerKeys] = useState<KeyPair | null>(null);
  const [devices, setDevices] = useState<DeviceConfig[]>([]);
  const [deviceName, setDeviceName] = useState("Tablet");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setServerKeys(generateKeyPair());
    const first = newDevice("Telefon", true, "10.8.0.0/24", 0);
    const second = newDevice("Bilgisayar", true, "10.8.0.0/24", 1);
    setDevices([first, second].filter((item): item is DeviceConfig => Boolean(item)));
  }, []);

  const dnsValue = dnsPreset === "custom" ? customDns : DNS_PRESETS[dnsPreset];

  const settings: VpnSettings | null = useMemo(() => {
    if (!isEndpointHost(endpoint) || !isListenPort(port) || !parseCidr(subnet) || !parseDnsList(dnsValue)) {
      return null;
    }
    return {
      endpoint: endpoint.trim(),
      port: Number(port),
      subnet: subnet.trim(),
      dns: dnsValue,
      usePresharedKey,
    };
  }, [dnsValue, endpoint, port, subnet, usePresharedKey]);

  const hydratedDevices = useMemo(() => {
    return devices
      .map((device, index) => {
        const address = clientAddress(subnet, index);
        return address ? { ...device, address } : null;
      })
      .filter((item): item is DeviceConfig => Boolean(item));
  }, [devices, subnet]);

  const serverConf =
    settings && serverKeys
      ? buildServerConf({ settings, serverKeys, devices: hydratedDevices })
      : "";
  const setupScript =
    settings && serverConf ? buildSetupScript({ settings, serverConf }) : "";

  function regenerateServer() {
    setServerKeys(generateKeyPair());
  }

  function togglePsk(next: boolean) {
    setUsePresharedKey(next);
    setDevices((current) =>
      current.map((device) => ({
        ...device,
        presharedKey: next ? device.presharedKey ?? generatePresharedKey() : undefined,
      })),
    );
  }

  function addDevice() {
    const name = sanitizeDeviceName(deviceName);
    if (!name) {
      setFormError("Cihaz adı boş olamaz.");
      return;
    }
    if (!parseCidr(subnet)) {
      setFormError("Önce geçerli bir VPN alt ağı girin.");
      return;
    }
    const created = newDevice(name, usePresharedKey, subnet, devices.length);
    if (!created) {
      setFormError("Bu alt ağda yeni cihaz için boş adres kalmadı.");
      return;
    }
    setDevices((current) => [...current, created]);
    setDeviceName("");
    setFormError(null);
  }

  function removeDevice(id: string) {
    setDevices((current) => current.filter((device) => device.id !== id));
  }

  function regenerateDevice(id: string) {
    setDevices((current) =>
      current.map((device) =>
        device.id === id
          ? {
              ...device,
              keys: generateKeyPair(),
              presharedKey: usePresharedKey ? generatePresharedKey() : undefined,
            }
          : device,
      ),
    );
  }

  const keysReady =
    Boolean(serverKeys) &&
    isWireGuardKey(serverKeys?.privateKey ?? "") &&
    isWireGuardKey(serverKeys?.publicKey ?? "") &&
    hydratedDevices.every(
      (device) => isWireGuardKey(device.keys.privateKey) && isWireGuardKey(device.keys.publicKey),
    );

  return (
    <div className="grid gap-5">
      <section className="card p-5 sm:p-6">
        <p className="badge">🔒 Anahtarlar yalnızca tarayıcında üretilir, sunucuya gönderilmez</p>
        <h2
          className="mt-4 text-3xl font-semibold"
          style={{ fontFamily: "var(--font-display), serif" }}
        >
          Özel WireGuard VPN kurulumu
        </h2>
        <p className="muted mt-2 max-w-3xl text-sm leading-6">
          Curve25519 anahtarları TweetNaCl ile cihazınızda üretilir. Bu araç bir VPN hizmeti işletmez; kendi VPS sunucunuz için yapılandırma ve QR kod hazırlar.
        </p>
      </section>

      <section className="card p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-bold">Sunucu ayarları</h3>
          <button type="button" className="btn btn-secondary" onClick={regenerateServer}>
            Sunucu anahtarlarını yenile
          </button>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="field">
            <span>VPS IP veya alan adı</span>
            <input
              data-testid="wg-endpoint"
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="203.0.113.10 veya vpn.ornek.com"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>Dinleme portu</span>
            <input
              data-testid="wg-port"
              value={port}
              onChange={(event) => setPort(event.target.value)}
              inputMode="numeric"
            />
          </label>
          <label className="field">
            <span>VPN alt ağı</span>
            <input
              data-testid="wg-subnet"
              value={subnet}
              onChange={(event) => setSubnet(event.target.value)}
            />
          </label>
          <label className="field">
            <span>DNS</span>
            <select
              value={dnsPreset}
              onChange={(event) => setDnsPreset(event.target.value as DnsPreset)}
            >
              <option value="cloudflare-quad9">1.1.1.1, 9.9.9.9</option>
              <option value="cloudflare">Cloudflare (1.1.1.1, 1.0.0.1)</option>
              <option value="quad9">Quad9</option>
              <option value="custom">Özel DNS</option>
            </select>
          </label>
          {dnsPreset === "custom" ? (
            <label className="field md:col-span-2">
              <span>Özel DNS listesi</span>
              <input value={customDns} onChange={(event) => setCustomDns(event.target.value)} />
            </label>
          ) : null}
        </div>
        <label className="mt-4 flex items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            checked={usePresharedKey}
            onChange={(event) => togglePsk(event.target.checked)}
          />
          Her cihaz için PresharedKey üret
        </label>
        {serverKeys ? (
          <dl className="mt-4 grid gap-2 text-sm">
            <div>
              <dt className="font-bold">Sunucu açık anahtarı</dt>
              <dd className="muted break-all" data-testid="wg-server-public">
                {serverKeys.publicKey}
              </dd>
            </div>
            <div>
              <dt className="font-bold">Sunucu özel anahtarı</dt>
              <dd className="muted break-all" data-testid="wg-server-private">
                {serverKeys.privateKey}
              </dd>
            </div>
          </dl>
        ) : null}
        {!settings ? (
          <p className="mt-4 text-sm font-semibold text-[var(--warn)]">
            Yapılandırmaları görmek için geçerli bir sunucu IP/alan adı, port, alt ağ ve DNS girin.
          </p>
        ) : null}
        {keysReady ? (
          <p className="mt-2 text-sm font-semibold text-[var(--good)]" data-testid="wg-keys-valid">
            Üretilen anahtarlar 44 karakterlik geçerli WireGuard anahtarları.
          </p>
        ) : null}
      </section>

      <section className="card p-5 sm:p-6">
        <h3 className="text-lg font-bold">İstemci cihazlar</h3>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            className="min-h-[46px] flex-1 rounded-[14px] border border-[var(--line)] bg-[var(--surface-2)] px-3"
            value={deviceName}
            onChange={(event) => setDeviceName(event.target.value)}
            placeholder="Cihaz adı"
            data-testid="wg-device-name"
          />
          <button type="button" className="btn btn-primary" onClick={addDevice}>
            Cihaz ekle
          </button>
        </div>
        {formError ? <p className="mt-2 text-sm font-semibold text-[var(--bad)]">{formError}</p> : null}

        <div className="mt-5 grid gap-5">
          {hydratedDevices.map((device) => {
            const conf =
              settings && serverKeys
                ? buildClientConf({
                    settings,
                    serverPublicKey: serverKeys.publicKey,
                    device,
                  })
                : "";
            return (
              <article key={device.id} className="rounded-[20px] border border-[var(--line)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h4 className="text-lg font-bold">{device.name}</h4>
                    <p className="muted text-sm">VPN adresi: {device.address}/32</p>
                    <p className="muted mt-1 break-all text-xs" data-testid="wg-client-public">
                      Açık anahtar: {device.keys.publicKey}
                    </p>
                    <p className="muted break-all text-xs" data-testid="wg-client-private">
                      Özel anahtar: {device.keys.privateKey}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => regenerateDevice(device.id)}
                    >
                      Anahtarları yenile
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => removeDevice(device.id)}
                    >
                      Kaldır
                    </button>
                  </div>
                </div>
                {conf ? (
                  <div className="mt-4 grid gap-4 lg:grid-cols-[auto_1fr] lg:items-start">
                    <QrCode value={conf} label={`${device.name} WireGuard QR kodu`} />
                    <div>
                      <pre className="pre" data-testid="client-conf">
                        {conf}
                      </pre>
                      <button
                        type="button"
                        className="btn btn-primary mt-3"
                        onClick={() => downloadText(`${slugifyFilename(device.name)}.conf`, conf)}
                      >
                        .conf indir
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="muted mt-3 text-sm">QR ve .conf için önce sunucu bilgilerini tamamlayın.</p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {serverConf ? (
        <>
          <CopyBlock title="wg0.conf" value={serverConf} filename="wg0.conf" testId="wg0-conf" />
          <CopyBlock
            title="setup-wireguard.sh"
            value={setupScript}
            filename="setup-wireguard.sh"
            testId="setup-script"
            downloadLabel="Betiği indir"
          />
        </>
      ) : null}

      <SetupGuide />
    </div>
  );
}
