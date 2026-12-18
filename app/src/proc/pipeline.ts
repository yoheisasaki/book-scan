// 整える処理の本体：輪郭 → 台形補正 → 見開き分割 → 影・背景の除去 → 色。
// OpenCV（cv）と、画像のRGBA配列だけを受け取る。ワーカーでも node のテストでも同じものを使う。
// Mat は必ず Bag に入れて最後に delete する。
/* eslint-disable @typescript-eslint/no-explicit-any */
import { findSplit, fullQuad, insetPx, isWholeFrame, orderQuad, outputOrder, outputSize, stretchRange, type OutKey, type Pt, type Quad } from '../core/geometry';
import type { Binding, ColorMode, Layout } from '../types';

export interface PipelineInput { rgba: Uint8ClampedArray; width: number; height: number }
export interface PipelineOpts {
  layout: Layout;
  binding: Binding;
  mode: ColorMode;
  quad: Quad | null; // 手で決めた4隅（原本座標）。null なら自動
  split: number | null; // 手で決めた分割位置。null なら自動
}
export interface RawOut { key: OutKey; w: number; h: number; rgba: Uint8ClampedArray; mode: ColorMode }
export interface PipelineResult<T> {
  quad: Quad;
  detected: Quad | null; // 自動で見つけた4隅（手で決めた時は null）
  quadAuto: boolean;
  split: number | null;
  detectedSplit: number | null;
  splitAuto: boolean;
  warn: ('noquad' | 'nosplit')[];
  outs: T[];
  ms: Record<string, number>;
}

class Bag {
  private list: any[] = [];
  add<M extends { delete(): void }>(m: M): M { this.list.push(m); return m; }
  free() { for (const m of this.list) { try { m.delete(); } catch { /* 済み */ } } this.list = []; }
}
const now = () => performance.now();
const odd = (n: number) => { const k = Math.max(3, Math.round(n)); return k % 2 ? k : k + 1; };

/** 紙の輪郭（4隅、入力画像の座標）を探す。見つからなければ null */
export function detectQuad(cv: any, src: any, w: number, h: number): Quad | null {
  const bag = new Bag();
  try {
    const s = Math.min(1, 1000 / Math.max(w, h));
    const sw = Math.max(8, Math.round(w * s));
    const sh = Math.max(8, Math.round(h * s));
    const small = bag.add(new cv.Mat());
    cv.resize(src, small, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    const gray = bag.add(new cv.Mat());
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    const blur = bag.add(new cv.Mat());
    cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);

    const hist = new Array<number>(256).fill(0);
    for (let i = 0; i < blur.data.length; i++) hist[blur.data[i]]++;
    let acc = 0;
    let med = 0;
    for (; med < 255; med++) { acc += hist[med]; if (acc >= blur.data.length / 2) break; }

    const kernel = bag.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    const pick = (bin: any): Quad | null => {
      const contours = bag.add(new cv.MatVector());
      const hier = bag.add(new cv.Mat());
      cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      let best: Quad | null = null;
      let bestArea = 0;
      const minArea = sw * sh * 0.2;
      for (let i = 0; i < contours.size(); i++) {
        const cnt = contours.get(i);
        const hull = new cv.Mat();
        try {
          if (cv.contourArea(cnt) < minArea) continue;
          cv.convexHull(cnt, hull, false, true);
          const area = cv.contourArea(hull);
          if (area < minArea || area <= bestArea) continue;
          const peri = cv.arcLength(hull, true);
          for (const eps of [0.02, 0.03, 0.04, 0.06]) {
            const ap = new cv.Mat();
            try {
              cv.approxPolyDP(hull, ap, eps * peri, true);
              if (ap.rows === 4) {
                const pts: Pt[] = [];
                for (let k = 0; k < 4; k++) pts.push([ap.data32S[k * 2] / s, ap.data32S[k * 2 + 1] / s]);
                best = orderQuad(pts);
                bestArea = area;
                break;
              }
            } finally { ap.delete(); }
          }
        } finally { cnt.delete(); hull.delete(); }
      }
      return best && !isWholeFrame(best, w, h) ? best : null;
    };

    // 1) 輪郭線（Canny）から
    const edges = bag.add(new cv.Mat());
    cv.Canny(blur, edges, Math.max(10, 0.66 * med), Math.min(250, Math.max(40, 1.33 * med)));
    const dil = bag.add(new cv.Mat());
    cv.dilate(edges, dil, kernel, new cv.Point(-1, -1), 2);
    const q1 = pick(dil);
    if (q1) return q1;

    // 2) 背景と紙の明るさの差（大津の二値化）から
    const bin = bag.add(new cv.Mat());
    const t = cv.threshold(blur, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    let n0 = 0, n1 = 0, s0 = 0, s1 = 0;
    for (let i = 0; i < 256; i++) { if (i <= t) { n0 += hist[i]; s0 += hist[i] * i; } else { n1 += hist[i]; s1 += hist[i] * i; } }
    if (n0 === 0 || n1 === 0 || s1 / n1 - s0 / n0 < 30) return null; // 紙と背景の差が無い（真っ黒・真っ白など）
    const closed = bag.add(new cv.Mat());
    cv.morphologyEx(bin, closed, cv.MORPH_CLOSE, bag.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9))));
    return pick(closed);
  } finally { bag.free(); }
}

