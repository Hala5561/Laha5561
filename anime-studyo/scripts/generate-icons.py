#!/usr/bin/env python3
"""Generate AnimeStüdyo PNG icons without third-party libraries."""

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
            ax, ay = abs(nx), abs(ny)
            corner = max(ax - 0.72, 0) ** 2 + max(ay - 0.72, 0) ** 2
            inside = ax <= 0.92 and ay <= 0.92 and corner <= 0.04
            face = (nx * nx) / 0.28 + ((ny + 0.04) * (ny + 0.04)) / 0.26 <= 1
            eye_l = (nx + 0.16) ** 2 + (ny + 0.06) ** 2 < 0.012
            eye_r = (nx - 0.16) ** 2 + (ny + 0.06) ** 2 < 0.012
            smile = abs(ny - 0.16 - 0.55 * nx * nx) < 0.035 and abs(nx) < 0.22
            hair_l = ny < -0.18 and nx < 0 and (nx + 0.42) ** 2 + (ny + 0.42) ** 2 < 0.12
            hair_r = ny < -0.18 and nx > 0 and (nx - 0.42) ** 2 + (ny + 0.42) ** 2 < 0.12
            if not inside:
                rgba = (0, 0, 0, 0)
            elif eye_l or eye_r or smile:
                rgba = (27, 22, 48, 255)
            elif face:
                rgba = (255, 247, 251, 255)
            elif hair_l or hair_r:
                rgba = (255, 224, 138, 255)
            else:
                t = (nx + 1) * 0.5
                rgba = (
                    int(124 + (255 - 124) * t),
                    int(92 + (107 - 92) * t),
                    int(255 + (157 - 255) * t),
                    255,
                )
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
