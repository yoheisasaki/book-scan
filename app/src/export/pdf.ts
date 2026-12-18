import { PDFDocument } from 'pdf-lib';

export interface PdfItem { blob: Blob; mime: 'image/jpeg' | 'image/png' }
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 28;

/** 1枚の画像＝PDF 1ページ（A4 縦。余白をとって縦横比を保って収める）。JPEG はそのまま埋め込む */
export async function buildPdf(items: PdfItem[], onStep?: (done: number, total: number) => void): Promise<Blob> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const bytes = new Uint8Array(await it.blob.arrayBuffer());
    const img = it.mime === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const page = doc.addPage(A4);
    const s = Math.min((A4[0] - 2 * MARGIN) / img.width, (A4[1] - 2 * MARGIN) / img.height);
    const w = img.width * s, h = img.height * s;
    page.drawImage(img, { x: (A4[0] - w) / 2, y: (A4[1] - h) / 2, width: w, height: h });
    onStep?.(i + 1, items.length);
    if (i % 4 === 3) await new Promise((r) => setTimeout(r));
  }
  const out = await doc.save();
  return new Blob([out as BlobPart], { type: 'application/pdf' });
}
