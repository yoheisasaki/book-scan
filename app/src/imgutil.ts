import { downscaleGray, grayFromRGBA, laplacianVariance } from './core/quality';

export const SMALL_W = 48;
export const SMALL_H = 64;

export async function makeThumb(blob: Blob, longEdge = 400): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const s = longEdge / Math.max(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * Math.min(1, s)));
  c.height = Math.max(1, Math.round(bmp.height * Math.min(1, s)));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok, ng) => c.toBlob((b) => (b ? ok(b) : ng(new Error('サムネを作れません'))), 'image/jpeg', 0.8));
}

export interface Analysis {
  sharp: number;
  small: Uint8Array;
}

/** 写真から、ぼけの指標（中央部のラプラシアン分散）と、重複判定用の縮小グレー画像を作る */
export async function analyzeBlob(blob: Blob): Promise<Analysis> {
  const bmp = await createImageBitmap(blob);
  // 全体 → 48x64 グレー
  const sc = document.createElement('canvas');
  sc.width = SMALL_W;
  sc.height = SMALL_H;
  const sx = sc.getContext('2d', { willReadFrequently: true })!;
  sx.drawImage(bmp, 0, 0, SMALL_W, SMALL_H);
  const small = grayFromRGBA(sx.getImageData(0, 0, SMALL_W, SMALL_H).data, SMALL_W, SMALL_H);
  // 中央 60% → 幅 400 のグレー → ラプラシアン分散
  const cw = Math.round(bmp.width * 0.6);
  const ch = Math.round(bmp.height * 0.6);
  const tw = 400;
  const th = Math.max(8, Math.round((tw * ch) / cw));
  const lc = document.createElement('canvas');
  lc.width = tw;
  lc.height = th;
  const lx = lc.getContext('2d', { willReadFrequently: true })!;
  lx.drawImage(bmp, Math.round(bmp.width * 0.2), Math.round(bmp.height * 0.2), cw, ch, 0, 0, tw, th);
  const g = grayFromRGBA(lx.getImageData(0, 0, tw, th).data, tw, th);
  bmp.close();
  return { sharp: laplacianVariance(g, tw, th), small };
}

export function frameGray(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const gray = grayFromRGBA(ctx.getImageData(0, 0, w, h).data, w, h);
  return { gray, small: downscaleGray(gray, w, h, SMALL_W, SMALL_H) };
}
