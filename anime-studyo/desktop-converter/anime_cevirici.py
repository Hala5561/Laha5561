#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AnimeStüdyo masaüstü dönüştürücü: 3D Sinema HD, Çizgi Sinema HD, hızlı OpenCV ve AnimeGANv2 ONNX."""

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
GPU_PROVIDERS = (
    "CUDAExecutionProvider",
    "DmlExecutionProvider",
    "CoreMLExecutionProvider",
)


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


def pick_providers() -> tuple[list[str], str]:
    import onnxruntime as ort

    available = list(ort.get_available_providers())
    chosen = [name for name in GPU_PROVIDERS if name in available]
    providers = chosen + ["CPUExecutionProvider"]
    if chosen:
        label = chosen[0]
    else:
        label = "CPUExecutionProvider"
    say(f"ONNX sağlayıcıları: {', '.join(available) or 'yok'}")
    say(f"Seçilen yürütücü: {label}")
    return providers, label


class AnimeGanSession:
    def __init__(self, model_path: Path) -> None:
        import numpy as np
        import onnxruntime as ort

        providers, label = pick_providers()
        options = ort.SessionOptions()
        threads = max(1, os.cpu_count() or 2)
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = max(1, threads // 2)
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        try:
            self.session = ort.InferenceSession(str(model_path), sess_options=options, providers=providers)
        except Exception as exc:  # noqa: BLE001
            say(f"Uyarı: {label} başlatılamadı ({exc}). CPU yedek kullanılacak.")
            self.session = ort.InferenceSession(
                str(model_path),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
            label = "CPUExecutionProvider"
        self.provider = label
        self.input = self.session.get_inputs()[0]
        self.np = np
        shape = self.input.shape
        self.nchw = len(shape) == 4 and shape[1] == 3
        say(f"AnimeGANv2 hazır · {self.provider} · iş parçacığı {threads}")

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
        image = cv2.resize(image, (w, h), interpolation=cv2.INTER_CUBIC)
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


def unsharp(frame, amount=0.45):
    import cv2

    blur = cv2.GaussianBlur(frame, (0, 0), 1.15)
    return cv2.addWeighted(frame, 1.0 + amount, blur, -amount, 0)


def sinema_3d(frame):
    import cv2
    import numpy as np

    smooth = cv2.bilateralFilter(frame, d=5, sigmaColor=26, sigmaSpace=26)
    blur = cv2.GaussianBlur(smooth, (0, 0), 6.5)
    relief = cv2.addWeighted(smooth, 1.35, blur, -0.35, 0)
    gray = cv2.cvtColor(relief, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    nx = -gx * 2.6
    ny = -gy * 2.6
    nz = np.ones_like(gray)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    nx, ny, nz = nx / norm, ny / norm, nz / norm
    lx, ly, lz = 0.42, 0.58, 0.70
    llen = (lx * lx + ly * ly + lz * lz) ** 0.5
    lx, ly, lz = lx / llen, ly / llen, lz / llen
    ndotl = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)
    hx, hy, hz = lx, ly, lz + 1.0
    hlen = (hx * hx + hy * hy + hz * hz) ** 0.5
    spec = np.clip((nx * hx + ny * hy + nz * hz) / hlen, 0.0, 1.0) ** 28
    lit = relief.astype(np.float32)
    lit *= (0.82 + 0.30 * ndotl)[:, :, None]
    lit += spec[:, :, None] * 36.0
    lit = np.clip(lit, 0, 255).astype(np.uint8)
    hsv = cv2.cvtColor(lit, cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[:, :, 1] = np.clip(hsv[:, :, 1] * 1.28, 0, 255)
    hsv[:, :, 2] = np.clip(hsv[:, :, 2] * 1.04, 0, 255)
    graded = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
    warm = graded.astype(np.float32)
    warm[:, :, 2] = np.clip(warm[:, :, 2] * 1.05 + 2.0, 0, 255)
    warm[:, :, 0] = np.clip(warm[:, :, 0] * 0.98, 0, 255)
    return unsharp(np.clip(warm, 0, 255).astype(np.uint8), 0.82)


def cizgi_sinema(frame, line=0.82, levels=7):
    import cv2
    import numpy as np

    smooth = cv2.bilateralFilter(frame, d=5, sigmaColor=32, sigmaSpace=32)
    smooth = cv2.bilateralFilter(smooth, d=5, sigmaColor=24, sigmaSpace=24)
    lab = cv2.cvtColor(smooth, cv2.COLOR_BGR2LAB).astype(np.float32)
    luma = lab[:, :, 0] / 255.0
    stepped = np.round(luma * levels) / levels
    frac = np.clip((luma * levels) - np.floor(luma * levels), 0.0, 1.0)
    soft = (np.floor(luma * levels) + (frac * frac * (3.0 - 2.0 * frac))) / levels
    lab[:, :, 0] = np.clip((0.55 * soft + 0.45 * stepped) * 255.0, 0, 255)
    cel = cv2.cvtColor(lab.astype(np.uint8), cv2.COLOR_LAB2BGR)

    gray = cv2.cvtColor(smooth, cv2.COLOR_BGR2GRAY)
    blur_small = cv2.GaussianBlur(gray, (0, 0), 0.9)
    blur_large = cv2.GaussianBlur(gray, (0, 0), 2.3)
    dog = cv2.absdiff(blur_small, blur_large)
    sobelx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    sobely = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    sobel = cv2.convertScaleAbs(cv2.magnitude(sobelx, sobely))
    edges = cv2.addWeighted(dog, 1.35 * line, sobel, 0.55 * line, 0)
    _, ink = cv2.threshold(edges, 18, 255, cv2.THRESH_BINARY)
    ink = cv2.GaussianBlur(ink, (0, 0), 0.7)
    ink_f = (ink.astype(np.float32) / 255.0)[:, :, None]
    ink_color = np.array([18, 16, 20], dtype=np.float32)
    painted = cel.astype(np.float32) * (1.0 - ink_f) + ink_color * ink_f

    hsv = cv2.cvtColor(np.clip(painted, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[:, :, 1] = np.clip(hsv[:, :, 1] * 1.22, 0, 255)
    hsv[:, :, 2] = np.clip(hsv[:, :, 2] * 1.05, 0, 255)
    graded = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
    warm = graded.astype(np.float32)
    warm[:, :, 2] = np.clip(warm[:, :, 2] * 1.04 + 3.0, 0, 255)
    warm[:, :, 0] = np.clip(warm[:, :, 0] * 0.98, 0, 255)
    return unsharp(np.clip(warm, 0, 255).astype(np.uint8), 0.72)


def even(value: int) -> int:
    value = max(2, int(value))
    return value if value % 2 == 0 else value + 1


def fit_box(frame, max_w: int, max_h: int):
    import cv2

    h, w = frame.shape[:2]
    scale = min(max_w / float(max(w, 1)), max_h / float(max(h, 1)))
    width = even(round(w * scale))
    height = even(round(h * scale))
    if width == w and height == h:
        return frame
    interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
    return cv2.resize(frame, (width, height), interpolation=interp)


def resize_frame(frame, width: int | None, kalite: str | None = None):
    import cv2

    if width:
        h, w = frame.shape[:2]
        if w == width and h % 2 == 0 and w % 2 == 0:
            return frame
        height = even(round(h * (width / float(max(w, 1)))))
        width = even(width)
        interp = cv2.INTER_AREA if width < w else cv2.INTER_CUBIC
        return cv2.resize(frame, (width, height), interpolation=interp)
    if kalite == "hd":
        return fit_box(frame, 1280, 720)
    if kalite == "fullhd":
        return fit_box(frame, 1920, 1080)
    h, w = frame.shape[:2]
    if w % 2 or h % 2:
        return cv2.resize(frame, (even(w), even(h)))
    return frame


def default_output(src: Path, mode: str, style: str) -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    suffix = ".png" if src.suffix.lower() in IMAGE_EXT else ".mp4"
    if mode == "ai":
        tag = style
    elif mode == "3d-sinema":
        tag = "3d-sinema"
    elif mode == "cizgi-sinema":
        tag = "cizgi-sinema"
    else:
        tag = "hizli"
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
        "-crf",
        "18",
        "-preset",
        "medium",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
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
            "-crf",
            "18",
            str(dest),
        ]
        retry = subprocess.run(fallback, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if retry.returncode != 0:
            shutil.copyfile(silent_video, dest)


def stylize(frame, mode: str, session):
    if mode == "ai":
        return session.process(frame)
    if mode == "3d-sinema":
        return sinema_3d(frame)
    if mode == "cizgi-sinema":
        return cizgi_sinema(frame)
    return fast_anime(frame)


def process_image(src: Path, dest: Path, mode: str, width: int | None, kalite: str | None, session) -> None:
    import cv2

    frame = cv2.imread(str(src))
    if frame is None:
        fail(f"Görüntü açılamadı: {src}")
    frame = resize_frame(frame, width, kalite)
    out = stylize(frame, mode, session)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(dest), out):
        fail(f"Çıktı yazılamadı: {dest}")
    say(f"Kaydedildi: {dest}")


def process_video(
    src: Path,
    dest: Path,
    mode: str,
    fps: float | None,
    width: int | None,
    kalite: str | None,
    session,
) -> None:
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
    frame = resize_frame(frame, width, kalite)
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
            frame = resize_frame(frame, width, kalite)
            if frame.shape[1] != w or frame.shape[0] != h:
                frame = cv2.resize(frame, (w, h))
            out = stylize(frame, mode, session)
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


def resolve_mode(args: argparse.Namespace) -> str:
    raw = (args.mod or args.mode or "3d-sinema").strip().lower()
    aliases = {
        "fast": "fast",
        "hizli": "fast",
        "ai": "ai",
        "3d-sinema": "3d-sinema",
        "3dsinema": "3d-sinema",
        "cizgi-sinema": "cizgi-sinema",
        "cizgisinema": "cizgi-sinema",
        "hd": "3d-sinema",
    }
    if raw not in aliases:
        fail("Mod 3d-sinema, cizgi-sinema, fast veya ai olmalıdır.")
    return aliases[raw]


def convert(args: argparse.Namespace) -> None:
    src = Path(args.input).expanduser().resolve()
    if not src.exists():
        fail(f"Dosya bulunamadı: {src}")
    ext = src.suffix.lower()
    if ext not in IMAGE_EXT | VIDEO_EXT:
        fail("Desteklenen türler: mp4, webm, mov, mkv, avi, jpg, png, webp.")
    mode = resolve_mode(args)
    style = args.style
    if mode == "ai" and style not in MODEL_URLS:
        fail("Yapay zeka stili hayao, shinkai veya paprika olmalıdır.")
    ensure_modules(need_ai=(mode == "ai"), auto_install=args.install)
    session = None
    if mode == "ai":
        session = AnimeGanSession(download_model(style))
    dest = Path(args.output).expanduser().resolve() if args.output else default_output(src, mode, style)
    kalite = args.kalite
    say(f"Kaynak : {src}")
    if mode == "ai":
        say("Mod    : Gerçek Yapay Zeka (AnimeGANv2)")
        say(f"Stil   : {style}")
    elif mode == "3d-sinema":
        say("Mod    : 3D Sinema HD (yerel kontrast + speküler + HD unsharp)")
    elif mode == "cizgi-sinema":
        say("Mod    : Çizgi Sinema HD (hafif bilateral + cel + DoG mürekkep)")
    else:
        say("Mod    : Hızlı Anime")
    if kalite:
        say(f"Kalite : {kalite}")
    if ext in IMAGE_EXT:
        process_image(src, dest, mode, args.width, kalite, session)
    else:
        if not which_ffmpeg():
            say("Uyarı: ffmpeg bulunamadı. Orijinal ses kopyalanamayabilir.")
            say("Kurulum: Windows ffmpeg.org · macOS brew install ffmpeg · Linux sudo apt install ffmpeg")
        process_video(src, dest, mode, args.fps, args.width, kalite, session)


def interactive() -> argparse.Namespace:
    say("====================================")
    say(" AnimeStüdyo Masaüstü Dönüştürücü")
    say("====================================")
    say("1) 3D Sinema HD")
    say("2) Çizgi Sinema HD")
    say("3) Hızlı Anime Modu")
    say("4) Gerçek Yapay Zeka Modu (AnimeGANv2)")
    choice = input("Seçiminiz [1/2/3/4]: ").strip() or "1"
    if choice == "4":
        mode = "ai"
    elif choice == "3":
        mode = "fast"
    elif choice == "2":
        mode = "cizgi-sinema"
    else:
        mode = "3d-sinema"
    style = "hayao"
    if mode == "ai":
        say("Stil seçin: hayao / shinkai / paprika")
        style = input("Stil [hayao]: ").strip().lower() or "hayao"
    say("Kalite: hd (720p) / fullhd (1080p) / orijinal")
    kalite_raw = (input("Kalite [hd]: ").strip().lower() or "hd")
    kalite = kalite_raw if kalite_raw in ("hd", "fullhd") else None
    path = input("Video veya fotoğraf yolu: ").strip().strip('"')
    fps_raw = input("FPS (boş = kaynak): ").strip()
    width_raw = input("Genişlik (boş = kaliteye göre): ").strip()
    return argparse.Namespace(
        input=path,
        output=None,
        mode=mode,
        mod=mode,
        style=style,
        fps=float(fps_raw) if fps_raw else None,
        width=int(width_raw) if width_raw else None,
        kalite=kalite,
        install=True,
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="AnimeStüdyo masaüstü anime dönüştürücü")
    parser.add_argument("--input", help="Kaynak video veya fotoğraf")
    parser.add_argument("--output", help="Çıktı dosyası")
    parser.add_argument("--mode", choices=["fast", "ai", "cizgi-sinema", "3d-sinema"], default="3d-sinema")
    parser.add_argument("--mod", choices=["fast", "hizli", "ai", "cizgi-sinema", "3d-sinema"], default=None)
    parser.add_argument("--style", choices=["hayao", "shinkai", "paprika"], default="hayao")
    parser.add_argument("--kalite", choices=["hd", "fullhd"], default=None, help="hd=720p, fullhd=1080p")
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
