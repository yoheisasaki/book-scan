// 合成画像（本物の本・教材は使わない）：暗い机の上に、台形にゆがんだ見開きの紙。
// 綴じ目の影・片側の影のグラデーション・本文の線・1〜2px の薄い灰色の細線の図つき。偽カメラとテストで使う。
import type { Pt, Quad } from '../core/geometry';

export const PW = 1200; // 紙（見開き）の大きさ（紙の座標）
export const PH = 840;
export const GUTTER = 0.54; // 綴じ目の位置（わざと真ん中からずらす）

function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

export interface HLine { v: number; u0: number; u1: number }
export interface Paper {
  rgb: Uint8Array; // PW*PH*3
  hlines: HLine[]; // 1px の薄い横線（細線テスト用。紙の座標）
  blank: { u0: number; v0: number; u1: number; v1: number }; // 何も描かない余白
  figure: { u0: number; v0: number; u1: number; v1: number };
}

/** 紙を描く。shadow=false なら影なし */
export function renderPaper(page: number, shadow = true): Paper {
  const rgb = new Uint8Array(PW * PH * 3);
  const r = rng(page * 7919 + 13);
  for (let i = 0; i < PW * PH; i++) { rgb[i * 3] = 246; rgb[i * 3 + 1] = 242; rgb[i * 3 + 2] = 232; }
  const px = (x: number, y: number, v: number) => {
    if (x < 0 || y < 0 || x >= PW || y >= PH) return;
    const o = (y * PW + x) * 3;
    rgb[o] = v; rgb[o + 1] = v; rgb[o + 2] = v;
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(PH, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(PW, Math.ceil(x1)); x++) px(x, y, v);
  };
  const g = Math.round(PW * GUTTER);
  const pages: [number, number][] = [[50, g - 40], [g + 40, PW - 50]];
  // 本文（太さ 6px のかたまりの行）と見出し
  for (const [x0, x1] of pages) {
    rect(x0, 90, x0 + 60 + Math.floor(r() * 120), 120, 25);
    for (let y = 150; y < PH - 60; y += 22) {
      let x = x0;
      while (x < x1 - 20) {
        const w = 14 + Math.floor(r() * 50);
        rect(x, y, Math.min(x + w, x1), y + 6, 30);
        x += w + 8;
      }
    }
  }
  // 左ページのさし絵（ページごとに位置が変わる。偽カメラで「別のページ」と見分けられる大きさ）
  { const bx = 60 + (page % 2) * 290; rect(bx, 160, bx + 250, 440, 70); }
  // 右ページの図：1px の薄い灰色の格子、2px の円と外枠、1px の斜め線
  const fig = { u0: g + 90, v0: 470, u1: g + 330, v1: 690 };
  rect(fig.u0, fig.v0, fig.u1, fig.v1, 246 as number); // 図の下の文字を消す
  const hlines: HLine[] = [];
  for (let v = fig.v0 + 20; v < fig.v1 - 10; v += 20) { rect(fig.u0 + 4, v, fig.u1 - 4, v + 1, 170); hlines.push({ v, u0: fig.u0 + 4, u1: fig.u1 - 4 }); }
  for (let u = fig.u0 + 20; u < fig.u1 - 10; u += 20) rect(u, fig.v0 + 4, u + 1, fig.v1 - 4, 170);
  rect(fig.u0, fig.v0, fig.u1, fig.v0 + 2, 60); rect(fig.u0, fig.v1 - 2, fig.u1, fig.v1, 60);
  rect(fig.u0, fig.v0, fig.u0 + 2, fig.v1, 60); rect(fig.u1 - 2, fig.v0, fig.u1, fig.v1, 60);
  const cx = (fig.u0 + fig.u1) / 2, cy = (fig.v0 + fig.v1) / 2;
  for (let y = Math.floor(cy - 80); y <= cy + 80; y++) for (let x = Math.floor(cx - 80); x <= cx + 80; x++) { const d = Math.hypot(x - cx, y - cy); if (d >= 68 && d < 70) px(x, y, 140); }
  for (let t = 0; t < 200; t++) px(Math.round(fig.u0 + 6 + t), Math.round(fig.v0 + 6 + t * 0.95), 175);
  // 余白（上の帯）：何も描かない
  const blank = { u0: 120, v0: 14, u1: PW - 120, v1: 64 };
  // 影：綴じ目の谷 ＋ 右へ向かう明るさの傾き ＋ 紙のざらつき
  if (shadow) {
    const sig = PW * 0.03;
    for (let y = 0; y < PH; y++) {
      for (let x = 0; x < PW; x++) {
        const f = (1 - 0.4 * Math.exp(-(((x - g) / sig) ** 2))) * (1 - 0.18 * (x / PW)) * (1 - 0.08 * (y / PH));
        const o = (y * PW + x) * 3;
        const n = (r() - 0.5) * 5;
        rgb[o] = Math.max(0, Math.min(255, rgb[o] * f + n));
        rgb[o + 1] = Math.max(0, Math.min(255, rgb[o + 1] * f + n));
        rgb[o + 2] = Math.max(0, Math.min(255, rgb[o + 2] * f + n));
      }
    }
  }
  return { rgb, hlines, blank, figure: fig };
}

