import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Generates a crisp 32x32 emerald rounded-square favicon.ico with a white heart-check emblem
// using PNG-inside-ICO (supported by all modern browsers: Chrome, Edge, Firefox, Safari).

const W = 32;
const H = 32;
const rgba = Buffer.alloc(W * H * 4);

function setPixel(x: number, y: number, r: number, g: number, b: number, a: number) {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const idx = (y * W + x) * 4;
  rgba[idx] = r;
  rgba[idx + 1] = g;
  rgba[idx + 2] = b;
  rgba[idx + 3] = a;
}

function insideRoundedRect(x: number, y: number, radius: number): boolean {
  const cx = Math.max(radius, Math.min(W - 1 - radius, x));
  const cy = Math.max(radius, Math.min(H - 1 - radius, y));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

// Smooth emerald gradient background (#10B981 -> #047857)
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (!insideRoundedRect(x, y, 7)) continue;
    const t = (x + y) / (W + H - 2);
    const r = Math.round(16 * (1 - t) + 4 * t);
    const g = Math.round(185 * (1 - t) + 120 * t);
    const b = Math.round(129 * (1 - t) + 87 * t);
    setPixel(x, y, r, g, b, 255);
  }
}

// Draw crisp white heart silhouette in center
function insideHeart(px: number, py: number): boolean {
  // Normalize to [-1.35, 1.35]
  const x = (px - 15.5) / 8.2;
  const y = -(py - 16.5) / 8.2;
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y <= 0;
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (insideHeart(x, y)) {
      setPixel(x, y, 255, 255, 255, 255);
    }
  }
}

// Punch a crisp emerald checkmark inside the white heart
function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const d1 = distToSegment(x, y, 11.2, 16.2, 14.5, 19.5);
    const d2 = distToSegment(x, y, 14.5, 19.5, 21.0, 12.6);
    if (Math.min(d1, d2) <= 1.35) {
      setPixel(x, y, 5, 150, 105, 255);
    }
  }
}

// Encode PNG
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const rawRows = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  rawRows[y * (1 + W * 4)] = 0; // filter none
  rgba.copy(rawRows, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', zlib.deflateSync(rawRows)),
  pngChunk('IEND', Buffer.alloc(0)),
]);

// Wrap PNG inside a standard ICO header (1 image, 32x32)
const icoHeader = Buffer.alloc(6 + 16);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type 1 = ICO
icoHeader.writeUInt16LE(1, 4); // count = 1
icoHeader[6] = W;
icoHeader[7] = H;
icoHeader[8] = 0; // palette
icoHeader[9] = 0;
icoHeader.writeUInt16LE(1, 10); // planes
icoHeader.writeUInt16LE(32, 12); // bpp
icoHeader.writeUInt32LE(png.length, 14);
icoHeader.writeUInt32LE(22, 18); // offset

const ico = Buffer.concat([icoHeader, png]);
const outPath = path.resolve('src/client/public/favicon.ico');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, ico);
console.log(`Generated ${outPath} (${ico.length} bytes)`);
