@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if %ERRORLEVEL%==0 (
  python tam_koruma_scanner.py %*
) else (
  py -3 tam_koruma_scanner.py %*
)
echo.
pause
