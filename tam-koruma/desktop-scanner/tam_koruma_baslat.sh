#!/bin/sh
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1; then
  python3 tam_koruma_scanner.py "$@"
else
  python tam_koruma_scanner.py "$@"
fi
