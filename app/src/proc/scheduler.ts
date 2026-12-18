// 整える処理の順番待ち。1枚ずつ、撮影画面以外で、ワーカーに任せる。本を開いた時は「未処理・処理中」のページを続きから。
import { activePages, bookMode, getBook, procThumbName, readOrig, removeProcFiles, updatePage, writeProcFile } from '../storage';
import type { Book, PageProc, PageRec } from '../types';
import type { ProcReply, ProcRequest } from './procWorker';

export interface ProcState {
  working: string | null; // 処理中のページID
  cvError: string | null; // OpenCV を読めなかった理由
  paused: boolean;
}

const params = new URLSearchParams(location.search);
const cvUrl = () => new URL(params.get('cvfail') === '1' ? './vendor/opencv-missing.js' : './vendor/opencv.js', document.baseURI).href;
const bwFormat = (): 'png' | 'jpeg' => (params.get('bwfmt') === 'jpeg' ? 'jpeg' : 'png');
export const procDisabled = () => params.get('noproc') === '1';

let state: ProcState = { working: null, cvError: null, paused: false };
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
const set = (p: Partial<ProcState>) => { state = { ...state, ...p }; notify(); };
export const procState = () => state;
export function onProc(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; }

let worker: Worker | null = null;
let seq = 0;
let bookId: string | null = null;
let priority: string | null = null;
let running = false;
let again = false;
let pendingJob: { id: number; resolve(r: ProcReply): void; reject(e: Error): void } | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./procWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<ProcReply>) => {
    if (pendingJob && pendingJob.id === e.data.id) { const j = pendingJob; pendingJob = null; j.resolve(e.data); }
  };
  w.onerror = (e) => {
    if (pendingJob) { const j = pendingJob; pendingJob = null; j.reject(new Error(e.message || 'ワーカーが止まりました')); }
    killWorker();
  };
  worker = w;
  return w;
}
function killWorker() { worker?.terminate(); worker = null; }

class Aborted extends Error {}

function runJob(req: Omit<ProcRequest, 'id' | 'cvUrl' | 'bwFormat'>): Promise<ProcReply> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pendingJob = { id, resolve, reject };
    getWorker().postMessage({ ...req, id, cvUrl: cvUrl(), bwFormat: bwFormat() } satisfies ProcRequest);
  });
}

/** 撮影画面に入る：処理中のものは止める（失敗にはしない。あとで続きからやる） */
export function pauseProc() {
  set({ paused: true });
  if (pendingJob) { const j = pendingJob; pendingJob = null; j.reject(new Aborted('paused')); }
  killWorker();
}
export function resumeProc(forBook?: string) {
  if (forBook) bookId = forBook;
  set({ paused: false });
  void loop();
}
/** 本を開いた・ページを変えた時に呼ぶ。未処理のページを順に処理する */
export function kickProc(forBook: string, first?: string) {
  bookId = forBook;
  if (first) priority = first;
  void loop();
}
export function retryCv() {
  set({ cvError: null });
  void loop();
}

const needsWork = (p: PageRec) => !p.trashed && (!p.proc || p.proc.status === 'pending');
const pickNext = (b: Book): PageRec | null => {
  const pages = activePages(b).filter(needsWork);
  return pages.find((p) => p.id === priority) ?? pages[0] ?? null;
};

async function loop() {
  if (running) { again = true; return; }
  if (procDisabled()) return;
  running = true;
  try {
    while (!state.paused && !state.cvError && bookId) {
      const b = await getBook(bookId).catch(() => null);
      if (!b) break;
      const next = pickNext(b);
      if (!next) break;
      if (priority === next.id) priority = null;
      await processPage(b, next);
      notify();
    }
  } finally {
    running = false;
    set({ working: null });
    if (again) { again = false; void loop(); }
  }
}

async function processPage(b: Book, page: PageRec) {
  const pr0 = page.proc;
  const req = pr0?.req ?? 0;
  const mode = pr0?.mode ?? bookMode(b);
  const base = { layout: page.layout, binding: page.binding, mode };
  set({ working: page.id });
  const failed = async (message: string) => {
    await updatePage(b.id, page.id, (p) => {
      if (p.proc && (p.proc.req ?? 0) !== req) return;
      const pr = (p.proc ??= { v: 0, status: 'pending', quad: null, quadAuto: true, split: null, splitAuto: true, mode, outs: [], warn: [], req });
      pr.status = 'failed';
      pr.error = message;
    });
  };
  let reply: ProcReply;
  try {
    const orig = await readOrig(b.id, page.id);
    reply = await runJob({ ...base, blob: orig, quad: pr0 && !pr0.quadAuto ? (pr0.quad as ProcRequest['quad']) : null, split: pr0 && !pr0.splitAuto ? pr0.split : null });
  } catch (e) {
    if (e instanceof Aborted) return;
    await failed('整える処理が止まりました: ' + (e instanceof Error ? e.message : String(e)));
    return;
  }
  if (reply.type === 'error') {
    if (reply.stage === 'cv') { set({ cvError: reply.message }); return; }
    await failed(reply.message);
    return;
  }
  const v = (pr0?.v ?? 0) + 1;
  const t0 = performance.now();
  const names: string[] = [];
  const outs: PageProc['outs'] = [];
  try {
    for (const o of reply.outs) {
      const file = `${page.id}-${o.key}-${v}.${o.ext}`;
      await writeProcFile(b.id, file, o.blob); // 本体 → 縮小版 → 台帳、の順（台帳に載るのはファイルが揃ってから）
      names.push(file);
      await writeProcFile(b.id, procThumbName(file), o.thumb);
      names.push(procThumbName(file));
      outs.push({ key: o.key, w: o.w, h: o.h, bytes: o.blob.size, file });
    }
  } catch (e) {
    await removeProcFiles(b.id, names);
    await failed('保存できませんでした: ' + (e instanceof Error ? e.message : String(e)));
    return;
  }
  const ms = { ...reply.ms, 'ファイル保存': Math.round((performance.now() - t0) * 10) / 10 };
  const old = await updatePage(b.id, page.id, (p) => {
    if (p.proc && (p.proc.req ?? 0) !== req) return null; // 処理中に新しい依頼が来た：この結果は捨てる
    const prev = p.proc?.outs.flatMap((o) => [o.file, procThumbName(o.file)]) ?? [];
    p.proc = {
      v, status: 'done', req,
      quad: reply.quad, quadAuto: reply.quadAuto, quad0: reply.detected ?? p.proc?.quad0 ?? null,
      split: reply.split, splitAuto: reply.splitAuto, split0: reply.detectedSplit ?? p.proc?.split0 ?? null,
      mode, outs, warn: reply.warn, ms,
    };
    return prev;
  }).catch(() => null);
  // 台帳に載せられなかった（ページが無い・依頼が変わった）ときは、書いたファイルのほうを消す。載せたときは古い方を消す
  await removeProcFiles(b.id, old === null || old === undefined ? names : old);
}
