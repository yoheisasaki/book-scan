// OpenCV.js の本体テキストを評価して cv を返す。ワーカー（モジュール型で importScripts が無い）でも node でも同じ方法。
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function evalOpenCV(text: string, nodeEnv?: { require: unknown; dirname: string; filename: string }): Promise<any> {
  const mod: { exports: any } = { exports: {} };
  // UMD の「CommonJS」の枝に入れて module.exports から受け取る
  new Function('module', 'exports', 'require', '__dirname', '__filename', text)(mod, mod.exports, nodeEnv?.require, nodeEnv?.dirname, nodeEnv?.filename);
  let c = mod.exports;
  if (typeof c?.then === 'function') {
    c = await new Promise((res, rej) => { c.then((m: any) => { try { delete m.then; } catch { /* 無視 */ } res(m); }, rej); });
  } else if (c && !c.Mat) {
    await new Promise<void>((res) => { c.onRuntimeInitialized = () => res(); });
  }
  if (!c?.Mat) throw new Error('OpenCV の初期化に失敗しました（Mat が見つかりません）');
  return c;
}

const CACHE = 'bookscan-cv-v1';

/**
 * OpenCV.js を Cache API から読む。無ければ通信する（2回目からは通信なし）。
 * 変な応答（HTML など）を残さないよう、動くと確かめてから save() で保存する。
 */
export async function fetchOpenCVText(url: string): Promise<{ text: string; fromCache: boolean; save(): Promise<void> }> {
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE).catch(() => null) : null;
  const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
  if (hit) return { text: await hit.text(), fromCache: true, save: async () => undefined };
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OpenCV を取得できません（${res.status}）`);
  const copy = res.clone();
  const text = await res.text();
  return { text, fromCache: false, save: async () => { if (cache) await cache.put(url, copy).catch(() => undefined); } };
}
