// Egyszerű PNG ikonok külső függőség nélkül (zlib + kézi PNG-kódolás).
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
function png(size, pad) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const bg = [29, 28, 26], fg = [246, 245, 241];
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const u = (x - pad) / (size - 2 * pad), v = (y - pad) / (size - 2 * pad);
      // stilizált „A”: két szár + vízszintes híd
      const inA = u > 0.2 && u < 0.8 && v > 0.18 && v < 0.82 && (
        Math.abs(u - (0.5 - (v - 0.18) * 0.45)) < 0.07 || Math.abs(u - (0.5 + (v - 0.18) * 0.45)) < 0.07 || (v > 0.55 && v < 0.63 && u > 0.36 && u < 0.64));
      const c = inA ? fg : bg; const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2]; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', png(192, 0));
writeFileSync('public/icons/icon-512.png', png(512, 0));
writeFileSync('public/icons/icon-512-maskable.png', png(512, 64));
writeFileSync('public/icons/apple-touch-icon.png', png(180, 0));
console.log('ikonok kész');
