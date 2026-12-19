import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "icons");

function crc32(buf) {
  let crc = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function setPixel(rgba, size, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const i = (y * size + x) * 4;
  const srcA = a / 255;
  const dstA = rgba[i + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[i] = Math.round((r * srcA + rgba[i] * dstA * (1 - srcA)) / outA);
  rgba[i + 1] = Math.round((g * srcA + rgba[i + 1] * dstA * (1 - srcA)) / outA);
  rgba[i + 2] = Math.round((b * srcA + rgba[i + 2] * dstA * (1 - srcA)) / outA);
  rgba[i + 3] = Math.round(outA * 255);
}

function fillRoundRect(rgba, size, x, y, w, h, radius, color) {
  const r2 = radius * radius;
  for (let py = Math.floor(y); py < y + h; py += 1) {
    for (let px = Math.floor(x); px < x + w; px += 1) {
      const dx = px < x + radius ? x + radius - px : px > x + w - radius ? px - (x + w - radius) : 0;
      const dy = py < y + radius ? y + radius - py : py > y + h - radius ? py - (y + h - radius) : 0;
      if (dx * dx + dy * dy <= r2 || dx === 0 || dy === 0) {
        if (dx && dy && dx * dx + dy * dy > r2) continue;
        setPixel(rgba, size, px, py, ...color);
      }
    }
  }
}

function fillCircle(rgba, size, cx, cy, radius, color) {
  const r2 = radius * radius;
  for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
    for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) setPixel(rgba, size, x, y, ...color);
    }
  }
}

function drawIcon(size, maskable) {
  const rgba = Buffer.alloc(size * size * 4);
  const bg = maskable ? [15, 118, 110, 255] : [0, 0, 0, 0];
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = bg[0];
    rgba[i + 1] = bg[1];
    rgba[i + 2] = bg[2];
    rgba[i + 3] = bg[3];
  }

  const pad = maskable ? size * 0.18 : size * 0.06;
  const box = size - pad * 2;
  fillRoundRect(rgba, size, pad, pad, box, box, box * 0.24, [15, 118, 110, 255]);

  const bubbleX = pad + box * 0.16;
  const bubbleY = pad + box * 0.2;
  const bubbleW = box * 0.68;
  const bubbleH = box * 0.46;
  fillRoundRect(rgba, size, bubbleX, bubbleY, bubbleW, bubbleH, box * 0.16, [255, 253, 248, 255]);

  const tail = [
    [bubbleX + box * 0.16, bubbleY + bubbleH - 2],
    [bubbleX + box * 0.08, bubbleY + bubbleH + box * 0.16],
    [bubbleX + box * 0.32, bubbleY + bubbleH - 2],
  ];
  for (let y = Math.floor(tail[1][1]); y >= tail[0][1]; y -= 1) {
    const t = (tail[0][1] - y) / (tail[0][1] - tail[1][1] || 1);
    const x1 = tail[0][0] + (tail[1][0] - tail[0][0]) * t;
    const x2 = tail[2][0] + (tail[1][0] - tail[2][0]) * t;
    for (let x = Math.floor(Math.min(x1, x2)); x <= Math.max(x1, x2); x += 1) {
      setPixel(rgba, size, x, y, 255, 253, 248, 255);
    }
  }

  const lineY1 = bubbleY + bubbleH * 0.38;
  const lineY2 = bubbleY + bubbleH * 0.62;
  fillRoundRect(rgba, size, bubbleX + box * 0.12, lineY1, bubbleW * 0.62, Math.max(3, size * 0.035), size * 0.02, [15, 118, 110, 255]);
  fillRoundRect(rgba, size, bubbleX + box * 0.12, lineY2, bubbleW * 0.38, Math.max(3, size * 0.035), size * 0.02, [45, 212, 191, 255]);
  fillCircle(rgba, size, pad + box * 0.78, pad + box * 0.74, box * 0.08, [45, 212, 191, 255]);
  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT, { recursive: true });
const files = [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["icon-192-maskable.png", 192, true],
  ["icon-512-maskable.png", 512, true],
  ["apple-touch-icon.png", 180, false],
];
for (const [name, size, maskable] of files) {
  fs.writeFileSync(path.join(OUT, name), drawIcon(size, maskable));
}
console.log(`Wrote ${files.length} icons to ${OUT}`);
