#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Tam Koruma Masaüstü Dosya Tarayıcısı — yalnızca Python 3 standart kütüphanesi."""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

EICAR_SHA256 = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f"
EICAR_STRING = r"X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"

DANGEROUS_EXTS = {
    "exe", "scr", "bat", "cmd", "com", "pif", "cpl", "msi", "dll",
    "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta",
    "jar", "apk", "lnk", "iso", "img", "reg",
}
DOCUMENT_EXTS = {
    "pdf", "jpg", "jpeg", "png", "gif", "doc", "docx", "xls", "xlsx",
    "ppt", "pptx", "txt", "rtf", "csv", "mp3", "mp4", "zip",
}
COMPRESSED_EXTS = {
    "zip", "rar", "7z", "gz", "bz2", "xz", "jpg", "jpeg", "png", "gif",
    "webp", "mp3", "mp4", "pdf", "docx", "xlsx", "pptx", "apk", "jar",
}
SCRIPT_EXTS = {"ps1", "bat", "cmd", "vbs", "js", "hta", "wsf", "sh", "py"}
SKIP_DIR_NAMES = {"karantina", ".git", "node_modules", "__pycache__"}

SCRIPT_INDICATORS = [
    ("powershell -enc", "Kodlanmış PowerShell komutu"),
    ("frombase64string", "Base64 çözme (FromBase64String)"),
    ("eval(", "Dinamik kod çalıştırma (eval()"),
    ("wscript.shell", "WScript.Shell otomasyonu"),
    ("autoopen", "Office makro otomatik çalıştırma (AutoOpen)"),
    ("document_open", "Office makro Document_Open"),
    ("workbook_open", "Office makro Workbook_Open"),
    ("cmd /c", "Gizli komut satırı (cmd /c)"),
    ("invoke-expression", "PowerShell Invoke-Expression"),
    ("downloadstring", "Uzaktan yük indirme izi"),
    ("new-object net.webclient", "PowerShell WebClient indirme"),
    ("certutil -decode", "certutil ile yük çözme"),
    ("mshta", "mshta çalıştırıcı"),
    ("regsvr32", "regsvr32 çalıştırıcı"),
]


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_header(path: Path, size: int = 64) -> bytes:
    with path.open("rb") as handle:
        return handle.read(size)


def read_text_sample(path: Path, limit: int = 8192) -> str:
    try:
        data = path.read_bytes()[:limit]
    except OSError:
        return ""
    if b"\x00" in data[:64] and not data.startswith(b"MZ"):
        try:
            return data.decode("utf-16", errors="ignore")
        except Exception:
            return ""
    return data.decode("utf-8", errors="ignore")


def shannon_entropy(data: bytes) -> float:
    if not data:
        return 0.0
    freq = [0] * 256
    for byte in data:
        freq[byte] += 1
    entropy = 0.0
    length = len(data)
    for count in freq:
        if count:
            p = count / length
            entropy -= p * math.log2(p)
    return entropy


def extensions(filename: str) -> list[str]:
    parts = Path(filename).name.lower().split(".")
    return [part for part in parts[1:] if part]


def magic_kind(header: bytes) -> str:
    if header.startswith(b"MZ"):
        return "pe"
    if header.startswith(b"\x7fELF"):
        return "elf"
    if header.startswith(b"%PDF"):
        return "pdf"
    if header.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if header.startswith(b"\x89PNG"):
        return "png"
    if header.startswith(b"GIF8"):
        return "gif"
    if header.startswith(b"PK\x03\x04") or header.startswith(b"PK\x05\x06"):
        return "zip"
    if header.startswith(b"Rar!"):
        return "rar"
    if header.startswith(b"7z\xbc\xaf"):
        return "7z"
    if header.startswith(b"\xd0\xcf\x11\xe0"):
        return "ole"
    if header.startswith(b"#!"):
        return "shebang"
    return "unknown"


def expected_kinds(ext: str) -> list[str] | None:
    mapping = {
        "pdf": ["pdf"],
        "jpg": ["jpeg"],
        "jpeg": ["jpeg"],
        "png": ["png"],
        "gif": ["gif"],
        "zip": ["zip"],
        "jar": ["zip"],
        "apk": ["zip"],
        "docx": ["zip"],
        "xlsx": ["zip"],
        "pptx": ["zip"],
        "exe": ["pe"],
        "dll": ["pe"],
        "scr": ["pe"],
        "rar": ["rar"],
        "7z": ["7z"],
        "doc": ["ole"],
        "xls": ["ole"],
    }
    return mapping.get(ext)


def verdict_from_score(score: int, force_danger: bool) -> str:
    if force_danger or score >= 70:
        return "Tehlikeli"
    if score >= 35:
        return "Şüpheli"
    return "Temiz"


