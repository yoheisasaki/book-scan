// 仮アイコン（単色の地に白い紙のマーク）を PNG で書き出す
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(size) {
  const bg = [0x2f, 0x6f, 0x6a], fg = [0xf4, 0xf1, 0xea];
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const x0 = size * 0.28, x1 = size * 0.72, y0 = size * 0.2, y1 = size * 0.8;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const inPaper = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      const line = inPaper && ((y - y0) / (y1 - y0)) % 0.16 > 0.1 && x > x0 + size * 0.07 && x < x1 - size * 0.07;
      const col = inPaper ? (line ? bg : fg) : bg;
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = col[0]; raw[o + 1] = col[1]; raw[o + 2] = col[2];
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
for (const s of [180, 192, 512]) writeFileSync(join(out, `icon-${s}.png`), png(s));
console.log('icons written');
