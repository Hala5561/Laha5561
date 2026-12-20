@echo off
setlocal
cd /d "%~dp0"
echo AnimeStudyo Masaustu Donusturucu
echo.

where python >nul 2>nul
if %ERRORLEVEL%==0 (
  set PY=python
) else (
  where py >nul 2>nul
  if %ERRORLEVEL%==0 (
    set PY=py -3
  ) else (
    echo Python 3 bulunamadi. https://www.python.org/downloads/ adresinden kurun.
    pause
    exit /b 1
  )
)

echo Gerekli paketler kontrol ediliyor...
%PY% -m pip install -r requirements.txt
if %ERRORLEVEL% neq 0 (
  echo Paket kurulumu basarisiz. Internet baglantinizi kontrol edin.
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if %ERRORLEVEL% neq 0 (
  echo UYARI: ffmpeg bulunamadi. Orijinal sesin korunmasi icin ffmpeg kurun:
  echo https://ffmpeg.org/download.html
  echo.
)

%PY% anime_cevirici.py %*
echo.
pause
