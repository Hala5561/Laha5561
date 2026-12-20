# Tam Koruma

Türkçe, ömür boyu ücretsiz **Web Güvenlik Tarayıcısı** ve indirilebilir **Masaüstü Dosya Tarayıcısı**.

Web uygulaması dosya özeti, bağlantı ve şifre sızıntısı kontrolleri sunar. İşletim sistemi çekirdeği düzeyinde gerçek zamanlı antivirüsün yerini tutmaz; onu tamamlar.

## Çalıştırma

```bash
cd tam-koruma
npm install
npm start
```

Uygulama `0.0.0.0` ve `process.env.PORT || 3000` üzerinde dinler.

- `DATABASE_URL` tanımlıysa tarama geçmişi PostgreSQL'de kalıcı tutulur.
- `DATABASE_URL` yoksa yerel JSON yedek deposu kullanılır.
- Abuse.ch canlı istihbaratı için isteğe bağlı `ABUSECH_AUTH_KEY` (`https://auth.abuse.ch/`). Anahtar yoksa sezgisel analiz yine çalışır.

## API

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| GET | `/api/health` | Sağlık ve depolama durumu |
| POST | `/api/scan-file` | SHA-256 + meta veri ile dosya taraması |
| POST | `/api/scan-url` | Bağlantı / oltalama taraması |
| POST | `/api/check-password-prefix` | HIBP k-anonimlik öneki |
| POST | `/api/password-check-summary` | Anonim şifre kontrol özeti (şifre saklanmaz) |
| GET | `/api/history` | Tarama geçmişi ve özet |
| DELETE | `/api/history/:id` | Kayıt silme |
| GET | `/api/download-desktop-scanner` | Masaüstü tarayıcı ZIP |

## Masaüstü tarayıcı

`desktop-scanner/` içindeki `tam_koruma_scanner.py` yalnızca Python 3 standart kütüphanesini kullanır.

```bash
python3 desktop-scanner/tam_koruma_scanner.py --path ./ornek --quarantine --report
```

## Test

```bash
npm test
npm start
npm run check:browser
```
