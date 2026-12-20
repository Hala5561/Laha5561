#!/usr/bin/env python3
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCANNER = ROOT / "desktop-scanner" / "tam_koruma_scanner.py"
EICAR = r"X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="tam-koruma-scan-") as tmp:
        folder = Path(tmp)
        (folder / "temiz.txt").write_text("Merhaba, bu temiz bir dosyadır.\n", encoding="utf-8")
        (folder / "eicar.com").write_text(EICAR, encoding="ascii")
        (folder / "fatura.pdf.exe").write_bytes(b"MZ" + b"\x90" * 64 + b"powershell -enc AAAA")

        report_base = folder / "rapor"
        completed = subprocess.run(
            [
                sys.executable,
                str(SCANNER),
                "--path",
                str(folder),
                "--quarantine",
                "--report",
                str(report_base),
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if completed.returncode not in (0, 1):
            print(completed.stdout)
            print(completed.stderr, file=sys.stderr)
            raise SystemExit(f"scanner failed: {completed.returncode}")

        payload = json.loads(completed.stdout)
        by_name = {Path(item["path"]).name: item for item in payload["results"]}
        assert by_name["temiz.txt"]["verdict"] == "Temiz", by_name["temiz.txt"]
        assert by_name["eicar.com"]["verdict"] == "Tehlikeli", by_name["eicar.com"]
        assert by_name["fatura.pdf.exe"]["verdict"] == "Tehlikeli", by_name["fatura.pdf.exe"]

        assert (folder / "temiz.txt").exists(), "clean file should stay in place"
        assert not (folder / "eicar.com").exists(), "EICAR should be quarantined"
        assert not (folder / "fatura.pdf.exe").exists(), "disguised exe should be quarantined"
        karantina = folder / "karantina"
        assert karantina.is_dir()
        quarantined = list(karantina.glob("*"))
        assert any(path.name.endswith("eicar.com") for path in quarantined)
        assert any(path.suffix == ".json" or path.name.endswith(".meta.json") for path in quarantined)

        json_report = Path(str(report_base) + ".json")
        html_report = Path(str(report_base) + ".html")
        assert json_report.exists(), "JSON report missing"
        assert html_report.exists(), "HTML report missing"
        report = json.loads(json_report.read_text(encoding="utf-8"))
        assert report["summary"]["threats"] >= 2
        print("desktop scanner tests passed")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
