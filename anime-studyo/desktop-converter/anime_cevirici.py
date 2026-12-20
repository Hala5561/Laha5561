#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AnimeStüdyo masaüstü dönüştürücü: hızlı OpenCV modu ve AnimeGANv2 ONNX."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL_DIR = ROOT / "models"
OUTPUT_DIR = ROOT / "cikti"

MODEL_URLS = {
    "hayao": "https://huggingface.co/vumichien/AnimeGANv2_Hayao/resolve/main/AnimeGANv2_Hayao.onnx",
    "shinkai": "https://huggingface.co/vumichien/AnimeGANv2_Shinkai/resolve/main/AnimeGANv2_Shinkai.onnx",
    "paprika": "https://huggingface.co/vumichien/AnimeGANv2_Paprika/resolve/main/AnimeGANv2_Paprika.onnx",
}

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
VIDEO_EXT = {".mp4", ".webm", ".mov", ".mkv", ".avi"}


def say(message: str) -> None:
    print(message, flush=True)


def fail(message: str, code: int = 1) -> None:
    say(f"Hata: {message}")
    sys.exit(code)


def which_ffmpeg() -> str | None:
    return shutil.which("ffmpeg")


def pip_install(packages: list[str]) -> None:
    say("Eksik paketler kuruluyor: " + ", ".join(packages))
    cmd = [sys.executable, "-m", "pip", "install", *packages]
    try:
        subprocess.check_call(cmd)
    except subprocess.CalledProcessError:
        fail(
            "Paket kurulumu başarısız oldu. Şunu deneyin:\n"
            f"  {sys.executable} -m pip install -r requirements.txt"
        )


def ensure_modules(need_ai: bool, auto_install: bool) -> None:
    missing = []
    try:
        import cv2  # noqa: F401
    except ImportError:
        missing.append("opencv-python")
    try:
        import numpy  # noqa: F401
    except ImportError:
        missing.append("numpy")
    try:
        import tqdm  # noqa: F401
    except ImportError:
        missing.append("tqdm")
    if need_ai:
        try:
            import onnxruntime  # noqa: F401
        except ImportError:
            missing.append("onnxruntime")
    if not missing:
        return
    say("Eksik Python paketleri: " + ", ".join(missing))
    say("Kurulum için: python3 -m pip install -r requirements.txt")
    if auto_install:
        pip_install(missing)
        return
    if sys.stdin.isatty():
        answer = input("Şimdi otomatik kurulsun mu? [E/h]: ").strip().lower()
        if answer in ("", "e", "evet", "y", "yes"):
            pip_install(missing)
            return
    fail("Gerekli paketler yok. animestudyo_baslat betiğini çalıştırın veya pip ile kurun.")


def download_model(style: str) -> Path:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    dest = MODEL_DIR / f"AnimeGANv2_{style.capitalize()}.onnx"
    if dest.exists() and dest.stat().st_size > 1_000_000:
        return dest
    url = MODEL_URLS[style]
    say(f"AnimeGANv2 {style} ağırlıkları indiriliyor…")
    tmp = dest.with_suffix(".part")
    try:
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(dest)
    except Exception as exc:  # noqa: BLE001
        if tmp.exists():
            tmp.unlink()
        fail(
            "Yapay zeka modeli indirilemedi. İnternet bağlantınızı kontrol edin.\n"
            f"Adres: {url}\nAyrıntı: {exc}"
        )
    say(f"Model hazır: {dest.name}")
    return dest


def to_32s(value: int) -> int:
    return 256 if value < 256 else value - (value % 32)


class AnimeGanSession:
    def __init__(self, model_path: Path) -> None:
        import numpy as np
        import onnxruntime as ort

        providers = ["CPUExecutionProvider"]
        available = ort.get_available_providers()
        if "CUDAExecutionProvider" in available:
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        self.session = ort.InferenceSession(str(model_path), providers=providers)
        self.input = self.session.get_inputs()[0]
        self.np = np
        shape = self.input.shape
        self.nchw = len(shape) == 4 and shape[1] == 3

    def process(self, frame):
        import cv2

        np = self.np
        h, w = frame.shape[:2]
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        resized = cv2.resize(rgb, (to_32s(w), to_32s(h)))
        tensor = resized.astype(np.float32) / 127.5 - 1.0
        if self.nchw:
            tensor = np.transpose(tensor, (2, 0, 1))
        tensor = np.expand_dims(tensor, 0)
        output = self.session.run(None, {self.input.name: tensor})[0]
        image = output[0]
        if self.nchw or (image.ndim == 3 and image.shape[0] == 3):
            image = np.transpose(image, (1, 2, 0))
        image = (image.squeeze() + 1.0) / 2.0 * 255.0
        image = np.clip(image, 0, 255).astype(np.uint8)
        image = cv2.resize(image, (w, h))
        return cv2.cvtColor(image, cv2.COLOR_RGB2BGR)


