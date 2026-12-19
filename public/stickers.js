(function () {
  const CATEGORIES = [
    { id: "selam", title: "Selam & Sevgi", ids: ["wave", "heart", "hug", "kiss", "love"] },
    { id: "tepki", title: "Gülme & Tepki", ids: ["laugh", "thumbs-up", "wow", "cry", "ok", "angry"] },
    { id: "kutlama", title: "Kutlama & Aile", ids: ["party", "clap", "cake", "family", "gift"] },
    { id: "gunluk", title: "Günlük", ids: ["tea", "coffee", "morning", "night", "home"] },
  ];

  const LABELS = {
    wave: "Selam",
    heart: "Kalp",
    hug: "Sarılma",
    kiss: "Öpücük",
    love: "Seviyorum",
    laugh: "Kahkaha",
    "thumbs-up": "Beğendim",
    wow: "Şaşkın",
    cry: "Üzgün",
    ok: "Tamam",
    angry: "Kızgın",
    party: "Kutlama",
    clap: "Alkış",
    cake: "Pasta",
    family: "Aile",
    gift: "Hediye",
    tea: "Çay zamanı",
    coffee: "Kahve",
    morning: "Günaydın",
    night: "İyi geceler",
    home: "Ev",
  };

  function svg(inner, cls) {
    return `<svg class="sticker-svg ${cls}" viewBox="0 0 128 128" aria-hidden="true">${inner}</svg>`;
  }

  const ART = {
    wave: svg(`
      <circle cx="64" cy="70" r="34" fill="#f6c453"/>
      <circle cx="52" cy="64" r="4" fill="#3f2a14"/>
      <circle cx="76" cy="64" r="4" fill="#3f2a14"/>
      <path d="M50 80c6 8 22 8 28 0" fill="none" stroke="#3f2a14" stroke-width="4" stroke-linecap="round"/>
      <g class="sticker-wave-hand">
        <rect x="90" y="28" width="16" height="34" rx="8" fill="#f6c453"/>
        <rect x="84" y="24" width="8" height="22" rx="4" fill="#f6c453"/>
        <rect x="104" y="26" width="8" height="22" rx="4" fill="#f6c453"/>
      </g>
    `, "sticker-wave"),
    heart: svg(`
      <path class="sticker-heart-shape" d="M64 104S20 78 20 50c0-16 12-26 26-26 10 0 16 6 18 12 2-6 8-12 18-12 14 0 26 10 26 26 0 28-44 54-44 54z" fill="#e11d48"/>
    `, "sticker-heart"),
    hug: svg(`
      <circle cx="44" cy="58" r="22" fill="#f6c453"/>
      <circle cx="84" cy="58" r="22" fill="#f2b880"/>
      <circle cx="38" cy="54" r="3" fill="#3f2a14"/>
      <circle cx="50" cy="54" r="3" fill="#3f2a14"/>
      <circle cx="78" cy="54" r="3" fill="#3f2a14"/>
      <circle cx="90" cy="54" r="3" fill="#3f2a14"/>
      <path d="M36 66c4 5 12 5 16 0M76 66c4 5 12 5 16 0" fill="none" stroke="#3f2a14" stroke-width="3" stroke-linecap="round"/>
      <path class="sticker-hug-arms" d="M28 78c10 18 62 18 72 0" fill="none" stroke="#0f766e" stroke-width="8" stroke-linecap="round"/>
    `, "sticker-hug"),
    kiss: svg(`
      <circle cx="64" cy="68" r="34" fill="#f6c453"/>
      <circle cx="52" cy="62" r="4" fill="#3f2a14"/>
      <path d="M74 60c4 0 6 4 4 7" fill="none" stroke="#3f2a14" stroke-width="3" stroke-linecap="round"/>
      <ellipse cx="66" cy="82" rx="8" ry="5" fill="#e11d48"/>
      <path class="sticker-kiss-heart" d="M96 34c0-6 8-8 10-2 2-6 10-4 10 2 0 8-10 14-10 14s-10-6-10-14z" fill="#fb7185"/>
    `, "sticker-kiss"),
    love: svg(`
      <circle cx="64" cy="70" r="34" fill="#f6c453"/>
      <path d="M46 64c0-6 8-8 10-2 2-6 10-4 10 2 0 7-10 12-10 12s-10-5-10-12z" fill="#e11d48"/>
      <path d="M66 64c0-6 8-8 10-2 2-6 10-4 10 2 0 7-10 12-10 12s-10-5-10-12z" fill="#e11d48"/>
      <path d="M50 84c8 8 20 8 28 0" fill="none" stroke="#3f2a14" stroke-width="4" stroke-linecap="round"/>
      <path class="sticker-love-float" d="M98 28c0-5 7-7 9-2 2-5 9-3 9 2 0 7-9 12-9 12s-9-5-9-12z" fill="#fb7185"/>
    `, "sticker-love"),
    laugh: svg(`
      <circle cx="64" cy="68" r="36" fill="#f6c453"/>
      <path d="M42 58c6-8 14-8 20 0M66 58c6-8 14-8 20 0" fill="none" stroke="#3f2a14" stroke-width="4" stroke-linecap="round"/>
      <path d="M46 78c8 14 28 14 36 0" fill="#3f2a14"/>
      <ellipse class="sticker-tear left" cx="40" cy="78" rx="5" ry="8" fill="#38bdf8"/>
      <ellipse class="sticker-tear right" cx="90" cy="78" rx="5" ry="8" fill="#38bdf8"/>
    `, "sticker-laugh"),
    "thumbs-up": svg(`
      <g class="sticker-thumb">
        <rect x="28" y="58" width="22" height="40" rx="8" fill="#0f766e"/>
        <path d="M50 70h18c8 0 12-8 10-16l-4-16c-1-5 3-10 8-8 4 2 6 8 5 13l-3 17h18c8 0 12 8 8 16l-10 24c-2 5-7 8-12 8H50V70z" fill="#f6c453"/>
      </g>
    `, "sticker-thumbsup"),
    wow: svg(`
      <circle cx="64" cy="68" r="36" fill="#f6c453"/>
      <circle cx="50" cy="60" r="6" fill="#3f2a14"/>
      <circle cx="78" cy="60" r="6" fill="#3f2a14"/>
      <ellipse class="sticker-wow-mouth" cx="64" cy="84" rx="10" ry="12" fill="#3f2a14"/>
    `, "sticker-wow"),
    cry: svg(`
      <circle cx="64" cy="68" r="36" fill="#f6c453"/>
      <circle cx="50" cy="62" r="4" fill="#3f2a14"/>
      <circle cx="78" cy="62" r="4" fill="#3f2a14"/>
      <path d="M50 88c8-8 20-8 28 0" fill="none" stroke="#3f2a14" stroke-width="4" stroke-linecap="round"/>
      <path class="sticker-cry-drop" d="M48 70c0 10-6 16-6 16s-6-6-6-16 6-10 6-10 6 0 6 10z" fill="#38bdf8"/>
    `, "sticker-cry"),
    ok: svg(`
      <circle class="sticker-ok-ring" cx="64" cy="64" r="40" fill="#d7f3ee" stroke="#0f766e" stroke-width="8"/>
      <path d="M42 66l14 14 30-32" fill="none" stroke="#0f766e" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    `, "sticker-ok"),
    angry: svg(`
      <circle cx="64" cy="68" r="36" fill="#fb7185"/>
      <path d="M42 54l16 8M86 54l-16 8" stroke="#3f2a14" stroke-width="4" stroke-linecap="round"/>
      <circle cx="50" cy="66" r="4" fill="#3f2a14"/>
      <circle cx="78" cy="66" r="4" fill="#3f2a14"/>
      <path d="M50 88c8-6 20-6 28 0" fill="none" stroke="#3f2a14" stroke-width="4" stroke-linecap="round"/>
      <g class="sticker-angry-puff">
        <circle cx="98" cy="34" r="8" fill="#fecdd3"/>
        <circle cx="108" cy="26" r="5" fill="#fecdd3"/>
      </g>
    `, "sticker-angry"),
    party: svg(`
      <path d="M28 96l28-68 44 28-72 40z" fill="#f59e0b"/>
      <path d="M56 28l8 8" stroke="#0f766e" stroke-width="4"/>
      <g class="sticker-confetti">
        <rect x="78" y="22" width="8" height="8" rx="2" fill="#e11d48"/>
        <rect x="98" y="38" width="8" height="8" rx="2" fill="#2563eb"/>
        <rect x="88" y="58" width="8" height="8" rx="2" fill="#16a34a"/>
        <circle cx="70" cy="18" r="4" fill="#a855f7"/>
      </g>
    `, "sticker-party"),
    clap: svg(`
      <g class="sticker-clap left"><path d="M30 78c0-18 10-34 24-40l8 18c-8 4-12 12-12 22v20H30V78z" fill="#f6c453"/></g>
      <g class="sticker-clap right"><path d="M98 78c0-18-10-34-24-40l-8 18c8 4 12 12 12 22v20h20V78z" fill="#f2b880"/></g>
    `, "sticker-clap"),
    cake: svg(`
      <rect x="28" y="62" width="72" height="36" rx="8" fill="#f9a8d4"/>
      <rect x="28" y="54" width="72" height="16" rx="6" fill="#fff7ed"/>
      <rect class="sticker-candle" x="60" y="28" width="8" height="26" rx="3" fill="#38bdf8"/>
      <ellipse class="sticker-flame" cx="64" cy="24" rx="5" ry="8" fill="#f59e0b"/>
    `, "sticker-cake"),
    family: svg(`
      <circle cx="40" cy="50" r="14" fill="#f6c453"/>
      <circle cx="88" cy="50" r="14" fill="#f2b880"/>
      <circle cx="64" cy="62" r="12" fill="#fdba74"/>
      <path d="M22 96c4-18 16-26 18-26s14 8 18 26M70 96c4-16 14-24 18-24s14 8 18 24M50 100c3-12 10-18 14-18s11 6 14 18" fill="#0f766e"/>
      <g class="sticker-family-heart"><path d="M58 28c0-5 7-7 9-2 2-5 9-3 9 2 0 7-9 12-9 12s-9-5-9-12z" fill="#e11d48"/></g>
    `, "sticker-family"),
    gift: svg(`
      <rect x="28" y="54" width="72" height="48" rx="8" fill="#0f766e"/>
      <rect x="28" y="46" width="72" height="16" rx="6" fill="#115e59"/>
      <rect x="60" y="46" width="8" height="56" fill="#f6c453"/>
      <path class="sticker-bow" d="M64 46c-16-18-28-4-16 4h16m0-4c16-18 28-4 16 4H64" fill="#e11d48"/>
    `, "sticker-gift"),
    tea: svg(`
      <path d="M34 50h52v28c0 16-12 26-26 26S34 94 34 78V50z" fill="#f8fafc" stroke="#0f766e" stroke-width="4"/>
      <path d="M86 58h12c8 0 12 8 8 16s-12 10-20 8" fill="none" stroke="#0f766e" stroke-width="4"/>
      <g class="sticker-steam">
        <path d="M50 42c0-8 6-8 6-16" fill="none" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/>
        <path d="M64 42c0-8 6-8 6-16" fill="none" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/>
      </g>
      <text x="64" y="118" text-anchor="middle" font-size="12" font-family="Manrope, sans-serif" fill="#0f766e">Çay</text>
    `, "sticker-tea"),
    coffee: svg(`
      <path d="M36 52h48v30c0 14-10 24-24 24s-24-10-24-24V52z" fill="#7c4a2d"/>
      <path d="M84 60h10c8 0 10 8 6 14s-10 8-16 6" fill="none" stroke="#7c4a2d" stroke-width="4"/>
      <g class="sticker-steam">
        <path d="M50 44c0-8 6-8 6-16" fill="none" stroke="#a8a29e" stroke-width="3" stroke-linecap="round"/>
        <path d="M64 44c0-8 6-8 6-16" fill="none" stroke="#a8a29e" stroke-width="3" stroke-linecap="round"/>
      </g>
    `, "sticker-coffee"),
    morning: svg(`
      <circle class="sticker-sun" cx="64" cy="64" r="22" fill="#f59e0b"/>
      <g class="sticker-rays" stroke="#f59e0b" stroke-width="5" stroke-linecap="round">
        <path d="M64 18v12M64 98v12M18 64h12M98 64h12M30 30l8 8M90 90l8 8M98 30l-8 8M38 90l-8 8"/>
      </g>
    `, "sticker-morning"),
    night: svg(`
      <circle cx="64" cy="64" r="40" fill="#1e293b"/>
      <path d="M74 36c-16 4-26 18-26 34 0 14 8 26 20 32-20 2-38-14-38-36 0-20 16-36 36-36 3 0 6 0 8 1z" fill="#fde68a"/>
      <circle class="sticker-star" cx="92" cy="44" r="3" fill="#f8fafc"/>
      <circle class="sticker-star delay" cx="84" cy="78" r="2" fill="#f8fafc"/>
    `, "sticker-night"),
    home: svg(`
      <path d="M20 62L64 26l44 36v42H20V62z" fill="#0f766e"/>
      <rect x="54" y="74" width="20" height="30" fill="#f3efe6"/>
      <rect class="sticker-window" x="34" y="70" width="14" height="14" rx="2" fill="#fde68a"/>
      <rect class="sticker-window delay" x="80" y="70" width="14" height="14" rx="2" fill="#fde68a"/>
    `, "sticker-home"),
  };

  function render(id) {
    return ART[id] || ART.heart;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function renderCustom(sticker) {
    if (!sticker) return "";
    const shape = ["round", "square", "heart", "star"].includes(sticker.shape) ? sticker.shape : "round";
    const animation = ["bounce", "pulse", "shake", "spin", "glow", "rainbow"].includes(sticker.animation)
      ? sticker.animation
      : "bounce";
    const captionPos = sticker.captionPos === "top" ? "top" : "bottom";
    const from = sticker.bgFrom || "#0f766e";
    const to = sticker.bgTo || "#115e59";
    const caption = sticker.caption
      ? `<span class="sticker-caption ${captionPos}">${escapeHtml(sticker.caption)}</span>`
      : "";
    const inner = sticker.imageUrl
      ? `<img src="${escapeHtml(sticker.imageUrl)}" alt="">`
      : `<span class="sticker-emoji">${escapeHtml(sticker.emoji || "✨")}</span>`;
    return `<div class="custom-sticker-wrap anim-${animation}"><div class="custom-sticker shape-${shape}" style="--sticker-from:${escapeHtml(from)};--sticker-to:${escapeHtml(to)}">${inner}</div>${caption}</div>`;
  }

  window.SohbetStickers = {
    categories: CATEGORIES,
    labels: LABELS,
    ids: Object.keys(ART),
    render,
    renderCustom,
    label(id) {
      if (String(id || "").startsWith("custom:")) return "Özel çıkartma";
      return LABELS[id] || "Sticker";
    },
  };
})();
