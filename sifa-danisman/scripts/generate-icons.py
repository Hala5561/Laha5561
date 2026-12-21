#!/usr/bin/env python3
"""Generate PNG app icons without third-party libraries."""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int, maskable: bool = False) -> None:
    rows = []
    cx = cy = size / 2
    radius = size * (0.46 if maskable else 0.42)
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            dx = x + 0.5 - cx
            dy = y + 0.5 - cy
            dist = (dx * dx + dy * dy) ** 0.5
            nx, ny = dx / (size / 2), dy / (size / 2)
            cup = (nx * nx) / 0.18 + ((ny + 0.02) ** 2) / 0.22 < 1 and ny > -0.28
            rim = abs(ny + 0.28) < 0.045 and abs(nx) < 0.42
            leaf = ((nx + 0.02) ** 2) / 0.05 + ((ny + 0.02) ** 2) / 0.16 < 1 and ny < 0.12
            if dist > radius and not maskable:
                rgba = (0, 0, 0, 0)
            elif leaf:
                rgba = (246, 240, 228, 255)
            elif cup or rim:
                rgba = (198, 161, 91, 255)
            else:
                rgba = (13, 59, 50, 255)
            row.extend(rgba)
        rows.append(bytes(row))
    raw = b"".join(rows)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    write_png(OUT / "icon-192.png", 192)
    write_png(OUT / "icon-512.png", 512)
    write_png(OUT / "icon-192-maskable.png", 192, True)
    write_png(OUT / "icon-512-maskable.png", 512, True)
    write_png(OUT / "apple-touch-icon.png", 180)


if __name__ == "__main__":
    main()
