// @ts-nocheck
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { buildPdf } from './pdf';
import { b64uEncode, parseConnect } from '../connect';

// 幅 w・高さ h の無地 PNG（非圧縮 deflate）を手で作る
function crc32(buf: Uint8Array) { let c, crc = ~0; for (let i = 0; i < buf.length; i++) { c = (crc ^ buf[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
async function png(w: number, h: number): Promise<Blob> {
  const raw = new Uint8Array((w + 1) * h); // filter 0 + 灰色 8bit
  const cs = new CompressionStream('deflate');
  const w2 = cs.writable.getWriter(); void w2.write(raw); void w2.close();
  const z = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const chunk = (t: string, d: Uint8Array) => { const o = new Uint8Array(12 + d.length); const dv = new DataView(o.buffer); dv.setUint32(0, d.length); for (let i = 0; i < 4; i++) o[4 + i] = t.charCodeAt(i); o.set(d, 8); dv.setUint32(8 + d.length, crc32(o.subarray(4, 8 + d.length))); return o; };
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  return new Blob(parts, { type: 'image/png' });
}

describe('buildPdf', () => {
  it('入力の順に、1枚＝1ページ（A4）で作る', async () => {
    const widths = [100, 220, 140, 180];
    const items = [];
    for (const w of widths) items.push({ blob: await png(w, 300), mime: 'image/png' });
    const out = await buildPdf(items);
    const doc = await PDFDocument.load(new Uint8Array(await out.arrayBuffer()));
    expect(doc.getPageCount()).toBe(4);
    const got = doc.getPages().map((p) => {
      const xo = p.node.Resources().lookup(PDFName.of('XObject')).dict;
      const ref = [...xo.values()][0];
      return doc.context.lookup(ref).dict.get(PDFName.of('Width')).asNumber();
    });
    expect(got).toEqual(widths);
    for (const p of doc.getPages()) { const { width, height } = p.getSize(); expect(Math.round(width)).toBe(595); expect(Math.round(height)).toBe(842); }
  });
});

describe('connect', () => {
  it('#connect= を読める・壊れていれば null', () => {
    const url = 'https://script.google.com/macros/s/AKfycbxTEST/exec';
    expect(parseConnect('#connect=' + b64uEncode(JSON.stringify({ url, key: 'あいう' })))).toEqual({ url, key: 'あいう' });
    expect(parseConnect('#connect=%%%')).toBeNull();
    expect(parseConnect('#connect=' + b64uEncode('{"url":"x"}'))).toBeNull();
  });
});
