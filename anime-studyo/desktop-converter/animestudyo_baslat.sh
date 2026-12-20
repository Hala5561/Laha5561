#!/bin/sh
cd "$(dirname "$0")"
echo "AnimeStüdyo Masaüstü Dönüştürücü"
echo

if command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
else
  echo "Python 3 bulunamadı. Lütfen Python 3 kurun."
  exit 1
fi

echo "Gerekli paketler kontrol ediliyor..."
"$PY" -m pip install -r requirements.txt || {
  echo "Paket kurulumu başarısız. İnternet bağlantınızı kontrol edin."
  exit 1
}

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "UYARI: ffmpeg bulunamadı. Orijinal sesin korunması için ffmpeg kurun."
  echo "macOS: brew install ffmpeg"
  echo "Linux: sudo apt install ffmpeg"
  echo
fi

"$PY" anime_cevirici.py "$@"
