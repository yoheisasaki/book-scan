// 画像の品質チェック（純粋関数）。グレー画像は 0〜255 の配列。
export type GrayImage = Uint8Array | Uint8ClampedArray | Float32Array;

export interface QualityMark {
  kind: 'blur' | 'dup' | 'unknown' | 'broken';
  reason: string;
}

export function grayFromRGBA(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return out;
}

export function downscaleGray(src: GrayImage, w: number, h: number, tw: number, th: number): Uint8Array {
  const out = new Uint8Array(tw * th);
  for (let ty = 0; ty < th; ty++) {
    const y0 = Math.floor((ty * h) / th);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * h) / th));
    for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.floor((tx * w) / tw);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * w) / tw));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { sum += src[y * w + x]; n++; }
      out[ty * tw + tx] = n ? sum / n : 0;
    }
  }
  return out;
}

export function meanAbsDiff(a: GrayImage, b: GrayImage): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
  return s / n;
}

export function laplacianVariance(g: GrayImage, w: number, h: number): number {
  if (w < 3 || h < 3) return 0;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface QualityOptions {
  dupThreshold: number; // これ未満なら重複
  blurRatio: number; // 中央値のこの割合未満ならぼけ
  minHistory: number;
}
export const QUALITY_DEFAULTS: QualityOptions = { dupThreshold: 1.5, blurRatio: 0.4, minHistory: 3 };

export function assessQuality(
  input: { sharp: number; history: number[]; dupDiff: number | null },
  opts: Partial<QualityOptions> = {},
): QualityMark | null {
  const o = { ...QUALITY_DEFAULTS, ...opts };
  if (input.dupDiff !== null && input.dupDiff < o.dupThreshold) {
    return { kind: 'dup', reason: '直前のページとほぼ同じ' };
  }
  if (input.history.length >= o.minHistory) {
    const med = median(input.history);
    if (med > 0 && input.sharp < med * o.blurRatio) return { kind: 'blur', reason: 'ぼけているかも' };
  }
  return null;
}