def lookup_malwarebazaar(sha256: str, timeout: float = 6.0) -> dict:
    body = urllib.parse.urlencode({"query": "get_info", "hash": sha256}).encode("utf-8")
    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "TamKorumaDesktop/1.0",
    }
    key = os.environ.get("ABUSECH_AUTH_KEY") or os.environ.get("MALWAREBAZAAR_API_KEY") or ""
    if key:
        headers["Auth-Key"] = key
    request = urllib.request.Request(
        "https://mb-api.abuse.ch/api/v1/",
        data=body,
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8", errors="replace"))
    except Exception as exc:  # noqa: BLE001 — ağ hatalarında taramaya devam
        return {"available": False, "found": False, "reason": str(exc)}
    status = payload.get("query_status")
    if status == "ok" and payload.get("data"):
        sample = payload["data"][0]
        return {
            "available": True,
            "found": True,
            "signature": sample.get("signature"),
        }
    if status == "hash_not_found":
        return {"available": True, "found": False, "reason": "hash_not_found"}
    return {"available": False, "found": False, "reason": status or "unknown"}


def clamscan_file(path: Path) -> str | None:
    binary = shutil.which("clamscan")
    if not binary:
        return None
    try:
        completed = subprocess.run(
            [binary, "--no-summary", str(path)],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except Exception:
        return None
    output = (completed.stdout or "") + (completed.stderr or "")
    if "FOUND" in output:
        return output.strip().splitlines()[-1] if output.strip() else "ClamAV tespiti"
    return None


def analyze_file(path: Path, online: bool = False) -> dict:
    reasons: list[str] = []
    score = 0
    force_danger = False
    name = path.name
    exts = extensions(name)
    ext = exts[-1] if exts else ""
    size = path.stat().st_size
    header = read_header(path)
    kind = magic_kind(header)
    digest = sha256_file(path)
    sample = ""
    if ext in SCRIPT_EXTS or kind in {"shebang", "unknown"} or size <= 256_000:
        sample = read_text_sample(path)
    sample_lower = sample.lower()

    if digest == EICAR_SHA256 or EICAR_STRING in sample:
        reasons.append("EICAR standart antivirüs test imzası tespit edildi.")
        score += 100
        force_danger = True

    if len(exts) >= 2:
        last, prev = exts[-1], exts[-2]
        if last in DANGEROUS_EXTS and (prev in DOCUMENT_EXTS or prev in DANGEROUS_EXTS or len(prev) <= 4):
            reasons.append(f"Çift uzantı tespit edildi: .{prev}.{last}")
            score += 55
            force_danger = True

    if ext in DANGEROUS_EXTS:
        reasons.append(f"Çalıştırılabilir veya betik uzantısı: .{ext}")
        score += 28

    expected = expected_kinds(ext)
    if expected and kind != "unknown" and kind not in expected:
        reasons.append(f"Sihirli bayt uyuşmazlığı: .{ext} uzantısı {kind.upper()} içeriği gibi görünüyor.")
        score += 50
        if kind in {"pe", "elf"}:
            force_danger = True

    if kind in {"pe", "elf"} and ext in DOCUMENT_EXTS:
        reasons.append("Çalıştırılabilir dosya belge veya görsel gibi gizlenmiş.")
        score += 40
        force_danger = True

    for needle, label in SCRIPT_INDICATORS:
        if needle in sample_lower:
            reasons.append(f"Şüpheli betik/makro göstergesi: {label}")
            score += 18

    if ext in SCRIPT_EXTS and any(flag in sample_lower for flag in ("hidden", "bypass", "noprofile")):
        reasons.append("Betik gizleme veya yürütme ilkesi atlatma bayrakları içeriyor.")
        score += 16

    if size >= 1024 and ext not in COMPRESSED_EXTS:
        entropy = shannon_entropy(path.read_bytes()[: 256 * 1024])
        if entropy >= 7.5:
            reasons.append(f"Yüksek entropi ({entropy:.2f}); paketlenmiş veya şifreli yük olabilir.")
            score += 22
    else:
        entropy = shannon_entropy(header)

    clam_hit = clamscan_file(path)
    if clam_hit:
        reasons.append(f"ClamAV: {clam_hit}")
        score += 80
        force_danger = True

    intel = None
    if online:
        intel = lookup_malwarebazaar(digest)
        if intel.get("found"):
            signature = intel.get("signature")
            reasons.append(
                "MalwareBazaar kaydı bulundu" + (f": {signature}" if signature else "") + "."
            )
            score += 80
            force_danger = True
        elif not intel.get("available"):
            reasons.append("MalwareBazaar sorgusu yapılamadı; yerel analiz uygulandı.")

    if not reasons:
        reasons.append("Bilinen imza, uzantı hilesi veya şüpheli betik göstergesi bulunamadı.")

    score = max(0, min(100, score))
    return {
        "path": str(path),
        "name": name,
        "size": size,
        "sha256": digest,
        "magicKind": kind,
        "entropy": round(entropy, 3),
        "verdict": verdict_from_score(score, force_danger),
        "riskScore": score,
        "reasons": reasons,
        "intel": intel,
    }


def iter_files(root: Path):
    if root.is_file():
        yield root
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [name for name in dirnames if name not in SKIP_DIR_NAMES]
        for filename in filenames:
            yield Path(dirpath) / filename


def quarantine_file(path: Path, quarantine_dir: Path, result: dict) -> Path:
    quarantine_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    safe_name = f"{stamp}_{path.name}"
    target = quarantine_dir / safe_name
    counter = 1
    while target.exists():
        target = quarantine_dir / f"{stamp}_{counter}_{path.name}"
        counter += 1
    shutil.move(str(path), str(target))
    meta = {
        "originalPath": str(path),
        "quarantinePath": str(target),
        "movedAt": utc_now(),
        "sha256": result["sha256"],
        "verdict": result["verdict"],
        "reasons": result["reasons"],
    }
    target.with_suffix(target.suffix + ".meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return target


def restore_file(meta_path: Path) -> Path:
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    source = Path(meta["quarantinePath"])
    destination = Path(meta["originalPath"])
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        destination = destination.with_name(destination.name + ".geri-yuklendi")
    shutil.move(str(source), str(destination))
    meta_path.unlink(missing_ok=True)
    return destination


def write_reports(results: list[dict], report_base: Path) -> tuple[Path, Path]:
    json_path = report_base.with_suffix(".json")
    html_path = report_base.with_suffix(".html")
    summary = summarize(results)
    payload = {"generatedAt": utc_now(), "summary": summary, "results": results}
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    rows = []
    for item in results:
        reasons = "<br>".join(html.escape(reason) for reason in item["reasons"])
        rows.append(
            "<tr>"
            f"<td>{html.escape(item['path'])}</td>"
            f"<td>{html.escape(item['verdict'])}</td>"
            f"<td>{item['riskScore']}</td>"
            f"<td>{html.escape(item['sha256'])}</td>"
            f"<td>{reasons}</td>"
            "</tr>"
        )
    html_doc = f"""<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <title>Tam Koruma Tarama Raporu</title>
  <style>
    body {{ font-family: Segoe UI, sans-serif; margin: 24px; background: #f6f1e8; color: #1c1915; }}
    table {{ border-collapse: collapse; width: 100%; background: white; }}
    th, td {{ border: 1px solid #e4d9c8; padding: 8px; text-align: left; vertical-align: top; }}
    th {{ background: #0f6e6b; color: white; }}
  </style>
</head>
<body>
  <h1>Tam Koruma Tarama Raporu</h1>
  <p>Taranan: {summary['scanned']} · Temiz: {summary['clean']} · Şüpheli: {summary['suspicious']} · Tehlikeli: {summary['threats']}</p>
  <table>
    <thead><tr><th>Dosya</th><th>Karar</th><th>Puan</th><th>SHA-256</th><th>Nedenler</th></tr></thead>
    <tbody>
      {''.join(rows)}
    </tbody>
  </table>
</body>
</html>
"""
    html_path.write_text(html_doc, encoding="utf-8")
    return json_path, html_path


def summarize(results: list[dict]) -> dict:
    return {
        "scanned": len(results),
        "clean": sum(1 for item in results if item["verdict"] == "Temiz"),
        "suspicious": sum(1 for item in results if item["verdict"] == "Şüpheli"),
        "threats": sum(1 for item in results if item["verdict"] == "Tehlikeli"),
    }


def sync_summary(url: str, summary: dict) -> None:
    endpoint = url.rstrip("/") + "/api/desktop-sync"
    data = json.dumps(summary).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=data,
        headers={"Content-Type": "application/json", "User-Agent": "TamKorumaDesktop/1.0"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        response.read()


def scan_path(
    target: Path,
    quarantine: bool = False,
    online: bool = False,
    report: str | None = None,
    sync_url: str | None = None,
) -> dict:
    results = []
    quarantine_dir = (target if target.is_dir() else target.parent) / "karantina"
    for file_path in iter_files(target):
        if not file_path.is_file():
            continue
        try:
            result = analyze_file(file_path, online=online)
        except OSError as exc:
            result = {
                "path": str(file_path),
                "name": file_path.name,
                "size": 0,
                "sha256": "",
                "magicKind": "unknown",
                "entropy": 0,
                "verdict": "Şüpheli",
                "riskScore": 40,
                "reasons": [f"Dosya okunamadı: {exc}"],
                "intel": None,
            }
        if quarantine and result["verdict"] in {"Tehlikeli", "Şüpheli"} and file_path.exists():
            moved = quarantine_file(file_path, quarantine_dir, result)
            result["quarantinedTo"] = str(moved)
        results.append(result)

    summary = summarize(results)
    report_paths = None
    if report:
        report_paths = write_reports(results, Path(report))
    if sync_url:
        try:
            sync_summary(sync_url, summary)
        except Exception as exc:  # noqa: BLE001
            summary["syncError"] = str(exc)
    return {"summary": summary, "results": results, "reports": report_paths}


def print_results(payload: dict) -> None:
    summary = payload["summary"]
    print()
    print("=== Tam Koruma tarama sonucu ===")
    print(
        f"Taranan: {summary['scanned']}  Temiz: {summary['clean']}  "
        f"Şüpheli: {summary['suspicious']}  Tehlikeli: {summary['threats']}"
    )
    for item in payload["results"]:
        print(f"- [{item['verdict']}] {item['path']} (puan {item['riskScore']})")
        for reason in item["reasons"]:
            print(f"    • {reason}")
        if item.get("quarantinedTo"):
            print(f"    → Karantinaya alındı: {item['quarantinedTo']}")
    if payload.get("reports"):
        json_path, html_path = payload["reports"]
        print(f"Rapor: {json_path}")
        print(f"Rapor: {html_path}")


def interactive_menu() -> int:
    print("Tam Koruma Masaüstü Dosya Tarayıcısı")
    print("Bu araç işletim sistemi gerçek zamanlı antivirüsünün yerini tutmaz; onu tamamlar.")
    while True:
        print()
        print("1) Klasör tara")
        print("2) Dosya tara")
        print("3) Karantinayı listele")
        print("4) Karantinadan geri yükle")
        print("5) Çıkış")
        choice = input("Seçiminiz: ").strip()
        if choice == "1":
            folder = input("Klasör yolu: ").strip() or "."
            online = input("MalwareBazaar çevrimiçi kontrol? (e/h): ").strip().lower() == "e"
            quarantine = input("Tehlikeli/şüpheli dosyaları karantinaya al? (e/h): ").strip().lower() == "e"
            payload = scan_path(Path(folder), quarantine=quarantine, online=online, report="tam-koruma-rapor")
            print_results(payload)
        elif choice == "2":
            file_path = input("Dosya yolu: ").strip()
            payload = scan_path(Path(file_path), quarantine=False, online=False)
            print_results(payload)
        elif choice == "3":
            folder = Path(input("Karantina klasörü (varsayılan ./karantina): ").strip() or "karantina")
            metas = sorted(folder.glob("*.meta.json"))
            if not metas:
                print("Karantinada kayıt yok.")
            for meta in metas:
                print(f"- {meta.name}")
        elif choice == "4":
            meta = Path(input("Meta dosyası yolu: ").strip())
            restored = restore_file(meta)
            print(f"Geri yüklendi: {restored}")
        elif choice == "5":
            return 0
        else:
            print("Geçersiz seçim.")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Tam Koruma masaüstü dosya tarayıcısı")
    parser.add_argument("--path", help="Taranacak dosya veya klasör")
    parser.add_argument("--quarantine", action="store_true", help="Tehlikeli ve şüpheli dosyaları karantinaya al")
    parser.add_argument("--online", action="store_true", help="MalwareBazaar SHA-256 sorgusu yap")
    parser.add_argument("--report", nargs="?", const="tam-koruma-rapor", help="HTML/JSON rapor üret")
    parser.add_argument("--sync-url", help="Tarama özetini Tam Koruma web uygulamasına gönder")
    parser.add_argument("--json", action="store_true", help="Sonucu JSON olarak yazdır")
    parser.add_argument("--restore", help="Karantina meta dosyasından geri yükle")
    return parser


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if not argv:
        try:
            return interactive_menu()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.restore:
        restored = restore_file(Path(args.restore))
        print(f"Geri yüklendi: {restored}")
        return 0
    if not args.path:
        parser.error("--path gerekli (veya menü için argümansız çalıştırın)")
    target = Path(args.path)
    if not target.exists():
        print(f"Yol bulunamadı: {target}", file=sys.stderr)
        return 2
    payload = scan_path(
        target,
        quarantine=args.quarantine,
        online=args.online,
        report=args.report,
        sync_url=args.sync_url,
    )
    if args.json:
        serializable = {
            "summary": payload["summary"],
            "results": payload["results"],
            "reports": [str(path) for path in payload["reports"]] if payload["reports"] else None,
        }
        print(json.dumps(serializable, ensure_ascii=False, indent=2))
    else:
        print_results(payload)
    return 1 if payload["summary"]["threats"] else 0


if __name__ == "__main__":
    sys.exit(main())
