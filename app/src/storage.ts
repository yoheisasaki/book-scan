// OPFS への保存。第2段階（輪郭検出・見開き分割）・第3段階（PDF）もこの API を使う。
//   books/<本ID>/orig/<ページID>.jpg, thumb/<ページID>.jpg, book.json
import type { Book, BookSettings, ColorMode, PageProc, PageRec } from './types';
import type { QualityMark } from './core/quality';
import { nextSlot, pickNewest, slotFile, type Slot } from './core/ledger';
import { makeThumb } from './imgutil';
import { isFake } from './camera';

export function unsupportedReason(): string | null {
  if (!('storage' in navigator) || typeof navigator.storage.getDirectory !== 'function') {
    return 'この端末のブラウザは、写真を保存する場所（OPFS）に対応していません。iOS 18.4 以上の Safari で開いてください。';
  }
  if (!window.isSecureContext) return 'https でひらいてください（安全な接続でないと、カメラも保存も使えません）。';
  return null;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

let rootP: Promise<FileSystemDirectoryHandle> | null = null;
const root = () => (rootP ??= navigator.storage.getDirectory());

async function dirAt(path: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  let d = await root();
  for (const p of path) d = await d.getDirectoryHandle(p, { create });
  return d;
}

// ---- ファイル書き込み（createWritable が無ければワーカー経由） ----
const WRITE_TIMEOUT_MS = 30000; // 原本は最大 約10MB。これで終わらなければ固まっているとみなす
type Fault = 'fail' | 'hang' | 'crash' | 'ledger';
/** テスト用（偽カメラのときだけ）：書き込みをわざと失敗させる */
const testFault = (): Fault | null => (isFake() ? ((window as unknown as { __writeFault?: Fault }).__writeFault ?? null) : null);
const writeTimeout = () => (isFake() ? Number((window as unknown as { __writeTimeoutMs?: number }).__writeTimeoutMs) || WRITE_TIMEOUT_MS : WRITE_TIMEOUT_MS);

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { ok: () => void; ng: (e: Error) => void }>();
/** ワーカーが落ちた・応答しない：待っている書き込みを全部失敗にし、次回は作り直す */
function resetWorker(reason: string) {
  const w = worker;
  worker = null;
  try { w?.terminate(); } catch { /* 済み */ }
  const ps = [...pending.values()];
  pending.clear();
  for (const p of ps) p.ng(new Error(reason));
}
function getWorker() {
  if (!worker) {
    const w = new Worker(new URL('./opfsWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.ok();
      else p.ng(new Error(e.data.error));
    };
    w.onerror = (e) => { if (worker === w) resetWorker('保存用の処理が止まりました' + (e.message ? '（' + e.message + '）' : '')); };
    w.onmessageerror = () => { if (worker === w) resetWorker('保存用の処理から読めない返事が来ました'); };
    worker = w;
  }
  return worker;
}
export const writerMode = (): 'writable' | 'worker' => {
  const forced = new URLSearchParams(location.search).get('writer') === 'worker';
  return !forced && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype ? 'writable' : 'worker';
};

async function writeFile(path: string[], data: Blob): Promise<void> {
  const fault = testFault();
  const name = path[path.length - 1];
  const faultHere = fault === 'ledger' ? name.startsWith('book.') : fault !== null && name.endsWith('.jpg') && path.includes('orig');
  if (faultHere && (fault === 'fail' || fault === 'ledger' || writerMode() === 'writable')) throw new Error('テスト用の保存失敗');
  if (writerMode() === 'writable') {
    const d = await dirAt(path.slice(0, -1), true);
    const fh = await d.getFileHandle(path[path.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(data);
    await w.close();
    // 書いたあとにサイズを確かめる（部分書き込みを成功扱いにしない）
    const size = (await fh.getFile()).size;
    if (size !== data.size) throw new Error(`保存したサイズが合いません（${size} / ${data.size}）`);
    return;
  }
  await new Promise<void>((ok, ng) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      if (pending.has(id)) resetWorker('保存に時間がかかりすぎました');
    }, writeTimeout());
    pending.set(id, { ok: () => { clearTimeout(timer); ok(); }, ng: (e) => { clearTimeout(timer); ng(e); } });
    try {
      getWorker().postMessage({ id, path, data, fault: faultHere ? fault : undefined });
    } catch (e) {
      pending.delete(id);
      clearTimeout(timer);
      resetWorker('保存用の処理に渡せません');
      ng(e as Error);
    }
  });
}

async function readFile(path: string[]): Promise<File> {
  const d = await dirAt(path.slice(0, -1), false);
  return (await d.getFileHandle(path[path.length - 1])).getFile();
}

async function removeFile(path: string[]) {
  try {
    const d = await dirAt(path.slice(0, -1), false);
    await d.removeEntry(path[path.length - 1]);
  } catch (e) {
    if ((e as DOMException).name !== 'NotFoundError') throw e;
  }
}

// ---- 容量・永続化 ----
export async function requestPersist(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (!navigator.storage?.persist) return 'unsupported';
  try {
    return (await navigator.storage.persist()) ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}
let persistP: ReturnType<typeof requestPersist> | null = null;
export const persistOnce = () => (persistP ??= requestPersist());
export async function estimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

// ---- 本 ----
// 台帳は books/<id>/book.a.json と book.b.json を交互に書く（世代番号つき）。
const ledgerText = async (id: string, slot: Slot) => {
  try {
    return await (await readFile(['books', id, slotFile(slot)])).text();
  } catch {
    return null;
  }
};

const queues = new Map<string, Promise<unknown>>();
/** 本ごとの排他。Web Locks があれば別タブとも、無ければこのタブの中だけ直列にする */
function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(id) ?? Promise.resolve();
  const run = (): Promise<T> => (typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks.request('bookscan-' + id, fn) as Promise<T>) : fn());
  const next = prev.then(run, run);
  queues.set(id, next.catch(() => undefined));
  return next;
}

