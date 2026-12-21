"use strict";

const SITE_ORIGIN = "https://sifa-danisman.onrender.com";
const LANGS = ["tr", "en", "de", "ar", "ru", "fr"];
const LANG_SET = new Set(LANGS);

const OG_LOCALES = {
  tr: "tr_TR",
  en: "en_US",
  de: "de_DE",
  ar: "ar_AR",
  ru: "ru_RU",
  fr: "fr_FR",
};

const SEO = {
  tr: {
    title: "ŞifaDanışman | Uluslararası uzaktan kupa, sülük ve bitkisel danışmanlık",
    description:
      "Kupa terapi (hacamat), sülük terapi (hirudoterapi) ve bitkisel karışımlar için uluslararası uzaktan bilgilendirme danışmanlığı. Canlı sesli tercüme, HD görüntülü görüşme ve yazılı sohbet.",
  },
  en: {
    title: "ShifaConsult | International remote cupping, hirudotherapy and herbal consultation",
    description:
      "International remote informational consultation for Cupping Therapy (Hijama), Hirudotherapy (Leech Therapy), and Herbal Blends, with live voice translation and HD video or chat.",
  },
  de: {
    title: "ShifaConsult | Internationale Fernberatung zu Schröpfen, Blutegeln und Kräutern",
    description:
      "Internationale informative Fernberatung zu Schröpfen / Hijama (Cupping Therapy), Blutegeltherapie / Hirudotherapie und Kräutermischungen, mit Live-Sprachübersetzung sowie HD-Video oder Chat.",
  },
  ar: {
    title: "شفاء للاستشارة | استشارة دولية عن بُعد للحجامة والعلق والأعشاب",
    description:
      "استشارة معلوماتية دولية عن بُعد حول الحجامة (Cupping Therapy)، والعلاج بالعلق (Hirudotherapy)، والخلطات العشبية، مع ترجمة صوتية مباشرة ومكالمة فيديو عالية الدقة أو دردشة.",
  },
  ru: {
    title: "ShifaConsult | Международная дистанционная консультация: хиджама, гирудотерапия, травы",
    description:
      "Международная дистанционная информационная консультация по баночной терапии / хиджаме (Cupping Therapy), гирудотерапии (Hirudotherapy) и травяным смесям с живым голосовым переводом и HD-видео или чатом.",
  },
  fr: {
    title: "ShifaConsult | Consultation internationale à distance : ventouses, hirudothérapie, plantes",
    description:
      "Consultation informative internationale à distance sur la thérapie par ventouses / hijama (Cupping Therapy), l'hirudothérapie (Hirudotherapy) et les mélanges de plantes, avec traduction vocale en direct et visio HD ou chat.",
  },
};

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSupportedLang(value) {
  return LANG_SET.has(String(value || "").toLowerCase());
}

function langFromPath(pathname) {
  const match = String(pathname || "").match(/^\/(tr|en|de|ar|ru|fr)\/?$/i);
  return match ? match[1].toLowerCase() : null;
}

function detectLangFromAcceptLanguage(header) {
  const raw = String(header || "").trim();
  if (!raw) return "en";
  const parts = raw
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const qParam = params.find((item) => item.trim().toLowerCase().startsWith("q="));
      const quality = qParam ? Number(qParam.trim().slice(2)) : 1;
      return {
        tag: String(tag || "")
          .trim()
          .toLowerCase()
          .replace("_", "-"),
        quality: Number.isFinite(quality) ? quality : 0,
      };
    })
    .filter((item) => item.tag)
    .sort((a, b) => b.quality - a.quality);

  for (const part of parts) {
    const short = part.tag.split("-")[0];
    if (LANG_SET.has(short)) return short;
  }
  return "en";
}

function resolveRequestLang(req) {
  return langFromPath(req.path) || detectLangFromAcceptLanguage(req.headers["accept-language"]);
}

function langUrl(lang) {
  return `${SITE_ORIGIN}/${lang}`;
}

function hreflangTags() {
  const links = LANGS.map(
    (lang) => `  <link rel="alternate" hreflang="${lang}" href="${langUrl(lang)}" />`
  );
  links.push(`  <link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/" />`);
  return links.join("\n");
}

function seoHead(lang) {
  const copy = SEO[lang] || SEO.en;
  const url = langUrl(lang);
  const title = escapeHtml(copy.title);
  const description = escapeHtml(copy.description);
  const locale = OG_LOCALES[lang] || OG_LOCALES.en;
  return [
    `  <title>${title}</title>`,
    `  <meta name="description" content="${description}" />`,
    `  <meta property="og:type" content="website" />`,
    `  <meta property="og:title" content="${title}" />`,
    `  <meta property="og:description" content="${description}" />`,
    `  <meta property="og:url" content="${url}" />`,
    `  <meta property="og:locale" content="${locale}" />`,
    `  <meta name="twitter:card" content="summary" />`,
    `  <meta name="twitter:title" content="${title}" />`,
    `  <meta name="twitter:description" content="${description}" />`,
    `  <link rel="canonical" href="${url}" />`,
    hreflangTags(),
  ].join("\n");
}

function renderIndexHtml(template, lang) {
  const safeLang = LANG_SET.has(lang) ? lang : "en";
  const dir = safeLang === "ar" ? "rtl" : "ltr";
  let html = String(template || "");
  html = html.replace(/<html\b[^>]*>/i, `<html lang="${safeLang}" dir="${dir}">`);
  html = html.replace(/<title>[\s\S]*?<\/title>\s*/i, "");
  html = html.replace(/<meta\s+name="description"[^>]*>\s*/i, "");
  html = html.replace("<!-- SEO_HEAD -->", seoHead(safeLang));
  html = html.replace(
    '<script src="/i18n.js"></script>',
    `<script>window.__INITIAL_LANG__ = ${JSON.stringify(safeLang)};</script>\n  <script src="/i18n.js"></script>`
  );
  return html;
}

function robotsTxt() {
  return ["User-agent: *", "Allow: /", `Sitemap: ${SITE_ORIGIN}/sitemap.xml`, ""].join("\n");
}

function sitemapXml() {
  const paths = ["/", ...LANGS.map((lang) => `/${lang}`)];
  const alternates = [
    ...LANGS.map(
      (lang) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${langUrl(lang)}" />`
    ),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/" />`,
  ].join("\n");
  const urls = paths
    .map((pathname) => {
      const loc = pathname === "/" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${pathname}`;
      return `  <url>\n    <loc>${loc}</loc>\n${alternates}\n  </url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`;
}

module.exports = {
  SITE_ORIGIN,
  LANGS,
  SEO,
  OG_LOCALES,
  isSupportedLang,
  langFromPath,
  detectLangFromAcceptLanguage,
  resolveRequestLang,
  renderIndexHtml,
  robotsTxt,
  sitemapXml,
};
