// 整える処理のワーカー。OpenCV はここで初めて読み込む（1回だけ。本体は Cache API に残るので2回目からは通信しない）。
/* eslint-disable @typescript-eslint/no-explicit-any */
import { runPipeline } from './pipeline';
import { evalOpenCV, fetchOpenCVText } from './cvLoad';
import type { Binding, ColorMode, Layout } from '../types';
import type { OutKey, Quad } from '../core/geometry';

export interface ProcRequest {
  id: number;
  blob: Blob;
  cvUrl: string;
  layout: Layout;
  binding: Binding;
  mode: ColorMode;
  quad: Quad | null;
  split: number | null;
  bwFormat: 'png' | 'jpeg';
}
export interface ProcOut { key: OutKey; w: number; h: number; ext: 'jpg' | 'png'; blob: Blob; thumb: Blob }
export type ProcReply =
  | { id: number; type: 'done'; srcW: number; srcH: number; quad: Quad; detected: Quad | null; quadAuto: boolean; split: number | null; detectedSplit: number | null; splitAuto: boolean; warn: ('noquad' | 'nosplit')[]; outs: ProcOut[]; ms: Record<string, number> }
  | { id: number; type: 'error'; stage: 'cv' | 'image' | 'process'; message: string };

const ctx = self as unknown as { postMessage(m: ProcReply): void; onmessage: ((e: MessageEvent<ProcRequest>) => void) | null };

let cvP: Promise<any> | null = null;
function loadCv(url: string): Promise<any> {
  return (cvP ??= (async () => {
    const { text, save } = await fetchOpenCVText(url);
    const cv = await evalOpenCV(text);
    await save();
    return cv;
  })().catch((e) => { cvP = null; throw e; }));
}

const round1 = (n: number) => Math.round(n * 10) / 10;

async function handle(q: ProcRequest) {
  const ms: Record<string, number> = {};
  let t = performance.now();
  let cv: any;
  try {
    cv = await loadCv(q.cvUrl);
  } catch (e) {
    ctx.postMessage({ id: q.id, type: 'error', stage: 'cv', message: e instanceof Error ? e.message : String(e) });
    return;
  }
  ms['OpenCV読み込み'] = round1(performance.now() - t);

  let bmp: ImageBitmap;
  let rgba: Uint8ClampedArray;
  let srcW: number, srcH: number;
  try {
    t = performance.now();
    bmp = await createImageBitmap(q.blob);
    srcW = bmp.width; srcH = bmp.height;
    const c = new OffscreenCanvas(srcW, srcH);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    bmp.close();
    rgba = g.getImageData(0, 0, srcW, srcH).data;
    ms['画像の読み出し'] = round1(performance.now() - t);
  } catch (e) {
    ctx.postMessage({ id: q.id, type: 'error', stage: 'image', message: '写真を読めませんでした: ' + (e instanceof Error ? e.message : String(e)) });
    return;
  }

  let encMs = 0;
  try {
    const res = await runPipeline<ProcOut>(cv, { rgba, width: srcW, height: srcH }, { layout: q.layout, binding: q.binding, mode: q.mode, quad: q.quad, split: q.split }, async (o) => {
      const t0 = performance.now();
      const c = new OffscreenCanvas(o.w, o.h);
      c.getContext('2d')!.putImageData(new ImageData(o.rgba as Uint8ClampedArray<ArrayBuffer>, o.w, o.h), 0, 0);
      const png = o.mode === 'bw' && q.bwFormat === 'png';
      const blob = await c.convertToBlob(png ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.9 });
      const k = Math.min(1, 400 / Math.max(o.w, o.h));
      const tc = new OffscreenCanvas(Math.max(1, Math.round(o.w * k)), Math.max(1, Math.round(o.h * k)));
      const tg = tc.getContext('2d')!;
      tg.imageSmoothingQuality = 'high';
      tg.drawImage(c, 0, 0, tc.width, tc.height);
      const thumb = await tc.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      encMs += performance.now() - t0;
      return { key: o.key, w: o.w, h: o.h, ext: png ? 'png' : 'jpg', blob, thumb } as ProcOut;
    });
    ms['画像の書き出し'] = round1(encMs);
    ctx.postMessage({ id: q.id, type: 'done', srcW, srcH, quad: res.quad, detected: res.detected, quadAuto: res.quadAuto, split: res.split, detectedSplit: res.detectedSplit, splitAuto: res.splitAuto, warn: res.warn, outs: res.outs, ms: { ...ms, ...res.ms } });
  } catch (e) {
    ctx.postMessage({ id: q.id, type: 'error', stage: 'process', message: e instanceof Error ? e.message : String(e) });
  }
}

ctx.onmessage = (e) => { void handle(e.data); };
