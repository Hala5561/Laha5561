# KameraMerkezi

Türkçe, ömür boyu ücretsiz **çoklu kamera izleme paneli**. Kendi yetkili kameralarınız (WebRTC, HLS, MJPEG) ile **Herkese Açık Dünya & Türkiye HD Kameraları** ayrı bölümlerde durur.

## Çalıştırma

```bash
cd kamera-merkezi
npm install
npm start
```

Uygulama `0.0.0.0` ve `process.env.PORT || 3000` üzerinde dinler.

- `DATABASE_URL` tanımlıysa kullanıcılar, kameralar, olaylar ve oturum sırrı PostgreSQL'de kalıcı tutulur. Uzak sunucular (ör. Neon) için SSL `{ rejectUnauthorized: false }` kullanılır.
- `DATABASE_URL` yoksa yerel JSON yedek deposu kullanılır.
- `SESSION_SECRET` yoksa üretilen oturum sırrı `app_meta` içinde saklanır; yeniden başlatmalarda giriş oturumları bozulmaz.
- Açılışta `cameras.type` üzerindeki eski CHECK kısıtı varsa güvenle kaldırılır; `youtube` ve `iframe` türleri kaydedilebilir.

Tarayıcıda [http://127.0.0.1:3000](http://127.0.0.1:3000) adresini açın.

## Özellikler

- Hesap kaydı / giriş (scrypt + HttpOnly imzalı oturum çerezi)
- Kendi kaynaklarınız: WebRTC telefon/PC yayını, HLS, MJPEG/HTTP, YouTube Live HD, demo kamera
- **Herkese Açık Dünya & Türkiye HD Kameraları**: kategorili katalog, Leaflet haritası, arama/filtre, **Yakınımdaki Kameraları Bul**
- Herkese açık yayınları **İzle (HD)** veya **Izgaraya Ekle** ile kaydetme
- Full HD 1080p: WebRTC kalite seçici, yüksek WebRTC bit hızı, hls.js HD başlangıç seviyesi, HD rozeti ve tam ekran HD
- 1'li / 4'lü / 9'lu ızgara ve kamera başına tam ekran
- Anlık fotoğraf (PNG indirme + isteğe bağlı olay kaydı)
- İsteğe bağlı canlı hareket algılama
- RTSP → HLS kurulum rehberi
- Koyu / açık tema ve PWA yükleme

Yalnızca yasal olarak herkese açık şehir, manzara, sahil, liman ve uzay yayınları listelenir. Özel, izinsiz veya kapalı devre kameralar eklenmez. Uzak yayın kapalıysa oynatıcı yedek uyarı gösterir; resmi portal yeni sekmede açılabilir.

## API

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| GET | `/api/health` | Sağlık ve depolama durumu |
| GET | `/api/public-cameras` | Herkese açık HD katalog (koordinat + yayın) |
| GET | `/api/public-hls?u=` | Katalogdaki HLS yayınları için aynı kaynaklı oynatma |
| POST | `/api/auth/register` | Kayıt |
| POST | `/api/auth/login` | Giriş |
| GET | `/api/auth/me` | Oturumdaki kullanıcı |
| POST | `/api/auth/logout` | Çıkış |
| GET/POST | `/api/cameras` | Kamera listesi / ekleme (`youtube` ve `iframe` dahil) |
| PATCH/DELETE | `/api/cameras/:id` | Güncelleme / silme |
| POST | `/api/cameras/:id/rotate-token` | Yayın jetonunu yenile |
| GET/POST | `/api/events` | Olay listesi / anlık görüntü veya hareket kaydı |
| GET | `/yayin/:token` | Kendi cihazınızı kamera yapan yayın sayfası |
| WS | `/ws` | WebRTC sinyalizasyonu |

## Test

```bash
npm test
npm start
npm run check:browser
```