def fast_anime(frame, line=1.0, levels=6):
    import cv2
    import numpy as np

    smooth = cv2.bilateralFilter(frame, d=9, sigmaColor=75, sigmaSpace=75)
    data = smooth.astype(np.float32) / 255.0
    quant = np.round(data * levels) / levels
    cel = np.clip(quant * 255.0, 0, 255).astype(np.uint8)
    gray = cv2.cvtColor(smooth, cv2.COLOR_BGR2GRAY)
    gray = cv2.medianBlur(gray, 5)
    edges = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 9, 2
    )
    ink = 255 - edges
    ink = cv2.dilate(ink, np.ones((2, 2), np.uint8), iterations=1 if line >= 0.8 else 0)
    ink_bgr = cv2.cvtColor(255 - ink, cv2.COLOR_GRAY2BGR)
    mixed = cv2.bitwise_and(cel, ink_bgr)
    hsv = cv2.cvtColor(mixed, cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[:, :, 1] = np.clip(hsv[:, :, 1] * 1.18, 0, 255)
    hsv[:, :, 2] = np.clip(hsv[:, :, 2] * 1.04, 0, 255)
    return cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)


def resize_frame(frame, width: int | None):
    import cv2

    if not width:
        return frame
    h, w = frame.shape[:2]
    if w == width:
        return frame
    height = max(2, int(round(h * (width / float(w)))))
    if height % 2:
        height += 1
    if width % 2:
        width += 1
    return cv2.resize(frame, (width, height), interpolation=cv2.INTER_AREA)


def default_output(src: Path, mode: str, style: str) -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    suffix = ".png" if src.suffix.lower() in IMAGE_EXT else ".mp4"
    tag = style if mode == "ai" else "hizli"
    return OUTPUT_DIR / f"{src.stem}-{tag}{suffix}"


def mux_audio(silent_video: Path, source: Path, dest: Path) -> None:
    ffmpeg = which_ffmpeg()
    if not ffmpeg:
        say("Uyarı: ffmpeg yok. Video sessiz kaydedildi. Ses için ffmpeg kurun.")
        shutil.copyfile(silent_video, dest)
        return
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(silent_video),
        "-i",
        str(source),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0?",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        str(dest),
    ]
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if result.returncode != 0:
        say("Uyarı: ses birleştirilemedi, görüntü yine de kaydedildi.")
        fallback = [
            ffmpeg,
            "-y",
            "-i",
            str(silent_video),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(dest),
        ]
        retry = subprocess.run(fallback, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if retry.returncode != 0:
            shutil.copyfile(silent_video, dest)


def process_image(src: Path, dest: Path, mode: str, style: str, width: int | None, session) -> None:
    import cv2

    frame = cv2.imread(str(src))
    if frame is None:
        fail(f"Görüntü açılamadı: {src}")
    frame = resize_frame(frame, width)
    out = session.process(frame) if mode == "ai" else fast_anime(frame)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(dest), out):
        fail(f"Çıktı yazılamadı: {dest}")
    say(f"Kaydedildi: {dest}")