async function load(id: string): Promise<{ book: Book; slot: Slot }> {
  const r = pickNewest(await ledgerText(id, 'a'), await ledgerText(id, 'b'));
  if (r) return r;
  return rebuildLedger(id);
}

/** 台帳が両方読めない：orig/ に残っている原本から台帳を作り直し、全ページを「回収」扱いで登録する */
async function rebuildLedger(id: string): Promise<{ book: Book; slot: Slot }> {
  const pages = await recoverPages(id, new Set(), { kind: 'single', binding: 'right' });
  if (!pages.length) throw new Error('本のデータを読めません: ' + id);
  const first = Math.min(...pages.map((p) => p.takenAt));
  const book: Book = {
    id, title: '回収した本', createdAt: first, updatedAt: Date.now(),
    settings: { method: 'handheld', layout: 'single', binding: 'right', mode: 'gray' }, gen: 0, pages,
  };
  await persistBook(book, null);
  return { book, slot: 'a' };
}

/** JPEG として最後まで読めるか（終端マーカーがあり、寸法が取れる） */
async function inspectImage(file: File): Promise<{ ok: boolean; width: number; height: number }> {
  let ok = true;
  try {
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 2)).arrayBuffer());
    if (!(tail.length === 2 && tail[0] === 0xff && tail[1] === 0xd9)) ok = false;
  } catch { ok = false; }
  try {
    const bmp = await createImageBitmap(file);
    const r = { ok, width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  } catch {
    return { ok: false, width: 0, height: 0 };
  }
}

/** orig/ にあって known に無い原本を、古い順に PageRec にして返す（消さない・書き換えない） */
async function recoverPages(id: string, known: Set<string>, lay: { kind: PageRec['layout']; binding: PageRec['binding'] }): Promise<PageRec[]> {
  const orphans: { pid: string; file: File }[] = [];
  for (const pid of await origIds(id)) {
    if (known.has(pid)) continue;
    try {
      const file = await readFile(origPath(id, pid));
      if (file.size > 0) orphans.push({ pid, file });
    } catch { /* 読めないものは触らない */ }
  }
  orphans.sort((x, y) => x.file.lastModified - y.file.lastModified);
  const out: PageRec[] = [];
  for (const { pid, file } of orphans) {
    const im = await inspectImage(file);
    out.push({
      id: pid, takenAt: file.lastModified || Date.now(), width: im.width, height: im.height, bytes: file.size,
      layout: lay.kind, binding: lay.binding,
      mark: im.ok
        ? { kind: 'unknown', reason: '撮影が途中で止まったため、あとから回収した原本です' }
        : { kind: 'broken', reason: '回収した原本ですが、こわれているかもしれません（書きかけで止まった可能性）。原本は消していません' },
      sharp: null, trashed: false, recovered: true,
    });
  }
  return out;
}

