import { hostAddress, networkAddress, type KeyPair } from "./wireguard";
import { parseDnsList } from "./validate";

export type DeviceConfig = {
  id: string;
  name: string;
  keys: KeyPair;
  presharedKey?: string;
  address: string;
};

export type VpnSettings = {
  endpoint: string;
  port: number;
  subnet: string;
  dns: string;
  usePresharedKey: boolean;
};

export function clientAddress(subnet: string, deviceIndex: number): string | null {
  return hostAddress(subnet, deviceIndex + 2);
}

export function serverAddress(subnet: string): string | null {
  return hostAddress(subnet, 1);
}

export function buildClientConf(options: {
  settings: VpnSettings;
  serverPublicKey: string;
  device: DeviceConfig;
}): string {
  const dns = parseDnsList(options.settings.dns)?.join(", ") ?? options.settings.dns;
  const endpointHost = options.settings.endpoint.includes(":")
    ? `[${options.settings.endpoint}]`
    : options.settings.endpoint;
  const lines = [
    "[Interface]",
    `PrivateKey = ${options.device.keys.privateKey}`,
    `Address = ${options.device.address}/32`,
    `DNS = ${dns}`,
    "",
    "[Peer]",
    `PublicKey = ${options.serverPublicKey}`,
  ];
  if (options.settings.usePresharedKey && options.device.presharedKey) {
    lines.push(`PresharedKey = ${options.device.presharedKey}`);
  }
  lines.push(
    `Endpoint = ${endpointHost}:${options.settings.port}`,
    "AllowedIPs = 0.0.0.0/0, ::/0",
    "PersistentKeepalive = 25",
    "",
  );
  return lines.join("\n");
}

export function buildServerConf(options: {
  settings: VpnSettings;
  serverKeys: KeyPair;
  devices: DeviceConfig[];
}): string {
  const address = serverAddress(options.settings.subnet);
  const lines = [
    "[Interface]",
    `Address = ${address}/${options.settings.subnet.split("/")[1]}`,
    `ListenPort = ${options.settings.port}`,
    `PrivateKey = ${options.serverKeys.privateKey}`,
    "PostUp = iptables -A FORWARD -i wg0 -j ACCEPT; iptables -A FORWARD -o wg0 -j ACCEPT; iptables -t nat -A POSTROUTING -o $(ip route | awk '/default/ {print $5; exit}') -j MASQUERADE",
    "PostDown = iptables -D FORWARD -i wg0 -j ACCEPT; iptables -D FORWARD -o wg0 -j ACCEPT; iptables -t nat -D POSTROUTING -o $(ip route | awk '/default/ {print $5; exit}') -j MASQUERADE",
    "",
  ];

  for (const device of options.devices) {
    lines.push(`# ${device.name}`);
    lines.push("[Peer]");
    lines.push(`PublicKey = ${device.keys.publicKey}`);
    if (options.settings.usePresharedKey && device.presharedKey) {
      lines.push(`PresharedKey = ${device.presharedKey}`);
    }
    lines.push(`AllowedIPs = ${device.address}/32`);
    lines.push("");
  }

  return lines.join("\n");
}

export function buildSetupScript(options: {
  settings: VpnSettings;
  serverConf: string;
}): string {
  const cidr = networkAddress(options.settings.subnet) ?? options.settings.subnet;
  return `#!/usr/bin/env bash
# Gizlilik Kalkanı — WireGuard sunucu kurulumu (Ubuntu/Debian)
# Bu betiği kendi VPS'inizde root veya sudo ile çalıştırın.
set -euo pipefail

if [[ "\${EUID}" -ne 0 ]]; then
  echo "Lütfen root olarak veya sudo ile çalıştırın."
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y wireguard wireguard-tools iptables

install -d -m 700 /etc/wireguard
cat > /etc/wireguard/wg0.conf <<'EOFWG'
${options.serverConf.trim()}
EOFWG
chmod 600 /etc/wireguard/wg0.conf

cat > /etc/sysctl.d/99-gizlilik-kalkani.conf <<'EOFSYS'
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
EOFSYS
sysctl --system >/dev/null

if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH
  ufw allow ${options.settings.port}/udp
  ufw --force enable || true
fi

systemctl enable --now wg-quick@wg0
systemctl restart wg-quick@wg0

echo
echo "WireGuard kuruldu."
echo "Arayüz: wg0"
echo "VPN ağı: ${cidr}"
echo "Dinlenen port: ${options.settings.port}/udp"
echo "Durum için: wg show"
`;
}
