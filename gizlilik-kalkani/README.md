# Gizlilik Kalkanı

Türkçe, mobil uyumlu kişisel gizlilik uygulaması. İki araç sunar:

1. **Ağ ve Gizlilik Kontrolü** — sunucunun gördüğü IP/başlıklar, isteğe bağlı yaklaşık konum, WebRTC sızıntı testi, ping, tarayıcı özeti ve 0–100 gizlilik puanı.
2. **WireGuard kurulum üretici** — X25519 anahtarları tarayıcıda üretilir; `wg0.conf`, `setup-wireguard.sh`, cihaz `.conf` dosyaları ve QR kodlar yerelde hazırlanır.

Özel anahtarlar sunucuya gönderilmez.

## Geliştirme

```bash
npm install
npm run dev
```

Üretim:

```bash
npm run build
npm start
```

## Doğrulama

```bash
npm run smoke
npm run build
npm start
npm run check:browser
```

## Notlar

- `/api/network-check` ziyaretçinin kendi istek başlıklarını okur. Genel IP için `ipwho.is` kullanılır; servis kapalıysa denetim yine tamamlanır.
- WireGuard anahtar üretimi TweetNaCl Curve25519 ile istemci tarafındadır.
- Bu proje bir VPN hizmeti işletmez; kullanıcının kendi VPS kurulumu içindir.
