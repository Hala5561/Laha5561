"use client";

import { useState } from "react";
import { PrivacyAudit } from "@/components/PrivacyAudit";
import { ThemeToggle } from "@/components/ThemeToggle";
import { WireGuardStudio } from "@/components/WireGuardStudio";

type Tab = "audit" | "vpn";

export function AppShell() {
  const [tab, setTab] = useState<Tab>("audit");

  return (
    <div className="pb-16">
      <header className="shell flex flex-col gap-4 py-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--accent)] text-xl font-black text-[#06211e]"
          >
            GK
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--accent)]">
              Kişisel gizlilik araçları
            </p>
            <h1
              className="text-3xl font-semibold leading-none"
              style={{ fontFamily: "var(--font-display), serif" }}
            >
              Gizlilik Kalkanı
            </h1>
          </div>
        </div>
        <ThemeToggle />
      </header>

      <main className="shell grid gap-5">
        <section className="card p-5 sm:p-6">
          <p className="max-w-3xl text-base leading-7">
            Bağlantınızın dışarıya nasıl göründüğünü ölçün, ardından kendi sunucunuz için WireGuard yapılandırması üretin.
            Özel anahtarlar tarayıcıdan çıkmaz; bu site bir VPN çıkış noktası çalıştırmaz.
          </p>
        </section>

        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Araçlar">
          <button
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab === "audit"}
            onClick={() => setTab("audit")}
          >
            Ağ ve Gizlilik
          </button>
          <button
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab === "vpn"}
            data-testid="tab-vpn"
            onClick={() => setTab("vpn")}
          >
            WireGuard VPN
          </button>
        </div>

        {tab === "audit" ? <PrivacyAudit /> : <WireGuardStudio />}
      </main>

      <footer className="shell muted mt-10 text-sm leading-6">
        Gizlilik Kalkanı eğitim ve kişisel kurulum içindir. Yasaları ve hizmet sağlayıcı kurallarını kendi sorumluluğunuzda uygulayın.
      </footer>
    </div>
  );
}
