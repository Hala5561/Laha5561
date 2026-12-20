# Sohbet

Sohbet, ailenizle kullanabileceğiniz gerçek zamanlı bir mesajlaşma uygulamasıdır. `DATABASE_URL` tanımlıysa hesaplar, sohbetler, mesajlar, oturum sırrı, şifreleme/VAPID anahtarları ve yüklenen dosyalar PostgreSQL'de kalıcı tutulur. `DATABASE_URL` yoksa yerel geliştirme için SQLite kullanılır. Mesajlar, yazıyor bilgisi, çevrimiçi / son görülme durumu ve okundu işaretleri Socket.io ile anında iletilir.

Yeni kayıt **yalnızca geçerli bir davet kodu** ile yapılabilir. Böylece uygulamayı bilen yabancılar kendi hesaplarını açamaz.

## Kurulum ve çalıştırma

Gereksinimler: Node.js 18 veya üzeri.

```bash
npm install
npm start
```

Tarayıcıda [http://127.0.0.1:3000](http://127.0.0.1:3000) adresini açın.

Geliştirme için aynı komut yeterlidir:

```bash
npm run dev
```

Uygulama `0.0.0.0:3000` üzerinde dinler. Portu değiştirmek için:

```bash
PORT=8080 npm start
```

## Test hesapları

İlk açılışta örnek aile hesapları otomatik oluşur. Demo modu açıkken giriş ekranındaki kartlara tıklayarak da giriş yapabilirsiniz.

| Rol | Kullanıcı adı | Şifre |
| --- | --- | --- |
| Yönetici | `ayse` | `demo123` |
| Üye | `mehmet` | `demo123` |
| Üye | `zeynep` | `demo123` |
| Üye | `05551234567` | `demo123` |

Örnek davet kodu (çok kullanımlık): `AILE-SOHBET`

Demo modu açıkken bu kod giriş ekranında test notu olarak da yazar. Aileyi gerçek kullanıma alırken yönetici olarak giriş yapıp bu kodu iptal edin ve yeni kodlar üretin.

Örnek hesapları oluşturmamak için:

```bash
SEED_DEMO=0 npm start
```

Bu durumda örnek hesaplar oluşmaz, giriş ekranında test hesapları kutusu görünmez ve ilk kayıt olan kişi davet kodu olmadan **Yönetici** olur. Sonraki her kayıt davet kodu ister.

## Davet kodu nasıl çalışır?

1. Yönetici (`ayse` veya ilk kayıt olan kişi) giriş yapar.
2. Sol menüdeki kalkan simgesinden **Aile Yönetimi** panelini açar.
3. **Davet Kodları** bölümünde aktif kodları görür.
4. **Yeni Davet Kodu Oluştur** ile tek kullanımlık veya çok kullanımlık kod üretir.
5. Kodu aile üyesine iletir. Üye **Kayıt Ol** ekranında **Davet Kodu** alanına bu kodu yazar.
6. Geçersiz, iptal edilmiş veya tükenmiş kodda uygulama **Geçersiz davet kodu** hatası verir.
7. Yönetici bir kodu **İptal Et** ile kapatabilir; iptal edilen kodla yeni kayıt yapılamaz.
8. Gerekirse **Aile Üyeleri** listesinden bir üyeyi kaldırabilir. Yönetici hesabı silinemez.

`DATABASE_URL` yokken davet kodları, üyeler, sohbetler ve mesajlar `data/sohbet.db` dosyasında tutulur; yüklenen fotoğraf ve dosyalar `uploads/` klasöründedir. `DATABASE_URL` varken aynı veriler ve dosya içerikleri PostgreSQL'de saklanır.

## Özellikler

- Kullanıcı adı veya telefon ile kayıt / giriş, şifreler hashlenir
- Profil: görünen ad, Hakkımda, telefon numarası, yüklenen avatar veya renkli baş harf
- Birebir sohbet ve grup sohbeti
- Anlık mesaj, yazıyor..., çevrimiçi ve son görülme
- Gönderildi / iletildi / okundu işaretleri ve okunmamış sayısı
- Emoji, fotoğraf, video, sesli mesaj, sticker ve dosya gönderimi
- Birebir görüntülü ve sesli arama
- Çevrimdışı arama: bekleyen arama, yüksek öncelikli bildirim, cevapsız arama kaydı ve Geri Ara
- İnternet yokken kayıtlı numaradan Normal Hattan Ara (`tel:`)
- Yazıyor / ses kaydediyor göstergeleri
- Gelen mesajı sesli dinleme
- Anahtarsız yabancı dil çevirisi
- Ana ekrana eklenebilir uygulama (PWA)
- Uygulama kapalıyken Web Push bildirimleri (mesaj ve birebir arama)
- İnternet yokken eski sohbetleri okuma ve metin/sticker için otomatik giden kutusu
- Mesaja yanıt verme ve kendi mesajını silme
- Sohbet, kişi ve mesaj arama
- Açık / koyu tema, renk temaları ve sohbet duvar kâğıtları
- Ayarlar paneli: görünüm, bildirim, ses, titreşim, çeviri, telefon numarası ve hesap
- 4 haneli PIN ile uygulama kilidi ve sohbet kilidi
- Kaybolan mesajlar: Kapalı, 24 saat veya 7 gün
- Mesajlar sunucuda AES-256-GCM ile şifreli saklanır
- Sohbet yedeği indirme ve yönetici için aile yedeğini geri yükleme
- Kendi hareketli çıkartmanı fotoğraf veya emoji ile oluşturma
- Mobilde liste ile sohbet arasında geçiş
- Arayüz tamamen Türkçedir

## Veriyi sıfırlama

Sunucuyu durdurun, ardından:

```bash
rm -f data/sohbet.db data/sohbet.db-* data/.jwt-secret
rm -rf uploads/*
mkdir -p uploads
npm start
```

## Render / Railway'e yayınlama

1. Bu depoyu GitHub'a yükleyin.
2. Render veya Railway'de yeni bir **Web Service** oluşturun ve bu depoyu bağlayın.
3. Ortam: **Node**. Build komutu: `npm install`. Start komutu: `npm start`.
4. Platform `PORT` değişkenini kendisi verir. Uygulama `process.env.PORT || 3000` kullanır ve `0.0.0.0` üzerinde dinler; ekstra port ayarı gerekmez.
5. Yayınlandıktan sonra verilen HTTPS adresini tarayıcıda açın.

Kalıcı yayın için bir PostgreSQL veritabanı bağlayın ve `DATABASE_URL` ortam değişkenini verin. Render ücretsiz web servisinde yerel disk geçicidir; `DATABASE_URL` yoksa yeniden dağıtım veya uyku sonrası SQLite dosyası ve `uploads/` silinir. `DATABASE_URL` tanımlıyken uygulama açılışta `PostgreSQL (persistent)` yazar; yoksa `SQLite (local)` yazar. `/api/health` ve `/health` aynı depolama bilgisini döner.

İsteğe bağlı Web Push ayarları: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Bunlar yoksa sunucu ilk açılışta anahtar üretir ve veritabanındaki `app_settings` / `app_meta` tablolarında saklar; ekstra kurulum gerekmez.

İsteğe bağlı mesaj şifreleme anahtarı: `MESSAGE_ENCRYPTION_KEY` veya `CHAT_ENCRYPTION_KEY`. Yoksa sunucu ilk açılışta bir anahtar üretir ve veritabanında saklar. Oturum imza sırrı için `JWT_SECRET` verilebilir; yoksa üretilen sır da veritabanında tutulur, böylece yeniden başlatmadan sonra mevcut giriş çerezleri geçerli kalır.

## Kalıcılık testi

Yerel PostgreSQL ve SQLite için:

```bash
npm test
```

Bu komut şema kurulumunu, `SEED_DEMO=0` davranışını, kayıt/giriş, şifreli mesaj, dosya yükleme, yedekleme ve sunucu yeniden başladıktan sonra oturum, mesaj ve dosyanın durduğunu kontrol eder.

## Duman testi

Sunucu çalışırken:

```bash
npm run smoke
```

Bu komut girişi, davet kodunu, sohbet oluşturmayı, mesajı, fotoğraf/video/ses yüklemeyi, HTTP Range oynatmayı, sticker kaydını, özel hareketli çıkartma oluşturma/listeleme/silme ve sohbette göndermeyi, yazıyor/kayıt olaylarını, arama sinyalini, çevrimdışı bekleyen aramayı, geç bağlanan alıcının aramayı yanıtlamasını, cevapsız arama kaydını, profil telefonunu, PWA dosyalarını, Web Push anahtarını ve aboneliğini, çevrimdışı kuyruk yinelemesini, AES-256-GCM saklamayı, kaybolan mesajları, yedek alma/geri yüklemeyi, service worker önbellek listesini, masaüstü/mobil Ayarlar, Güvenlik, PIN kilidi, telefon ve Çıkartma Yap arayüzünü, çeviri doğrulamasını ve yetkisiz kaydı kontrol eder.
