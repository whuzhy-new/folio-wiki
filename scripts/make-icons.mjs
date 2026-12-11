// Generates PNG app icons (no dependencies): dark rounded square with a light "W".
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/icons');
const BG = [28, 27, 24];
const FG = [250, 249, 246];
const W_POINTS = [[130, 165], [196, 350], [256, 215], [316, 350], [382, 165]];
const STROKE = 22; // half-width in 512 space

function distSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inRoundRect(x, y, size, r) {
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function render(size) {
  const scale = size / 512;
  const SS = 3;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let a = 0, fg = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const px = (x + (sx + 0.5) / SS) / scale;
        const py = (y + (sy + 0.5) / SS) / scale;
        if (inRoundRect(px, py, 512, 112)) {
          a++;
          let on = false;
          for (let i = 0; i < W_POINTS.length - 1 && !on; i++) on = distSeg(px, py, W_POINTS[i], W_POINTS[i + 1]) <= STROKE;
          if (on) fg++;
        }
      }
      const total = SS * SS;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const mix = a ? fg / a : 0;
      raw[o] = Math.round(BG[0] + (FG[0] - BG[0]) * mix);
      raw[o + 1] = Math.round(BG[1] + (FG[1] - BG[1]) * mix);
      raw[o + 2] = Math.round(BG[2] + (FG[2] - BG[2]) * mix);
      raw[o + 3] = Math.round((a / total) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT, { recursive: true });
for (const size of [180, 192, 512]) {
  fs.writeFileSync(path.join(OUT, size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`), render(size));
}
console.log('icons written to', OUT);