/** 綴じ目探し用：列ごとの明るさ。文字に左右されないよう、各列の明るい方の半分の平均を取る */
function columnProfile(gray: any): Float64Array {
  const w = gray.cols, h = gray.rows, d = gray.data;
  const y0 = Math.floor(h * 0.1), y1 = Math.ceil(h * 0.9);
  const col = new Float64Array(w);
  const buf = new Uint8Array(y1 - y0);
  for (let x = 0; x < w; x++) {
    for (let y = y0; y < y1; y++) buf[y - y0] = d[y * w + x];
    buf.sort();
    let sum = 0;
    const from = buf.length >> 1;
    for (let i = from; i < buf.length; i++) sum += buf[i];
    col[x] = sum / (buf.length - from);
  }
  return col;
}

export async function runPipeline<T>(cv: any, input: PipelineInput, o: PipelineOpts, emit: (r: RawOut) => Promise<T>): Promise<PipelineResult<T>> {
  const bag = new Bag();
  const ms: Record<string, number> = {};
  const lap = (k: string, t0: number) => { ms[k] = Math.round((now() - t0) * 10) / 10; };
  const warn: ('noquad' | 'nosplit')[] = [];
  try {
    const { width: w, height: h } = input;
    let t = now();
    const src = bag.add(new cv.Mat(h, w, cv.CV_8UC4));
    src.data.set(input.rgba);
    lap('取り込み', t);

    // 1) 輪郭
    t = now();
    let quad: Quad;
    let detected: Quad | null = null;
    const quadAuto = !o.quad;
    if (o.quad) quad = o.quad;
    else {
      detected = detectQuad(cv, src, w, h);
      if (detected) quad = detected;
      else { quad = fullQuad(w, h); warn.push('noquad'); }
    }
    lap('輪郭', t);

    // 2) 台形補正（原本の解像度。長辺 4000px まで。縁を 1% 内側に切る）
    t = now();
    const size = outputSize(quad, 4000);
    const ix = insetPx(size.w), iy = insetPx(size.h);
    const cw = size.w - 2 * ix, ch = size.h - 2 * iy;
    const sp = bag.add(cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap((p) => [p[0], p[1]])));
    const dp = bag.add(cv.matFromArray(4, 1, cv.CV_32FC2, [-ix, -iy, cw - 1 + ix, -iy, cw - 1 + ix, ch - 1 + iy, -ix, ch - 1 + iy]));
    const M = bag.add(cv.getPerspectiveTransform(sp, dp));
    const warped = bag.add(new cv.Mat());
    cv.warpPerspective(src, warped, M, new cv.Size(cw, ch), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    src.delete();
    const rgb = bag.add(new cv.Mat());
    cv.cvtColor(warped, rgb, cv.COLOR_RGBA2RGB);
    warped.delete();
    lap('台形補正', t);

    // 3) 見開きの分割位置
    t = now();
    const k = Math.min(1, 500 / Math.max(cw, ch));
    const sw = Math.max(8, Math.round(cw * k)), sh = Math.max(8, Math.round(ch * k));
    const small = bag.add(new cv.Mat());
    cv.resize(rgb, small, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    let split: number | null = null;
    let detectedSplit: number | null = null;
    const splitAuto = o.split === null;
    if (o.layout === 'spread') {
      if (o.split !== null) split = Math.min(0.95, Math.max(0.05, o.split));
      else {
        const sg = bag.add(new cv.Mat());
        cv.cvtColor(small, sg, cv.COLOR_RGB2GRAY);
        const r = findSplit(columnProfile(sg));
        split = r.split;
        detectedSplit = r.split;
        if (!r.found) warn.push('nosplit');
      }
    }
    lap('分割位置', t);

    // 4) 影・背景の除去：文字を消した背景で割って紙を白に揃える → 黒側・白側の端を伸ばす
    t = now();
    const ks = odd(Math.max(7, Math.max(sw, sh) * 0.025));
    const closed = bag.add(new cv.Mat());
    cv.morphologyEx(small, closed, cv.MORPH_CLOSE, bag.add(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(ks, ks))));
    const bgS = bag.add(new cv.Mat());
    cv.medianBlur(closed, bgS, odd(ks * 0.8));
    cv.GaussianBlur(bgS, bgS, new cv.Size(odd(ks * 0.6), odd(ks * 0.6)), 0);
    // 深い影でない大きな暗い部分（見出し・黒い塗り）まで消えないよう、背景の下限を紙の明るさの 55% に置く
    for (let c = 0; c < 3; c++) {
      const hist = new Array<number>(256).fill(0);
      for (let i = c; i < bgS.data.length; i += 3) hist[bgS.data[i]]++;
      let acc = 0, p95 = 255;
      const total = bgS.data.length / 3;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.95) { p95 = v; break; } }
      const floor = Math.max(1, Math.round(p95 * 0.55));
      for (let i = c; i < bgS.data.length; i += 3) if (bgS.data[i] < floor) bgS.data[i] = floor;
    }
    const bg = bag.add(new cv.Mat());
    cv.resize(bgS, bg, new cv.Size(cw, ch), 0, 0, cv.INTER_LINEAR);
    const norm = bag.add(new cv.Mat());
    cv.divide(rgb, bg, norm, 255, -1);
    rgb.delete(); bg.delete();
    // 伸ばす範囲は縮小したグレーから決める
    const ns = bag.add(new cv.Mat());
    cv.resize(norm, ns, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    const ng = bag.add(new cv.Mat());
    cv.cvtColor(ns, ng, cv.COLOR_RGB2GRAY);
    const gh = new Array<number>(256).fill(0);
    for (let i = 0; i < ng.data.length; i++) gh[ng.data[i]]++;
    const { lo, hi } = stretchRange(gh);
    const alpha = 255 / (hi - lo);
    norm.convertTo(norm, -1, alpha, -lo * alpha);
    lap('影除去', t);

    // 5) 色
    t = now();
    let cur: any;
    if (o.mode === 'color') cur = norm;
    else {
      const gray = bag.add(new cv.Mat());
      cv.cvtColor(norm, gray, cv.COLOR_RGB2GRAY);
      norm.delete();
      if (o.mode === 'gray') cur = gray;
      else {
        // 白黒：局所しきい値（周りの平均より 12 暗ければ黒）。大きな暗い面は内側が白く抜けるので、はっきり暗い所は無条件で黒
        const bwA = bag.add(new cv.Mat());
        cv.adaptiveThreshold(gray, bwA, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, odd(Math.max(cw, ch) * 0.02), 12);
        const bwB = bag.add(new cv.Mat());
        cv.threshold(gray, bwB, 130, 255, cv.THRESH_BINARY);
        const bw = bag.add(new cv.Mat());
        cv.bitwise_and(bwA, bwB, bw);
        bwA.delete(); bwB.delete(); gray.delete();
        cur = bw;
      }
    }
    lap(o.mode === 'color' ? '色（カラー）' : o.mode === 'gray' ? '色（グレー）' : '色（白黒）', t);

    // 6) 左右に分けて出す（出力ページ順）
    const outs: T[] = [];
    const cols = (key: OutKey): [number, number] => {
      if (key === 'S') return [0, cw];
      const x = Math.min(cw - 1, Math.max(1, Math.round((split ?? 0.5) * cw)));
      return key === 'L' ? [0, x] : [x, cw - x];
    };
    for (const key of outputOrder(o.layout, o.binding)) {
      t = now();
      const [x0, wd] = cols(key);
      const roi = cur.roi(new cv.Rect(x0, 0, wd, ch));
      const rgba = new cv.Mat();
      try {
        cv.cvtColor(roi, rgba, cur.channels() === 3 ? cv.COLOR_RGB2RGBA : cv.COLOR_GRAY2RGBA);
        const copy = new Uint8ClampedArray(rgba.data);
        lap('取り出し' + key, t);
        t = now();
        outs.push(await emit({ key, w: wd, h: ch, rgba: copy, mode: o.mode }));
        lap('出力' + key, t);
      } finally { roi.delete(); rgba.delete(); }
    }
    return { quad, detected, quadAuto, split, detectedSplit, splitAuto, warn, outs, ms };
  } finally { bag.free(); }
}