/** 4点の対応から射影変換（3x3）を求める。from[i] → to[i] */
export function homography(from: Pt[], to: Pt[]): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return [...h, 1];
}

export interface SceneTruth { quad: Quad; split: number; paper: { PW: number; PH: number }; blank: Paper['blank']; hlines: HLine[]; figure: Paper['figure'] }
export interface Scene { W: number; H: number; rgba: Uint8ClampedArray; truth: SceneTruth }

const QUAD_FRAC: [number, number][] = [[0.07, 0.22], [0.95, 0.17], [0.91, 0.76], [0.04, 0.71]];

/** 机の上の見開き（撮影画像）。W×H の RGBA を返す */
export function renderSpreadScene(W: number, H: number, page: number): Scene {
  const paper = renderPaper(page);
  const quad = QUAD_FRAC.map(([a, b]) => [a * W, b * H] as Pt) as Quad;
  const inv = homography(quad, [[0, 0], [PW, 0], [PW, PH], [0, PH]]);
  const rgba = new Uint8ClampedArray(W * H * 4);
  const r = rng(page * 31 + 7);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = inv[6] * x + inv[7] * y + 1;
      const u = (inv[0] * x + inv[1] * y + inv[2]) / d;
      const v = (inv[3] * x + inv[4] * y + inv[5]) / d;
      const o = (y * W + x) * 4;
      if (u >= 0 && v >= 0 && u < PW - 1 && v < PH - 1) {
        const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
        const i00 = (v0 * PW + u0) * 3, i10 = i00 + 3, i01 = i00 + PW * 3, i11 = i01 + 3;
        for (let c = 0; c < 3; c++) {
          rgba[o + c] = (paper.rgb[i00 + c] * (1 - fu) + paper.rgb[i10 + c] * fu) * (1 - fv) + (paper.rgb[i01 + c] * (1 - fu) + paper.rgb[i11 + c] * fu) * fv;
        }
      } else {
        const n = (r() - 0.5) * 6;
        rgba[o] = 58 + n; rgba[o + 1] = 54 + n; rgba[o + 2] = 48 + n;
      }
      rgba[o + 3] = 255;
    }
  }
  return { W, H, rgba, truth: { quad, split: GUTTER, paper: { PW, PH }, blank: paper.blank, hlines: paper.hlines, figure: paper.figure } };
}

/** 平らな1ページ分（見開きの紙そのまま。台形補正なしの細線テスト用） */
export function renderFlat(page: number): { W: number; H: number; rgba: Uint8ClampedArray; paper: Paper } {
  const paper = renderPaper(page);
  const rgba = new Uint8ClampedArray(PW * PH * 4);
  for (let i = 0; i < PW * PH; i++) { rgba[i * 4] = paper.rgb[i * 3]; rgba[i * 4 + 1] = paper.rgb[i * 3 + 1]; rgba[i * 4 + 2] = paper.rgb[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
  return { W: PW, H: PH, rgba, paper };
}
