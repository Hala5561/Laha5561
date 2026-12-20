# KonumTakip

Türkçe, ömür boyu ücretsiz **Araç ve Telefon Takip Uygulaması**. Yalnızca kendi araçlarınız ve açık rıza veren aile telefonları içindir. Gizli takip yoktur; tarayıcı paylaşımı görünür onay ve durdurma bandı ile çalışır.

## Çalıştırma

```bash
cd konum-takip
npm install
npm start
```

Uygulama `0.0.0.0` ve `process.env.PORT || 3000` üzerinde dinler.

- `DATABASE_URL` tanımlıysa kullanıcılar, cihazlar, konumlar, bölgeler, uyarılar ve oturum sırrı PostgreSQL'de kalıcı tutulur. Uzak sunucularda (ör. Neon) SSL `{ rejectUnauthorized: false }` kullanılır.
- `DATABASE_URL` yoksa yerel JSON yedek deposu (`data/store.json`) kullanılır.
- `SESSION_SECRET` verilmezse üretilen sır `app_meta` içinde saklanır; Render uyku/yeniden başlatmada oturumlar bozulmaz.

Tarayıcıda [http://127.0.0.1:3000](http://127.0.0.1:3000) adresini açın.

## Konum gönderme

1. **Tarayıcı paylaşımı:** `/paylas/:token` — rıza metni, `watchPosition`, pil ve Wake Lock.
2. **Webhook:** `GET/POST /api/ingest/:token` — standart JSON, OwnTracks HTTP JSON, Traccar Client / OsmAnd sorgu parametreleri. İsteğe bağlı `plate` / `id` parametresi, aynı paylaşım anahtarına kayıtlı plaka ile eşleşmelidir. Yalnızca plaka ile konum yazılamaz.

OsmAnd / Traccar hızı knot kabul edilir ve km/s'ye çevrilir.

## API

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| GET | `/api/health` | Sağlık ve depolama |
| POST | `/api/auth/register` `/login` `/logout` | Hesap |
| GET | `/api/auth/me` | Oturum |
| CRUD | `/api/devices` | Araç ve telefon (`plate_number`, `phone_number`) |
| GET | `/api/devices/lookup?q=` | Kayıtlı plaka, telefon veya ada göre arama |
| POST | `/api/devices/:id/rotate-token` | Paylaşım anahtarını yenile |
| GET | `/api/devices/:id/history?hours=24` | Rota geçmişi |
| POST | `/api/devices/:id/test-location` | Test konumu |
| CRUD | `/api/geofences` | Güvenli bölgeler |
| GET | `/api/alerts` | Uyarılar |
| GET/POST | `/api/ingest/:token` | Konum alımı |
| GET/POST | `/api/ingest?token=&plate=` | Anahtar + kayıtlı plaka ile konum alımı |

## Test

```bash
npm test
```
