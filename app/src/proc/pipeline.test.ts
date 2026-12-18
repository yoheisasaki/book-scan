// @ts-nocheck  (node の型を入れていないため。テスト専用)
// OpenCV.js を node で読み、合成画像で処理を確かめる（public/vendor/opencv.js が要る：npm run build か scripts/copy-cv.mjs で置く）
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fullQuad, outputSize, type Quad } from '../core/geometry';
import { runPipeline, type RawOut } from './pipeline';
import { renderFlat, renderSpreadScene } from './synth';
import { evalOpenCV } from './cvLoad';
import { readFileSync } from 'node:fs';

const CV_PATH = new URL('../../public/vendor/opencv.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
let cv: any;
beforeAll(async () => {
  if (!existsSync(CV_PATH)) throw new Error('public/vendor/opencv.js がありません。node scripts/copy-cv.mjs を実行してください');
  cv = await evalOpenCV(readFileSync(CV_PATH, 'utf8'), { require: createRequire(import.meta.url), dirname: CV_PATH.replace(/[\\/][^\\/]*$/, ''), filename: CV_PATH });
}, 60000);

const collect = async (o: RawOut) => o;
const maxDev = (a: Quad, b: Quad, w: number, h: number) => Math.max(...a.map((p, i) => Math.max(Math.abs(p[0] - b[i][0]) / w, Math.abs(p[1] - b[i][1]) / h)));

describe('輪郭・分割（見開きの合成画像）', () => {
  const W = 1200, H = 1600;
  const sc = renderSpreadScene(W, H, 1);
  it('4隅が正解から長辺の2%以内・分割位置が2%以内・出力順（右開き=右が先）', async () => {
    const r = await runPipeline(cv, { rgba: sc.rgba, width: W, height: H }, { layout: 'spread', binding: 'right', mode: 'gray', quad: null, split: null }, collect);
    expect(r.warn).toEqual([]);
    expect(r.detected).not.toBeNull();
    expect(maxDev(r.quad, sc.truth.quad, Math.max(W, H), Math.max(W, H))).toBeLessThan(0.02);
    expect(Math.abs(r.split! - sc.truth.split)).toBeLessThan(0.02);
    expect(r.outs.map((o) => o.key)).toEqual(['R', 'L']);
    expect(r.outs[0].w + r.outs[1].w).toBeGreaterThan(0);
    console.log('ms', JSON.stringify(r.ms), 'quad err', maxDev(r.quad, sc.truth.quad, Math.max(W, H), Math.max(W, H)).toFixed(4), 'split', r.split);
  }, 60000);
  it('左開きは左が先／片面は S 1枚／手で決めた4隅・分割は自動で上書きしない', async () => {
    const l = await runPipeline(cv, { rgba: sc.rgba, width: W, height: H }, { layout: 'spread', binding: 'left', mode: 'gray', quad: sc.truth.quad, split: 0.4 }, collect);
    expect(l.outs.map((o) => o.key)).toEqual(['L', 'R']);
    expect(l.quadAuto).toBe(false);
    expect(l.splitAuto).toBe(false);
    expect(l.detected).toBeNull();
    expect(l.split).toBe(0.4);
    const sz = outputSize(sc.truth.quad);
    expect(l.outs[0].w / (l.outs[0].w + l.outs[1].w)).toBeCloseTo(0.4, 2);
    expect(l.outs[0].h).toBeLessThanOrEqual(sz.h);
    const s = await runPipeline(cv, { rgba: sc.rgba, width: W, height: H }, { layout: 'single', binding: 'right', mode: 'color', quad: null, split: null }, collect);
    expect(s.outs.map((o) => o.key)).toEqual(['S']);
    expect(s.split).toBeNull();
  }, 60000);
});

describe('紙の無い画像', () => {
  for (const [name, v] of [['真っ黒', 0], ['真っ白', 255]] as const) {
    it(name + 'でも落ちず noquad', async () => {
      const w = 600, h = 800;
      const rgba = new Uint8ClampedArray(w * h * 4).fill(v);
      for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
      const r = await runPipeline(cv, { rgba, width: w, height: h }, { layout: 'spread', binding: 'right', mode: 'bw', quad: null, split: null }, collect);
      expect(r.warn).toContain('noquad');
      expect(r.outs.length).toBe(2);
    }, 60000);
  }
});

describe('白黒', () => {
  it('細い線が残り、背景にごま塩が出ない', async () => {
    const f = renderFlat(3);
    const r = await runPipeline(cv, { rgba: f.rgba, width: f.W, height: f.H }, { layout: 'single', binding: 'right', mode: 'bw', quad: fullQuad(f.W, f.H), split: null }, collect);
    const o = r.outs[0];
    const ix = Math.round(0.01 * f.W), iy = Math.round(0.01 * f.H);
    const at = (x: number, y: number) => o.rgba[(y * o.w + x) * 4];
    let hit = 0, tot = 0;
    for (const l of f.paper.hlines) {
      for (let u = l.u0 + 10; u < l.u1 - 10; u += 3) {
        tot++;
        const x = u - ix, y = l.v - iy;
        let dark = false;
        for (let dy = -2; dy <= 2; dy++) if (at(x, y + dy) === 0) dark = true;
        if (dark) hit++;
      }
    }
    expect(hit / tot).toBeGreaterThan(0.9);
    const b = f.paper.blank;
    let black = 0, n = 0;
    for (let y = b.v0 - iy + 4; y < b.v1 - iy - 4; y++) for (let x = b.u0 - ix; x < b.u1 - ix; x++) { n++; if (at(x, y) === 0) black++; }
    expect(black / n).toBeLessThan(0.005);
    console.log('細線', (hit / tot).toFixed(3), '余白の黒', (black / n).toFixed(5), 'ms', JSON.stringify(r.ms));
  }, 60000);
});
