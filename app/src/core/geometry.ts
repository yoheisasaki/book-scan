// 整える処理の純粋な計算（OpenCV に依存しない）。単体テストできるようにここに集める。
import type { Binding, Layout } from '../types';

export type Pt = [number, number];
export type Quad = [Pt, Pt, Pt, Pt]; // 左上→右上→右下→左下

/** 4点を 左上→右上→右下→左下 に並べる（x+y が最小=左上、最大=右下、x−y が最大=右上、最小=左下） */
export function orderQuad(pts: Pt[]): Quad {
  const s = pts.map((p) => p[0] + p[1]);
  const d = pts.map((p) => p[0] - p[1]);
  const tl = pts[s.indexOf(Math.min(...s))];
  const br = pts[s.indexOf(Math.max(...s))];
  const tr = pts[d.indexOf(Math.max(...d))];
  const bl = pts[d.indexOf(Math.min(...d))];
  return [tl, tr, br, bl];
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** 向かい合う辺の長さの平均を出力サイズにする。長辺が maxLong を超えるなら縮める */
export function outputSize(q: Quad, maxLong = 4000): { w: number; h: number; scale: number } {
  const w0 = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h0 = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const scale = Math.min(1, maxLong / Math.max(w0, h0, 1));
  return { w: Math.max(2, Math.round(w0 * scale)), h: Math.max(2, Math.round(h0 * scale)), scale };
}

/** 出力する紙の順序（出力ページ順）。右開きは右ページが先、左開きは左ページが先、片面は S 1枚 */
export type OutKey = 'L' | 'R' | 'S';
export function outputOrder(layout: Layout, binding: Binding): OutKey[] {
  if (layout === 'single') return ['S'];
  return binding === 'right' ? ['R', 'L'] : ['L', 'R'];
}

/** 画面で左→右に並べるときの順（見開きは本物と同じ左ページ・右ページ） */
export function physicalOrder(layout: Layout): OutKey[] {
  return layout === 'single' ? ['S'] : ['L', 'R'];
}

export interface SplitResult { split: number; depth: number; found: boolean }

/**
 * 綴じ目の影を探す。profile は補正後の画像の列ごとの明るさ（文字を除いた背景のほうが良い）。
 * 幅の 35%〜65% の範囲で、平滑化した明るさがいちばん暗い谷を探す。
 * 谷の左右の山のうち低い方を基準に、どれだけ落ちているか（深さ）が minDepth 未満、または谷が範囲の端なら見つからない扱い（0.5）。
 */
export function findSplit(profile: ArrayLike<number>, minDepth = 0.04): SplitResult {
  const n = profile.length;
  if (n < 20) return { split: 0.5, depth: 0, found: false };
  const win = Math.max(3, Math.round(n * 0.02));
  const sm = new Float64Array(n);
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + profile[i];
  const half = Math.floor(win / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    sm[i] = (pre[b] - pre[a]) / (b - a);
  }
  const lo = Math.floor(n * 0.35);
  const hi = Math.ceil(n * 0.65) - 1;
  let at = lo;
  for (let i = lo; i <= hi; i++) if (sm[i] < sm[at]) at = i;
  let left = 0;
  for (let i = lo; i <= at; i++) left = Math.max(left, sm[i]);
  let right = 0;
  for (let i = at; i <= hi; i++) right = Math.max(right, sm[i]);
  const ref = Math.min(left, right);
  const depth = ref > 0 ? (ref - sm[at]) / ref : 0;
  const edge = Math.max(2, Math.round(n * 0.01));
  const interior = at > lo + edge && at < hi - edge;
  if (!interior || depth < minDepth) return { split: 0.5, depth, found: false };
  return { split: (at + 0.5) / n, depth, found: true };
}

/** 4隅を中心に向けて縮める量ではなく、補正後の縁を切る量（1%）。長さ n に対する切る画素数 */
export const insetPx = (n: number, frac = 0.01) => Math.max(0, Math.round(n * frac));

/** 画像全体の4隅 */
export const fullQuad = (w: number, h: number): Quad => [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]];

/** ヒストグラム（256段）から、下から frac の位置の値 */
export function percentile(hist: ArrayLike<number>, frac: number): number {
  let total = 0;
  for (let i = 0; i < hist.length; i++) total += hist[i];
  const target = total * frac;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return hist.length - 1;
}

/** コントラストを伸ばす範囲。まばらな文字で黒側が白に寄りすぎないよう、黒点は 80 まで、白点は 200 以上に抑える */
export function stretchRange(hist: ArrayLike<number>): { lo: number; hi: number } {
  const lo = Math.min(percentile(hist, 0.01), 80);
  const hi = Math.max(percentile(hist, 0.99), 200);
  return { lo, hi: Math.max(hi, lo + 20) };
}

/** 出力ページ番号の表示（開始 start から count 枚）：「p.1–2」「p.3」 */
export const pageRangeLabel = (start: number, count: number) => (count <= 1 ? `p.${start}` : `p.${start}–${start + count - 1}`);

/** 4隅が画像の隅から tol（画像の辺に対する割合）以内にすべてあるか＝紙の輪郭ではなく画面全体 */
export function isWholeFrame(q: Quad, w: number, h: number, tol = 0.02): boolean {
  const f = fullQuad(w, h);
  return q.every((p, i) => Math.abs(p[0] - f[i][0]) <= w * tol && Math.abs(p[1] - f[i][1]) <= h * tol);
}
