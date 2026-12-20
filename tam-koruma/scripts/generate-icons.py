#!/usr/bin/env python3
"""Generate simple PNG icons without third-party libraries."""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int) -> None:
    rows = []
    cx = cy = size / 2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            nx = (x + 0.5 - cx) / (size / 2)
            ny = (y + 0.5 - cy) / (size / 2)
            # rounded square background
            ax, ay = abs(nx), abs(ny)
            corner = max(ax - 0.72, 0) ** 2 + max(ay - 0.72, 0) ** 2
            inside = ax <= 0.92 and ay <= 0.92 and corner <= 0.04
            # shield
            shield = ny > -0.62 and ny < 0.72 and abs(nx) < (0.58 - max(ny, 0) * 0.28)
            check = False
            # two thick segments of a check mark
            if -0.18 < nx < 0.02 and 0.02 < ny < 0.28:
                check = abs((ny - 0.08) - (nx + 0.08)) < 0.08
            if -0.02 < nx < 0.38 and -0.28 < ny < 0.22:
                check = check or abs((ny + 0.18) + (nx - 0.18) * 0.9) < 0.08
            if not inside:
                rgba = (0, 0, 0, 0)
            elif shield and check:
                rgba = (15, 110, 107, 255)
            elif shield:
                rgba = (244, 239, 230, 255)
            else:
                rgba = (15, 110, 107, 255)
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
    print(f"wrote icons in {OUT}")


if __name__ == "__main__":
    main()
