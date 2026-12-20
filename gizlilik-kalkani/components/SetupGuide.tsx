export function SetupGuide() {
  const steps = [
    {
      title: "1. VPS hazırlayın",
      body: "Ubuntu veya Debian bir sunucu kiralayın. SSH ile bağlanın, bu sayfada üretilen setup-wireguard.sh dosyasını sunucuya kopyalayın ve `sudo bash setup-wireguard.sh` ile çalıştırın. Betik WireGuard kurar, IP yönlendirmeyi açar, UDP portunu güvenlik duvarına ekler ve wg-quick@wg0 servisini başlatır.",
    },
    {
      title: "2. Android veya iPhone",
      body: "Resmi WireGuard uygulamasını yükleyin. Yeni tünel ekleyin, QR kodu tara seçeneğini kullanın ve bu sayfadaki ilgili cihazın QR kodunu okutun. Tüneli açtığınızda trafik kendi sunucunuz üzerinden çıkar.",
    },
    {
      title: "3. Windows veya Mac",
      body: "wireguard.com adresinden resmi istemciyi kurun. İçe aktar ile cihazın .conf dosyasını seçin veya yapılandırmayı yapıştırın. Tüneli etkinleştirin. Bağlantı sonrası Ağ ve Gizlilik sekmesinde görünen IP'nin sunucu IP'nize döndüğünü kontrol edin.",
    },
    {
      title: "4. Anahtarları saklayın",
      body: "Özel anahtarlar yalnızca tarayıcınızda üretilir ve sayfa yenilenince silinir. .conf dosyalarını güvenli bir yerde saklayın; özel anahtarı kimseyle paylaşmayın.",
    },
  ];

  return (
    <section className="card p-5 sm:p-6">
      <h3
        className="text-2xl font-semibold"
        style={{ fontFamily: "var(--font-display), serif" }}
      >
        Adım adım kurulum rehberi
      </h3>
      <div className="mt-4 grid gap-3">
        {steps.map((step) => (
          <article key={step.title} className="rounded-2xl bg-[var(--surface-2)] p-4">
            <h4 className="font-bold">{step.title}</h4>
            <p className="muted mt-2 text-sm leading-6">{step.body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
