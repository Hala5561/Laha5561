# KameraMerkezi

Türkçe, ömür boyu ücretsiz **çoklu kamera izleme paneli**. Yalnızca **kendi yetkili kameralarınız** içindir: kendi IP/güvenlik kameralarınız ve kendi telefon veya bilgisayarlarınızı canlı WebRTC kameraya dönüştürme.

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

Tarayıcıda [http://127.0.0.1:3000](http://127.0.0.1:3000) adresini açın.

## Özellikler

- Hesap kaydı / giriş (scrypt + HttpOnly imzalı oturum çerezi)
- 4 kamera kaynağı: WebRTC telefon/PC yayını, HLS, MJPEG/HTTP anlık görüntü, demo kamera
- 1'li / 4'lü / 9'lu ızgara ve kamera başına tam ekran
- Anlık fotoğraf (PNG indirme + isteğe bağlı olay kaydı)
- İsteğe bağlı canlı hareket algılama
- RTSP → HLS kurulum rehberi
- Koyu / açık tema ve PWA yükleme

## API

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| GET | `/api/health` | Sağlık ve depolama durumu |
| POST | `/api/auth/register` | Kayıt |
| POST | `/api/auth/login` | Giriş |
| GET | `/api/auth/me` | Oturumdaki kullanıcı |
| POST | `/api/auth/logout` | Çıkış |
| GET/POST | `/api/cameras` | Kamera listesi / ekleme |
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
