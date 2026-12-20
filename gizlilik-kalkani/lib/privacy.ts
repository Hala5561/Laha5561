export type WebrtcStatus =
  | "blocked"
  | "mdns-only"
  | "private-only"
  | "public-leak"
  | "unavailable"
  | "error";

export type NetworkCheck = {
  ip: string | null;
  ipSource: string;
  https: boolean;
  protocol: string;
  userAgent: string | null;
  acceptLanguage: string | null;
  geo: {
    city: string | null;
    region: string | null;
    country: string | null;
    isp: string | null;
    org: string | null;
    timezone: string | null;
  } | null;
  geoStatus: "ok" | "skipped" | "unavailable";
  observedAt: string;
};

export type BrowserPrivacy = {
  https: boolean;
  doNotTrack: string;
  cookiesEnabled: boolean;
  timezone: string;
  screen: string;
  language: string;
  languages: string;
};

export type WebrtcResult = {
  status: WebrtcStatus;
  localIps: string[];
  publicIps: string[];
  mdnsNames: string[];
  detail: string;
};

export type ScoreItem = {
  id: string;
  label: string;
  points: number;
  max: number;
  note: string;
};

export type PrivacyScore = {
  total: number;
  grade: string;
  summary: string;
  items: ScoreItem[];
};

export function gradeFor(score: number): string {
  if (score >= 85) return "Güçlü";
  if (score >= 70) return "İyi";
  if (score >= 50) return "Orta";
  return "Zayıf";
}

export function computePrivacyScore(input: {
  network: NetworkCheck | null;
  webrtc: WebrtcResult | null;
  browser: BrowserPrivacy | null;
  pingMs: number | null;
}): PrivacyScore {
  const items: ScoreItem[] = [];

  const https = Boolean(input.network?.https || input.browser?.https);
  items.push({
    id: "https",
    label: "HTTPS bağlantısı",
    points: https ? 22 : 0,
    max: 22,
    note: https
      ? "Sayfa şifreli HTTPS üzerinden açıldı."
      : "Bağlantı HTTPS değil. Mümkünse her zaman HTTPS kullanın.",
  });

  let webrtcPoints = 8;
  let webrtcNote = "WebRTC testi tamamlanamadı; sonuç nötr kabul edildi.";
  if (input.webrtc) {
    switch (input.webrtc.status) {
      case "blocked":
      case "unavailable":
        webrtcPoints = 28;
        webrtcNote = "WebRTC kapalı veya kullanılamıyor; IP sızıntısı görülmedi.";
        break;
      case "mdns-only":
        webrtcPoints = 26;
        webrtcNote =
          "Tarayıcı yerel IP yerine mDNS adı gösteriyor. Bu, modern tarayıcılarda beklenen korumadır.";
        break;
      case "private-only":
        webrtcPoints = 16;
        webrtcNote =
          "Yalnızca yerel ağ IP'si göründü. Genel IP sızmadı, ancak yerel adres bilgisi açığa çıktı.";
        break;
      case "public-leak":
        webrtcPoints = 0;
        webrtcNote =
          "WebRTC genel IP adresinizi gösterdi. VPN kullanırken bu bir sızıntı işaretidir.";
        break;
      default:
        webrtcPoints = 8;
        webrtcNote = input.webrtc.detail;
    }
  }
  items.push({
    id: "webrtc",
    label: "WebRTC IP sızıntısı",
    points: webrtcPoints,
    max: 28,
    note: webrtcNote,
  });

  const dnt = input.browser?.doNotTrack ?? "unspecified";
  const dntOn = dnt === "1" || dnt === "yes";
  items.push({
    id: "dnt",
    label: "Do Not Track",
    points: dntOn ? 8 : 3,
    max: 8,
    note: dntOn
      ? "Tarayıcı Do Not Track sinyalini açık gönderiyor."
      : "Do Not Track kapalı veya tanımsız. Tek başına koruma sağlamaz; izleyici engelleyici daha etkilidir.",
  });

  items.push({
    id: "cookies",
    label: "Çerezler",
    points: input.browser?.cookiesEnabled ? 6 : 8,
    max: 8,
    note: input.browser?.cookiesEnabled
      ? "Çerezler açık. Üçüncü taraf çerezleri sınırlamak gizliliği artırır."
      : "Çerezler kapalı. Bazı siteler düzgün çalışmayabilir.",
  });

  const ping = input.pingMs;
  let pingPoints = 6;
  let pingNote = "Gecikme ölçülemedi.";
  if (ping != null) {
    if (ping < 80) {
      pingPoints = 10;
      pingNote = `Sunucuya gidiş-dönüş yaklaşık ${ping} ms. Bağlantı canlı görünüyor.`;
    } else if (ping < 180) {
      pingPoints = 8;
      pingNote = `Gecikme ${ping} ms. Kullanılabilir, ancak VPN ek yük getirebilir.`;
    } else {
      pingPoints = 5;
      pingNote = `Gecikme ${ping} ms. Ağ yavaş veya uzak olabilir.`;
    }
  }
  items.push({
    id: "ping",
    label: "Bağlantı gecikmesi",
    points: pingPoints,
    max: 10,
    note: pingNote,
  });

  const hasIp = Boolean(input.network?.ip);
  items.push({
    id: "ip",
    label: "Görünen IP farkındalığı",
    points: hasIp ? 12 : 8,
    max: 12,
    note: hasIp
      ? "Sunucu genel IP adresinizi görebiliyor. VPN açıkken burada VPN çıkış IP'si görünmelidir."
      : "IP başlıklardan okunamadı. Yerel geliştirmede bu beklenen bir durumdur.",
  });

  const language = input.browser?.language ?? "";
  items.push({
    id: "fingerprint",
    label: "Tarayıcı özeti",
    points: 12,
    max: 12,
    note: language
      ? `Dil ${language}, saat dilimi ${input.browser?.timezone ?? "bilinmiyor"}. Bu bilgiler parmak izi için kullanılabilir.`
      : "Tarayıcı özeti alındı. Saat dilimi, dil ve ekran çözünürlüğü sitelerce görülebilir.",
  });

  const total = Math.max(
    0,
    Math.min(
      100,
      items.reduce((sum, item) => sum + item.points, 0),
    ),
  );
  const grade = gradeFor(total);
  const summary =
    total >= 85
      ? "Bağlantınız şu an görece korunaklı görünüyor. Yine de telefon ve tarayıcı ayarlarını düzenli kontrol edin."
      : total >= 70
        ? "Temel korumalar yerinde. WebRTC, DNS ve cihaz izinlerini sıkılaştırmak puanı yükseltir."
        : total >= 50
          ? "Bazı gizlilik sinyalleri zayıf. HTTPS, izleyici engelleme ve VPN kullanımını gözden geçirin."
          : "Birkaç önemli koruma eksik. Aşağıdaki kontrol listesiyle başlamanız önerilir.";

  return { total, grade, summary, items };
}