/** 反対側のファイルに、世代を1つ進めて書く。途中で止まっても、いま読めている方は無傷 */
async function persistBook(book: Book, cur: Slot | null) {
  book.gen = (book.gen || 0) + 1;
  book.updatedAt = Date.now();
  await writeFile(['books', book.id, slotFile(nextSlot(cur))], new Blob([JSON.stringify(book)], { type: 'application/json' }));
}

/** 読んで → 変えて → 保存、を本ごとに排他で行う */
export function mutate<T>(id: string, fn: (b: Book) => T | Promise<T>): Promise<T> {
  return withLock(id, async () => {
    const { book, slot } = await load(id);
    const r = await fn(book);
    await persistBook(book, slot);
    return r;
  });
}

export const updateBookMeta = (id: string, fn: (b: Book) => void) => mutate(id, (b) => { fn(b); });

const origPath = (id: string, pid: string) => ['books', id, 'orig', pid + '.jpg'];
const thumbPath = (id: string, pid: string) => ['books', id, 'thumb', pid + '.jpg'];
const procPath = (id: string, name: string) => ['books', id, 'proc', name];

// ---- 補正結果（proc/）。原本は触らない。補正ファイルは原本から作り直せる ----
export const writeProcFile = (bookId: string, name: string, data: Blob) => writeFile(procPath(bookId, name), data);
export const readProcFile = (bookId: string, name: string): Promise<File> => readFile(procPath(bookId, name));
export const procThumbName = (file: string) => file.replace(/\.[a-z]+$/, '.t.jpg');
export async function removeProcFiles(bookId: string, names: string[]) {
  for (const n of names) await removeFile(procPath(bookId, n)).catch(() => undefined);
}
async function procNamesOf(bookId: string, pid: string): Promise<string[]> {
  let d: FileSystemDirectoryHandle;
  try { d = await dirAt(['books', bookId, 'proc'], false); } catch { return []; }
  const out: string[] = [];
  for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind === 'file' && name.startsWith(pid + '-')) out.push(name);
  }
  return out;
}

async function origIds(id: string): Promise<string[]> {
  let d: FileSystemDirectoryHandle;
  try {
    d = await dirAt(['books', id, 'orig'], false);
  } catch {
    return [];
  }
  const out: string[] = [];
  for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind === 'file' && name.endsWith('.jpg')) out.push(name.slice(0, -4));
  }
  return out;
}

/** ロックの中で：消す予定の原本を消し、台帳に無い原本を末尾に回収する */
async function settleLocked(id: string): Promise<Book> {
  const { book: b, slot } = await load(id);
  let changed = false;
  const pd = b.pendingDelete ?? [];
  if (pd.length) {
    const keep: string[] = [];
    for (const pid of pd) {
      if (b.pages.some((p) => p.id === pid)) continue;
      try {
        await removeFile(origPath(id, pid));
        await removeFile(thumbPath(id, pid));
        await removeProcFiles(id, await procNamesOf(id, pid));
      } catch {
        keep.push(pid); // 消せなかった分は次回また試す
      }
    }
    if (keep.length !== pd.length || keep.some((k, i) => k !== pd[i])) {
      b.pendingDelete = keep;
      changed = true;
    }
  }
  const known = new Set([...b.pages.map((p) => p.id), ...(b.pendingDelete ?? [])]);
  const rec = await recoverPages(id, known, { kind: b.settings.layout, binding: b.settings.binding });
  if (rec.length) { b.pages.push(...rec); changed = true; }
  if (changed) await persistBook(b, slot);
  return b;
}

