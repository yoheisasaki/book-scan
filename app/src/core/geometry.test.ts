import { describe, it, expect } from 'vitest';
import { findSplit, fullQuad, isWholeFrame, orderQuad, outputOrder, outputSize, pageRangeLabel, percentile, stretchRange, type Pt, type Quad } from './geometry';

describe('orderQuad', () => {
  it('どの順で渡しても 左上→右上→右下→左下', () => {
    const q: Quad = [[10, 20], [200, 10], [210, 300], [5, 310]];
    for (const perm of [[0, 1, 2, 3], [2, 0, 3, 1], [3, 2, 1, 0], [1, 3, 0, 2]]) {
      expect(orderQuad(perm.map((i) => q[i] as Pt))).toEqual(q);
    }
  });
});

describe('outputSize', () => {
  it('向かい合う辺の平均', () => {
    const r = outputSize([[0, 0], [100, 0], [110, 200], [0, 200]]);
    expect(r.w).toBe(Math.round((100 + 110) / 2));
    expect(r.h).toBe(200);
    expect(r.scale).toBe(1);
  });
  it('長辺は 4000 まで', () => {
    const r = outputSize([[0, 0], [8000, 0], [8000, 4000], [0, 4000]]);
    expect(r.w).toBe(4000);
    expect(r.h).toBe(2000);
    expect(r.scale).toBe(0.5);
  });
});

describe('outputOrder', () => {
  it('右開きは右が先、左開きは左が先、片面は S', () => {
    expect(outputOrder('spread', 'right')).toEqual(['R', 'L']);
    expect(outputOrder('spread', 'left')).toEqual(['L', 'R']);
    expect(outputOrder('single', 'right')).toEqual(['S']);
    expect(outputOrder('single', 'left')).toEqual(['S']);
  });
});

function profile(n: number, valleyAt: number, depth: number, width = 0.03, grad = 0): number[] {
  return Array.from({ length: n }, (_, i) => {
    const x = i / n;
    const v = 1 - depth * Math.exp(-(((x - valleyAt) / width) ** 2));
    return 200 * v * (1 - grad * x) + (i % 7 === 0 ? 1 : 0);
  });
}

describe('findSplit', () => {
  it('谷の位置を見つける', () => {
    const r = findSplit(profile(600, 0.54, 0.3));
    expect(r.found).toBe(true);
    expect(Math.abs(r.split - 0.54)).toBeLessThan(0.01);
  });
  it('片側に明るさの傾きがあっても谷を見つける', () => {
    const r = findSplit(profile(600, 0.47, 0.25, 0.03, 0.2));
    expect(r.found).toBe(true);
    expect(Math.abs(r.split - 0.47)).toBeLessThan(0.015);
  });
  it('谷が浅ければ 0.5 で見つからない扱い', () => {
    const r = findSplit(profile(600, 0.52, 0.01));
    expect(r.found).toBe(false);
    expect(r.split).toBe(0.5);
  });
  it('単調な傾きだけ（谷なし）は見つからない', () => {
    const r = findSplit(Array.from({ length: 500 }, (_, i) => 250 - i * 0.2));
    expect(r.found).toBe(false);
  });
  it('範囲（35〜65%）の外の谷は拾わない', () => {
    const r = findSplit(profile(600, 0.2, 0.4));
    expect(r.found).toBe(false);
  });
});

describe('その他', () => {
  it('percentile / stretchRange', () => {
    const h = new Array(256).fill(0);
    h[250] = 990;
    h[30] = 10;
    expect(percentile(h, 0.5)).toBe(250);
    const s = stretchRange(h);
    expect(s.lo).toBeLessThanOrEqual(80);
    expect(s.hi).toBeGreaterThanOrEqual(200);
    const h2 = new Array(256).fill(0);
    h2[240] = 1000; // 文字がほとんど無い：黒点は 80 を超えない
    expect(stretchRange(h2).lo).toBe(80);
  });
  it('pageRangeLabel', () => {
    expect(pageRangeLabel(1, 2)).toBe('p.1–2');
    expect(pageRangeLabel(3, 1)).toBe('p.3');
  });
  it('isWholeFrame', () => {
    expect(isWholeFrame(fullQuad(1000, 1000), 1000, 1000)).toBe(true);
    expect(isWholeFrame([[100, 100], [900, 100], [900, 900], [100, 900]], 1000, 1000)).toBe(false);
  });
});
