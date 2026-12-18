import { describe, it, expect } from 'vitest';
import { assessQuality, laplacianVariance, downscaleGray, meanAbsDiff, median } from './quality';

function textLike(w: number, h: number, seed: number) {
  const g = new Float32Array(w * h).fill(240);
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let k = 0; k < 400; k++) {
    const x = Math.floor(rnd() * (w - 6)), y = Math.floor(rnd() * (h - 3));
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 5; dx++) g[(y + dy) * w + x + dx] = 20;
  }
  return g;
}
function boxBlur(g: Float32Array, w: number, h: number, r: number) {
  const o = new Float32Array(g.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += g[yy * w + xx]; n++; }
    }
    o[y * w + x] = s / n;
  }
  return o;
}

describe('品質チェック', () => {
  const W = 200, H = 260;
  const sharp = textLike(W, H, 7);
  const blurred = boxBlur(sharp, W, H, 3);

  it('ぼけた画像はラプラシアン分散が大きく下がる', () => {
    expect(laplacianVariance(blurred, W, H)).toBeLessThan(laplacianVariance(sharp, W, H) * 0.3);
  });

  it('中央値より大きく低ければ「ぼけ」の印', () => {
    const hist = [1000, 1100, 900, 1050];
    expect(assessQuality({ sharp: 200, history: hist, dupDiff: 30 })?.kind).toBe('blur');
    expect(assessQuality({ sharp: 900, history: hist, dupDiff: 30 })).toBeNull();
  });

  it('履歴が少ないうちはぼけの印を付けない', () => {
    expect(assessQuality({ sharp: 1, history: [1000, 1000], dupDiff: null })).toBeNull();
  });

  it('直前とほぼ同じなら「重複」の印', () => {
    expect(assessQuality({ sharp: 1000, history: [], dupDiff: 0.3 })?.kind).toBe('dup');
    expect(assessQuality({ sharp: 1000, history: [], dupDiff: 20 })).toBeNull();
  });

  it('別ページの縮小画像は重複と判定されない', () => {
    const a = downscaleGray(textLike(W, H, 1), W, H, 48, 64);
    const b = downscaleGray(textLike(W, H, 2), W, H, 48, 64);
    const a2 = downscaleGray(textLike(W, H, 1), W, H, 48, 64);
    expect(meanAbsDiff(a, a2)).toBe(0);
    expect(meanAbsDiff(a, b)).toBeGreaterThan(1.5);
  });

  it('median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});