export async function listBooks(): Promise<Book[]> {
  let d: FileSystemDirectoryHandle;
  try {
    d = await dirAt(['books'], false);
  } catch {
    return [];
  }
  const names: string[] = [];
  for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind === 'directory') names.push(name);
  }
  const out: Book[] = [];
  for (const name of names) {
    try {
      out.push(await openBook(name));
    } catch {
      /* 壊れたものは飛ばす */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 本を開く。消す予定の続き・台帳に無い原本の回収もここで行う */
export const openBook = (id: string) => withLock(id, () => settleLocked(id));
export const getBook = (id: string) => withLock(id, async () => (await load(id)).book);

/** 回収した旨の表示を消す */
export const clearRecoveredFlags = (bookId: string) =>
  mutate(bookId, (b) => { for (const p of b.pages) delete p.recovered; });

export async function createBook(title: string, settings: BookSettings): Promise<Book> {
  const book: Book = { id: uid(), title, createdAt: Date.now(), updatedAt: Date.now(), settings, gen: 0, pages: [] };
  await withLock(book.id, () => persistBook(book, null));
  return book;
}

export const activePages = (b: Book) => b.pages.filter((p) => !p.trashed);
export const trashedPages = (b: Book) => b.pages.filter((p) => p.trashed);

// ---- ページ ----
export interface NewPage {
  orig: Blob;
  thumb: Blob | null;
  width: number;
  height: number;
  layout: PageRec['layout'];
  binding: PageRec['binding'];
  mark: QualityMark | null;
  sharp: number | null;
}

export const UNKNOWN_MARK: QualityMark = { kind: 'unknown', reason: 'ぼけ・重複を判定できていません' };

/** テスト用：保存を遅らせる（偽カメラのときだけ使う） */
const testDelay = () => (!isFake() ? Promise.resolve() : new Promise((r) => setTimeout(r, Number((window as unknown as { __saveDelay?: number }).__saveDelay) || 0)));

/**
 * ページを足す。原本を書き切ってから台帳に載せる（同じ1回の台帳更新で確定）。
 * afterId を渡すとその後ろ、無ければ末尾。replaceId を渡すと、その後ろに入れて古い方をごみ箱へ（撮り直し）
 */
export class LedgerOnlyError extends Error {
  constructor(msg: string) { super(msg); this.name = 'LedgerOnlyError'; }
}

export async function addPage(bookId: string, np: NewPage, afterId?: string | null, replaceId?: string | null): Promise<PageRec> {
  const id = uid();
  let origSaved = false;
  try {
    return await addPageInner(bookId, id, np, afterId, replaceId, () => { origSaved = true; });
  } catch (e) {
    // 原本は書けたのに台帳の更新だけ失敗した：次に本を開いた時に末尾へ回収される
    if (origSaved) throw new LedgerOnlyError((e as Error).message || String(e));
    throw e;
  }
}

function addPageInner(bookId: string, id: string, np: NewPage, afterId: string | null | undefined, replaceId: string | null | undefined, onOrigSaved: () => void): Promise<PageRec> {
  return mutate(bookId, async (b) => {
    await testDelay();
    try {
      await writeFile(origPath(bookId, id), np.orig);
    } catch (e) {
      await removeFile(origPath(bookId, id)).catch(() => undefined);
      throw e;
    }
    onOrigSaved();
    if (np.thumb) await writeFile(thumbPath(bookId, id), np.thumb).catch(() => undefined); // サムネは無くても原本から作れる
    const rec: PageRec = {
      id,
      takenAt: Date.now(),
      width: np.width,
      height: np.height,
      bytes: np.orig.size,
      layout: np.layout,
      binding: np.binding,
      mark: np.mark,
      sharp: np.sharp,
      trashed: false,
    };
    const anchor = replaceId ?? afterId;
    const i = anchor ? b.pages.findIndex((p) => p.id === anchor) : -1;
    if (i >= 0) b.pages.splice(i + 1, 0, rec);
    else b.pages.push(rec);
    if (replaceId) {
      const o = b.pages.find((p) => p.id === replaceId);
      if (o) { o.trashed = true; o.trashedAt = Date.now(); }
    }
    return rec;
  });
}

/** 解析のあとで、サムネと印を足す（失敗しても原本は残る） */
export async function finishPage(bookId: string, pageId: string, r: { thumb: Blob | null; mark: QualityMark | null; sharp: number | null }) {
  if (r.thumb) await writeFile(thumbPath(bookId, pageId), r.thumb).catch(() => undefined);
  await mutate(bookId, (b) => {
    const p = b.pages.find((x) => x.id === pageId);
    if (p) { p.mark = r.mark; p.sharp = r.sharp; }
  });
}

/** 撮り直し：新しい1枚を古い1枚の位置に入れ、古い方はごみ箱へ（1回の台帳更新） */
export const replacePage = (bookId: string, oldId: string, np: NewPage) => addPage(bookId, np, null, oldId);

/** 前（-1）／後ろ（+1）へ。ごみ箱のページは飛ばして、いちばん近い通常のページと入れ替える */
export function movePage(bookId: string, pageId: string, dir: -1 | 1): Promise<boolean> {
  return mutate(bookId, (b) => {
    const i = b.pages.findIndex((p) => p.id === pageId);
    if (i < 0) return false;
    let j = i + dir;
    while (j >= 0 && j < b.pages.length && b.pages[j].trashed) j += dir;
    if (j < 0 || j >= b.pages.length) return false;
    [b.pages[i], b.pages[j]] = [b.pages[j], b.pages[i]];
    return true;
  });
}

export const trashPage = (bookId: string, pageId: string) =>
  mutate(bookId, (b) => {
    const p = b.pages.find((x) => x.id === pageId);
    if (p) { p.trashed = true; p.trashedAt = Date.now(); }
  });

export const restorePage = (bookId: string, pageId: string) =>
  mutate(bookId, (b) => {
    const p = b.pages.find((x) => x.id === pageId);
    if (p) { p.trashed = false; delete p.trashedAt; }
  });

/** ページ1枚を、本の排他の中で書き換える（補正の台帳更新用）。ページが無ければ undefined */
export const updatePage = <T>(bookId: string, pageId: string, fn: (p: PageRec, b: Book) => T) =>
  mutate(bookId, (b) => {
    const p = b.pages.find((x) => x.id === pageId);
    return p ? fn(p, b) : undefined;
  });

export const bookMode = (b: Book): ColorMode => b.settings.mode ?? 'gray';
export const pageMode = (b: Book, p: PageRec): ColorMode => p.proc?.mode ?? bookMode(b);

const newProc = (mode: ColorMode): PageProc => ({ v: 0, status: 'pending', quad: null, quadAuto: true, split: null, splitAuto: true, mode, outs: [], warn: [], req: 1 });

/**
 * 整え直しを頼む（調整画面から）。quad / split は undefined=そのまま、null=自動に戻す、値=手で決めた値。
 * 古い結果は新しい結果ができるまで残る。
 */
export const requestReprocess = (bookId: string, pageId: string, patch: { quad?: [number, number][] | null; split?: number | null; mode?: ColorMode }) =>
  updatePage(bookId, pageId, (p, b) => {
    const pr = (p.proc ??= newProc(bookMode(b)));
    if (patch.quad !== undefined) {
      if (patch.quad === null) { pr.quadAuto = true; pr.quad = pr.quad0 ?? null; } else { pr.quadAuto = false; pr.quad = patch.quad; }
    }
    if (patch.split !== undefined) {
      if (patch.split === null) { pr.splitAuto = true; pr.split = pr.split0 ?? null; } else { pr.splitAuto = false; pr.split = patch.split; }
    }
    if (patch.mode) pr.mode = patch.mode;
    pr.status = 'pending';
    delete pr.error;
    pr.req = (pr.req ?? 0) + 1;
  });

/** この本の全ページの色をそろえる（本の既定の色も変える）。整え直しはあとで順に行う */
export const applyModeToBook = (bookId: string, mode: ColorMode) =>
  mutate(bookId, (b) => {
    b.settings.mode = mode;
    for (const p of b.pages) {
      if (p.trashed) continue;
      const pr = (p.proc ??= newProc(mode));
      if (pr.mode === mode && pr.status === 'done') continue;
      pr.mode = mode;
      pr.status = 'pending';
      delete pr.error;
      pr.req = (pr.req ?? 0) + 1;
    }
  });

export const setPageMark = (bookId: string, pageId: string, mark: QualityMark | null) =>
  mutate(bookId, (b) => {
    const p = b.pages.find((x) => x.id === pageId);
    if (p) p.mark = mark;
  });

/**
 * ごみ箱を空にする。ids は「確認した時点のごみ箱の中身」。確認のあとにごみ箱へ入ったものは消さない。
 * 消す予定を先に台帳へ書き、そのあとでファイルを消す（途中で止まっても次に本を開いた時に続きから）。
 */
export async function emptyTrash(bookId: string, ids: string[]): Promise<number> {
  const gone = await mutate(bookId, (b) => {
    const want = new Set(ids);
    const g = b.pages.filter((p) => p.trashed && want.has(p.id)).map((p) => p.id);
    if (!g.length) return g;
    b.pages = b.pages.filter((p) => !g.includes(p.id));
    b.pendingDelete = [...(b.pendingDelete ?? []), ...g];
    return g;
  });
  if (gone.length) await openBook(bookId);
  return gone.length;
}

export async function readThumb(bookId: string, pageId: string): Promise<Blob> {
  try {
    return await readFile(thumbPath(bookId, pageId));
  } catch {
    const t = await makeThumb(await readFile(origPath(bookId, pageId)));
    void writeFile(thumbPath(bookId, pageId), t).catch(() => undefined);
    return t;
  }
}
export const readOrig = (bookId: string, pageId: string) => readFile(origPath(bookId, pageId));
