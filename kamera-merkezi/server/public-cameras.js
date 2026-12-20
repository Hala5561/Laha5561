"use strict";

const CATEGORIES = [
  "Türkiye",
  "Dünya Şehirleri",
  "Doğa & Sahil",
  "Uzay & Gökyüzü",
  "Trafik & Liman",
];

const STREAM_TYPES = new Set(["hls", "youtube", "mjpeg", "iframe"]);

function youtubeIdFrom(value) {
  const raw = String(value || "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0] || "";
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      if (url.searchParams.get("v") && /^[A-Za-z0-9_-]{11}$/.test(url.searchParams.get("v"))) {
        return url.searchParams.get("v");
      }
      const parts = url.pathname.split("/").filter(Boolean);
      const marker = parts.findIndex((part) => part === "embed" || part === "live" || part === "shorts");
      if (marker >= 0 && /^[A-Za-z0-9_-]{11}$/.test(parts[marker + 1] || "")) {
        return parts[marker + 1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

function youtubeEmbedUrl(value) {
  const id = youtubeIdFrom(value);
  if (!id) return null;
  return `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1&vq=hd1080`;
}

function youtubeWatchUrl(value) {
  const id = youtubeIdFrom(value);
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}

const CATALOG = [
  {
    id: "tr-istanbul-galata-kizkulesi",
    name: "İstanbul Boğaz · İBB İstanbul'u Seyret",
    city: "İstanbul",
    country: "Türkiye",
    category: "Türkiye",
    lat: 41.0256,
    lng: 28.9741,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://istanbuluseyret.ibb.istanbul/tr",
    portalUrl: "https://istanbuluseyret.ibb.istanbul/tr",
    attribution: "İBB resmi İstanbul'u Seyret turistik kameraları",
  },
  {
    id: "tr-istanbul-ibb-galata",
    name: "İstanbul İBB Galata Turistik Kamera",
    city: "İstanbul",
    country: "Türkiye",
    category: "Türkiye",
    lat: 41.0257,
    lng: 28.9744,
    quality: "1080p HD",
    streamType: "hls",
    url: "https://livestream.ibb.gov.tr/cam_turistik/cam_trsk_galata.stream/playlist.m3u8",
    portalUrl: "https://istanbuluseyret.ibb.istanbul/tr",
    attribution: "İBB İstanbul'u Seyret turistik kamera",
  },
  {
    id: "tr-istanbul-ibb-kizkulesi",
    name: "İstanbul İBB Kız Kulesi",
    city: "İstanbul",
    country: "Türkiye",
    category: "Türkiye",
    lat: 41.0211,
    lng: 29.0041,
    quality: "1080p HD",
    streamType: "hls",
    url: "https://livestream.ibb.gov.tr/ibb_live/ibb_live_kiz_kulesihq.stream/playlist.m3u8",
    portalUrl: "https://istanbuluseyret.ibb.istanbul/tr",
    attribution: "İBB İstanbul'u Seyret turistik kamera",
  },
  {
    id: "tr-ankara-canli",
    name: "Ankara Büyükşehir Canlı Yayın Portalı",
    city: "Ankara",
    country: "Türkiye",
    category: "Türkiye",
    lat: 39.9334,
    lng: 32.8597,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://canli.ankara.bel.tr/",
    portalUrl: "https://canli.ankara.bel.tr/",
    attribution: "Ankara Büyükşehir Belediyesi resmi canlı yayın",
  },
  {
    id: "tr-izmir-sehir",
    name: "İzmir Büyükşehir Şehir Kameraları",
    city: "İzmir",
    country: "Türkiye",
    category: "Türkiye",
    lat: 38.4237,
    lng: 27.1428,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://cbs.izmir.bel.tr/cbsuygulamalar/SehirPortaliCBSApi/Kameralar.aspx?remote=1",
    portalUrl: "https://cbs.izmir.bel.tr/cbsuygulamalar/SehirPortaliCBSApi/Kameralar.aspx?remote=1",
    attribution: "İzmir Büyükşehir Belediyesi resmi şehir kameraları",
  },
  {
    id: "tr-antalya-alanya-sahil",
    name: "Antalya / Alanya Sahil ve Rıhtım",
    city: "Antalya",
    country: "Türkiye",
    category: "Türkiye",
    lat: 36.8841,
    lng: 30.7056,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://www.alanya.bel.tr/kameralar",
    portalUrl: "https://www.alanya.bel.tr/kameralar",
    attribution: "Alanya Belediyesi resmi şehir kameraları",
  },
  {
    id: "tr-trabzon-uzungol",
    name: "Trabzon Uzungöl",
    city: "Trabzon",
    country: "Türkiye",
    category: "Türkiye",
    lat: 40.6194,
    lng: 40.2942,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://trabzon.bel.tr/Web/SehirKameralari",
    portalUrl: "https://trabzon.bel.tr/Web/SehirKameralari",
    attribution: "Trabzon Büyükşehir Belediyesi şehir kameraları",
  },
  {
    id: "tr-trabzon-boztepe",
    name: "Trabzon Boztepe Manzara",
    city: "Trabzon",
    country: "Türkiye",
    category: "Türkiye",
    lat: 41.005,
    lng: 39.73,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://trabzon.bel.tr/Web/SehirKameralari",
    portalUrl: "https://trabzon.bel.tr/Web/SehirKameralari",
    attribution: "Trabzon Büyükşehir Belediyesi şehir kameraları",
  },
  {
    id: "tr-kapadokya-nevsehir",
    name: "Kapadokya · Nevşehir Kayaşehir",
    city: "Nevşehir",
    country: "Türkiye",
    category: "Türkiye",
    lat: 38.6247,
    lng: 34.7142,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://canli.nevsehir.bel.tr/",
    portalUrl: "https://canli.nevsehir.bel.tr/",
    attribution: "Nevşehir Belediyesi resmi canlı kameralar",
  },
  {
    id: "nyc-times-square-4k",
    name: "New York Times Square North 4K",
    city: "New York",
    country: "ABD",
    category: "Dünya Şehirleri",
    lat: 40.758,
    lng: -73.9855,
    quality: "4K",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=ZxCeWQ3Lcig",
    portalUrl: "https://www.youtube.com/watch?v=ZxCeWQ3Lcig",
    attribution: "EarthCam resmi Times Square yayını",
  },
  {
    id: "nyc-brooklyn-bridge",
    name: "New York Brooklyn Bridge",
    city: "New York",
    country: "ABD",
    category: "Dünya Şehirleri",
    lat: 40.7061,
    lng: -73.9969,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=tErYxn2UM5Y",
    portalUrl: "https://www.youtube.com/watch?v=tErYxn2UM5Y",
    attribution: "EarthCam resmi Brooklyn Bridge yayını",
  },
  {
    id: "tokyo-shibuya",
    name: "Tokyo Shibuya Scramble Crossing",
    city: "Tokyo",
    country: "Japonya",
    category: "Dünya Şehirleri",
    lat: 35.6595,
    lng: 139.7005,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=5B4LmH4JbnY",
    portalUrl: "https://www.youtube.com/watch?v=5B4LmH4JbnY",
    attribution: "ANNnewsCH resmi Shibuya canlı kamerası",
  },
  {
    id: "tokyo-bay-4k",
    name: "Tokyo Bay 4K",
    city: "Tokyo",
    country: "Japonya",
    category: "Dünya Şehirleri",
    lat: 35.6264,
    lng: 139.775,
    quality: "4K",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=_k-5U7IeK8g",
    portalUrl: "https://www.youtube.com/watch?v=_k-5U7IeK8g",
    attribution: "Tokyo Views LIVE herkese açık yayın",
  },
  {
    id: "london-abbey-road",
    name: "Londra Abbey Road Crossing",
    city: "Londra",
    country: "Birleşik Krallık",
    category: "Dünya Şehirleri",
    lat: 51.532,
    lng: -0.1774,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=zMCea32gpmg",
    portalUrl: "https://www.youtube.com/watch?v=zMCea32gpmg",
    attribution: "EarthCam resmi Abbey Road yayını",
  },
  {
    id: "paris-eiffel",
    name: "Paris Eyfel Kulesi Manzarası",
    city: "Paris",
    country: "Fransa",
    category: "Dünya Şehirleri",
    lat: 48.8584,
    lng: 2.2945,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=QI-PPEW2Bgc",
    portalUrl: "https://www.youtube.com/watch?v=QI-PPEW2Bgc",
    attribution: "Paris75Webcam herkese açık şehir yayını",
  },
  {
    id: "venice-rialto",
    name: "Venedik Rialto Köprüsü 4K",
    city: "Venedik",
    country: "İtalya",
    category: "Dünya Şehirleri",
    lat: 45.438,
    lng: 12.3359,
    quality: "4K",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=nviU2HYj-Jc",
    portalUrl: "https://www.youtube.com/watch?v=nviU2HYj-Jc",
    attribution: "I Love You Venice herkese açık Rialto yayını",
  },
  {
    id: "dubai-marina",
    name: "Dubai Burj Khalifa Lake",
    city: "Dubai",
    country: "BAE",
    category: "Dünya Şehirleri",
    lat: 25.1972,
    lng: 55.2744,
    quality: "1080p HD",
    streamType: "iframe",
    url: "https://www.webcamtaxi.com/en/united-arab-emirates/dubai/burj-khalifa-lake-dubai.html",
    portalUrl: "https://www.webcamtaxi.com/en/united-arab-emirates/dubai/burj-khalifa-lake-dubai.html",
    attribution: "Webcamtaxi herkese açık Dubai canlı kamerası",
  },
  {
    id: "swiss-alps",
    name: "İsviçre Alpleri Panorama",
    city: "İsviçre Alpleri",
    country: "İsviçre",
    category: "Doğa & Sahil",
    lat: 46.0207,
    lng: 7.7491,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=enYFXf8u7Lc",
    portalUrl: "https://www.youtube.com/watch?v=enYFXf8u7Lc",
    attribution: "feratel resmi İsviçre panorama yayını",
  },
  {
    id: "lucerne-live",
    name: "Luzern Göl ve Şehir",
    city: "Luzern",
    country: "İsviçre",
    category: "Doğa & Sahil",
    lat: 47.0502,
    lng: 8.3093,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=QIt1FaDMnQc",
    portalUrl: "https://www.youtube.com/watch?v=QIt1FaDMnQc",
    attribution: "Tele1 Luzern resmi canlı yayın",
  },
  {
    id: "geneva-lake",
    name: "Cenevre Gölü",
    city: "Cenevre",
    country: "İsviçre",
    category: "Doğa & Sahil",
    lat: 46.2044,
    lng: 6.1432,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=3HsL6AA6rPM",
    portalUrl: "https://www.youtube.com/watch?v=3HsL6AA6rPM",
    attribution: "Vision-Environnement herkese açık Cenevre yayını",
  },
  {
    id: "fuji-4k",
    name: "Fuji Dağı 4K",
    city: "Kawaguchiko",
    country: "Japonya",
    category: "Doğa & Sahil",
    lat: 35.5036,
    lng: 138.7647,
    quality: "4K",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=Sv9hcJ3k5h4",
    portalUrl: "https://www.youtube.com/watch?v=Sv9hcJ3k5h4",
    attribution: "Fujiyama Navi resmi 4K Fuji yayını",
  },
  {
    id: "niagara-falls",
    name: "Niagara Şelalesi",
    city: "Niagara",
    country: "Kanada",
    category: "Doğa & Sahil",
    lat: 43.0828,
    lng: -79.0742,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=7gBzLGlJnwk",
    portalUrl: "https://www.youtube.com/watch?v=7gBzLGlJnwk",
    attribution: "Niagara Falls Live herkese açık yayın",
  },
  {
    id: "cannes-beach",
    name: "Cannes Quai Laubeuf Sahil",
    city: "Cannes",
    country: "Fransa",
    category: "Doğa & Sahil",
    lat: 43.548,
    lng: 7.017,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=asO_10T0k2k",
    portalUrl: "https://www.youtube.com/watch?v=asO_10T0k2k",
    attribution: "Cannes resmi sahil kamerası",
  },
  {
    id: "manarola-cinqueterre",
    name: "Manarola Cinque Terre",
    city: "Manarola",
    country: "İtalya",
    category: "Doğa & Sahil",
    lat: 44.107,
    lng: 9.728,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=QpqsJKI0Wfk",
    portalUrl: "https://www.youtube.com/watch?v=QpqsJKI0Wfk",
    attribution: "Paesaggi Digitali herkese açık sahil yayını",
  },
  {
    id: "nasa-iss-hd",
    name: "Uluslararası Uzay İstasyonu HD Dünya Görünümü",
    city: "ISS",
    country: "Uzay",
    category: "Uzay & Gökyüzü",
    lat: 0,
    lng: 0,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=1NnJYU17ulc",
    portalUrl: "https://www.nasa.gov/live/",
    attribution: "NASA resmi ISS HD canlı yayını",
  },
  {
    id: "nyc-statue-liberty",
    name: "New York Özgürlük Heykeli",
    city: "New York",
    country: "ABD",
    category: "Dünya Şehirleri",
    lat: 40.6892,
    lng: -74.0445,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=o5Ie_LpZ9uk",
    portalUrl: "https://www.youtube.com/watch?v=o5Ie_LpZ9uk",
    attribution: "EarthCam resmi Özgürlük Heykeli yayını",
  },
  {
    id: "chicago-midway",
    name: "Chicago Midway Havalimanı",
    city: "Chicago",
    country: "ABD",
    category: "Trafik & Liman",
    lat: 41.7868,
    lng: -87.7522,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=EiUyBIcG4fQ",
    portalUrl: "https://www.youtube.com/watch?v=EiUyBIcG4fQ",
    attribution: "EarthCam resmi Midway Airport yayını",
  },
  {
    id: "fuerteventura-airport",
    name: "Fuerteventura Havalimanı",
    city: "Fuerteventura",
    country: "İspanya",
    category: "Trafik & Liman",
    lat: 28.4527,
    lng: -13.8638,
    quality: "1080p HD",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=oT7SngrdgGE",
    portalUrl: "https://www.youtube.com/watch?v=oT7SngrdgGE",
    attribution: "LanzaroteWebcam herkese açık havalimanı yayını",
  },
  {
    id: "senj-harbour-hls",
    name: "Senj Limanı HD",
    city: "Senj",
    country: "Hırvatistan",
    category: "Trafik & Liman",
    lat: 44.9894,
    lng: 14.9058,
    quality: "1080p HD",
    streamType: "hls",
    url: "https://cdn-006.whatsupcams.com/hls/hr_senj12.m3u8",
    portalUrl: "https://www.whatsupcams.com/en/webcams/croatia/lika-senj/senj/senj-harbour-webcam/",
    attribution: "WhatsUpCams herkese açık liman HLS yayını",
  },
  {
    id: "sydney-harbour",
    name: "Sidney Limanı 4K",
    city: "Sidney",
    country: "Avustralya",
    category: "Trafik & Liman",
    lat: -33.8568,
    lng: 151.2153,
    quality: "4K",
    streamType: "youtube",
    url: "https://www.youtube.com/watch?v=5uZa3-RMFos",
    portalUrl: "https://www.youtube.com/watch?v=5uZa3-RMFos",
    attribution: "WebcamSydney herkese açık liman yayını",
  },
];

function publicCamera(entry) {
  const youtubeId = entry.streamType === "youtube" ? youtubeIdFrom(entry.url) : null;
  return {
    ...entry,
    youtubeId,
    embedUrl: youtubeId ? youtubeEmbedUrl(youtubeId) : entry.streamType === "iframe" ? entry.url : null,
    playUrl:
      entry.streamType === "hls"
        ? `/api/public-hls?u=${encodeURIComponent(entry.url)}`
        : youtubeId
          ? youtubeEmbedUrl(youtubeId)
          : entry.url,
  };
}

function listPublicCameras() {
  return CATALOG.map(publicCamera);
}

function findPublicCamera(id) {
  const entry = CATALOG.find((item) => item.id === id);
  return entry ? publicCamera(entry) : null;
}

function catalogHlsUrls() {
  return new Set(CATALOG.filter((item) => item.streamType === "hls").map((item) => item.url));
}

function catalogHlsHosts() {
  return new Set(
    CATALOG.filter((item) => item.streamType === "hls").map((item) => {
      try {
        return new URL(item.url).hostname.toLowerCase();
      } catch {
        return "";
      }
    })
  );
}

module.exports = {
  CATEGORIES,
  STREAM_TYPES,
  CATALOG,
  youtubeIdFrom,
  youtubeEmbedUrl,
  youtubeWatchUrl,
  listPublicCameras,
  findPublicCamera,
  catalogHlsUrls,
  catalogHlsHosts,
};
