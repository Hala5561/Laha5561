# AnimeStüdyo

Türkçe, ömür boyu ücretsiz **Video → Anime Dönüştürücü**. Tarayıcıdaki WebGL2 motoru videoyu ve fotoğrafı cihazda işler. Ön ayarlar ve dönüşüm geçmişi `DATABASE_URL` varsa PostgreSQL’de kalıcı tutulur.

Ayrıca indirilebilir **PC AI (AnimeGANv2) Masaüstü Dönüştürücü** paketi vardır.

## Çalıştırma

```bash
cd anime-studyo
npm install
npm start
```

Uygulama `0.0.0.0` ve `process.env.PORT || 3000` üzerinde dinler.

- `DATABASE_URL` tanımlıysa `presets` ve `conversions` tabloları açılışta oluşturulur.
- `DATABASE_URL` yoksa yerel JSON yedek deposu kullanılır.

## API

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| GET | `/api/health` | Sağlık ve depolama durumu |
| GET/POST | `/api/presets` | Özel stil ön ayarları |
| DELETE | `/api/presets/:id` | Ön ayar silme |
| GET/POST | `/api/conversions` | Dönüşüm geçmişi |
| DELETE | `/api/conversions/:id` | Geçmiş kaydı silme |
| GET | `/api/download-desktop-converter` | Masaüstü dönüştürücü ZIP |

## Test

```bash
npm test
```
