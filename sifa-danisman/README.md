# ŞifaDanışman (ShifaConsult)

Uluslararası uzaktan **bilgilendirme danışmanlığı** sitesi ve kurulabilir PWA. Kupa terapi (hacamat), sülük terapi ve bitkisel karışımlar için yazılı sohbet ile HD görüntülü görüşme sunar; canlı çift yönlü sesli tercüme içerir.

> Geleneksel tamamlayıcı sağlık bilgilendirme danışmanlığıdır; acil tıbbi tanı ve tedavi yerine geçmez.

## Çalıştırma

```bash
cd sifa-danisman
npm install
python3 scripts/generate-icons.py
npm start
```

Uygulama `0.0.0.0` ve `process.env.PORT || 3000` üzerinde dinler.

- `DATABASE_URL` tanımlıysa kullanıcılar, hizmetler, randevular, mesajlar, oturum sırrı ve ödeme ayarları PostgreSQL'de kalıcı tutulur. Uzak sunucular için SSL `{ rejectUnauthorized: false }` kullanılır.
- `DATABASE_URL` yoksa yerel JSON yedek deposu (`data/store.json`) kullanılır.
- `GET /api/health` → `{ ok: true, name: "ŞifaDanışman", storage, persistent }`

Tarayıcıda [http://127.0.0.1:3000](http://127.0.0.1:3000) adresini açın.

## İlk kurulum

1. Ana sayfada **Uzman hesabını kur** ile ilk uzman hesabını oluşturun. İlk kayıt olan kullanıcı da uzman olur.
2. Yönetim panelinden profil, hizmet fiyatları, IBAN/SWIFT, kripto cüzdanları ve isteğe bağlı Stripe/Iyzico bağlantısını kaydedin.
3. **Canlı Tercümeli Test Odası** ile çift yönlü sesli tercümeyi hemen deneyin.

## Ödeme

- **Kredi kartı:** canlı Stripe/Iyzico bağlantısı veya yerleşik **Test / Ön Onay Modu**. Kart numarası saklanmaz.
- **Havale:** IBAN, SWIFT, referans kodu `SD-XXXX` ve dekont bildirimi.
- **Kripto:** USDT TRC20 / ERC20, BTC, ETH + QR kod ve TXID bildirimi.
- Uzman **Ödemeyi Onayla** ile odayı açar.

## Diller

Türkçe, English, Deutsch, العربية (RTL), Русский, Français.

Paylaşılabilir dil adresleri: `/tr`, `/en`, `/de`, `/ar`, `/ru`, `/fr` (sonda `/` olabilir). `/` ziyaretçinin `Accept-Language` / tarayıcı diline göre açılır; desteklenmeyen yabancı diller İngilizceye düşer.

- `GET /robots.txt`
- `GET /sitemap.xml`

## Test

```bash
npm test
npm start
npm run check:browser
```