export const PHONE_CHECKLIST = [
  "İşletim sistemi ve uygulamaları güncel tutun.",
  "Güçlü bir ekran kilidi ve mümkünse biyometrik kilit kullanın.",
  "Konum, mikrofon ve kamera izinlerini uygulama bazında gözden geçirin.",
  "Android'de Özel DNS (dns.google veya one.one.one.one), iPhone'da iCloud Özel Relay seçeneklerini değerlendirin.",
  "Güvenmediğiniz Wi-Fi ağlarında WireGuard gibi bir VPN kullanın.",
  "Reklam kimliğini sıfırlayın veya kişiselleştirilmiş reklamları kapatın.",
  "Kullanılmayan Bluetooth, NFC ve konum paylaşımını kapatın.",
  "İki adımlı doğrulamayı e-posta ve önemli hesaplarda açın.",
];

export const BROWSER_CHECKLIST = [
  "Adres çubuğunda kilit simgesi ve HTTPS olduğundan emin olun.",
  "Tarayıcıyı güncel tutun; otomatik güncellemeyi açık bırakın.",
  "Üçüncü taraf çerezleri ve siteler arası izlemeyi sınırlayın.",
  "WebRTC sızıntısını azaltmak için tarayıcı veya eklenti ayarlarını kontrol edin.",
  "Güvenilir bir içerik/izleyici engelleyici kullanın.",
  "Parolaları tarayıcıya dağınık kaydetmek yerine bir parola yöneticisi kullanın.",
  "Gizli pencere sizi anonim yapmaz; yalnızca yerel izleri azaltır.",
  "Tarayıcı eklentilerine yalnızca güvendiğiniz kaynaklardan izin verin.",
];