def process_video(src: Path, dest: Path, mode: str, style: str, fps: float | None, width: int | None, session) -> None:
    import cv2
    from tqdm import tqdm

    cap = cv2.VideoCapture(str(src))
    if not cap.isOpened():
        fail(f"Video açılamadı: {src}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    out_fps = float(fps or src_fps or 24.0)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    ok, frame = cap.read()
    if not ok:
        fail("Videodan kare okunamadı.")
    frame = resize_frame(frame, width)
    h, w = frame.shape[:2]
    tmp_dir = Path(tempfile.mkdtemp(prefix="animestudyo-"))
    silent = tmp_dir / "sessiz.mp4"
    writer = cv2.VideoWriter(str(silent), cv2.VideoWriter_fourcc(*"mp4v"), out_fps, (w, h))
    if not writer.isOpened():
        fail("Video yazıcı açılamadı. opencv-python kurulumunu kontrol edin.")

    processed = 0
    bar = tqdm(total=total if total > 0 else None, desc="Dönüştürülüyor", unit="kare")
    try:
        while ok:
            frame = resize_frame(frame, width)
            if frame.shape[1] != w or frame.shape[0] != h:
                frame = cv2.resize(frame, (w, h))
            out = session.process(frame) if mode == "ai" else fast_anime(frame)
            writer.write(out)
            processed += 1
            bar.update(1)
            ok, frame = cap.read()
    finally:
        bar.close()
        writer.release()
        cap.release()

    dest.parent.mkdir(parents=True, exist_ok=True)
    mux_audio(silent, src, dest)
    shutil.rmtree(tmp_dir, ignore_errors=True)
    say(f"{processed} kare işlendi. Kaydedildi: {dest}")


def convert(args: argparse.Namespace) -> None:
    src = Path(args.input).expanduser().resolve()
    if not src.exists():
        fail(f"Dosya bulunamadı: {src}")
    ext = src.suffix.lower()
    if ext not in IMAGE_EXT | VIDEO_EXT:
        fail("Desteklenen türler: mp4, webm, mov, mkv, avi, jpg, png, webp.")
    mode = args.mode
    style = args.style
    if mode == "ai" and style not in MODEL_URLS:
        fail("Yapay zeka stili hayao, shinkai veya paprika olmalıdır.")
    ensure_modules(need_ai=(mode == "ai"), auto_install=args.install)
    session = None
    if mode == "ai":
        session = AnimeGanSession(download_model(style))
    dest = Path(args.output).expanduser().resolve() if args.output else default_output(src, mode, style)
    say(f"Kaynak : {src}")
    say(f"Mod    : {'Gerçek Yapay Zeka (AnimeGANv2)' if mode == 'ai' else 'Hızlı Anime'}")
    if mode == "ai":
        say(f"Stil   : {style}")
    if ext in IMAGE_EXT:
        process_image(src, dest, mode, style, args.width, session)
    else:
        if not which_ffmpeg():
            say("Uyarı: ffmpeg bulunamadı. Orijinal ses kopyalanamayabilir.")
            say("Kurulum: Windows ffmpeg.org · macOS brew install ffmpeg · Linux sudo apt install ffmpeg")
        process_video(src, dest, mode, style, args.fps, args.width, session)


def interactive() -> argparse.Namespace:
    say("====================================")
    say(" AnimeStüdyo Masaüstü Dönüştürücü")
    say("====================================")
    say("1) Hızlı Anime Modu")
    say("2) Gerçek Yapay Zeka Modu (AnimeGANv2)")
    choice = input("Seçiminiz [1/2]: ").strip() or "1"
    mode = "ai" if choice == "2" else "fast"
    style = "hayao"
    if mode == "ai":
        say("Stil seçin: hayao / shinkai / paprika")
        style = (input("Stil [hayao]: ").strip().lower() or "hayao")
    path = input("Video veya fotoğraf yolu: ").strip().strip('"')
    fps_raw = input("FPS (boş = kaynak): ").strip()
    width_raw = input("Genişlik (boş = kaynak): ").strip()
    return argparse.Namespace(
        input=path,
        output=None,
        mode=mode,
        style=style,
        fps=float(fps_raw) if fps_raw else None,
        width=int(width_raw) if width_raw else None,
        install=True,
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="AnimeStüdyo masaüstü anime dönüştürücü")
    parser.add_argument("--input", help="Kaynak video veya fotoğraf")
    parser.add_argument("--output", help="Çıktı dosyası")
    parser.add_argument("--mode", choices=["fast", "ai"], default="fast")
    parser.add_argument("--style", choices=["hayao", "shinkai", "paprika"], default="hayao")
    parser.add_argument("--fps", type=float, default=None)
    parser.add_argument("--width", type=int, default=None)
    parser.add_argument("--install", action="store_true", help="Eksik paketleri kur")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    try:
        if not args.input:
            args = interactive()
        convert(args)
    except KeyboardInterrupt:
        fail("İşlem iptal edildi.", 130)


if __name__ == "__main__":
    main()
