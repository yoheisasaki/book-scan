// OPFS への保存。第2段階（輪郭検出・見開き分割）・第3段階（PDF）もこの API を使う。
//   books/<本ID>/orig/<ページID>.jpg, thumb/<ページID>.jpg, book.json
import type { Book, BookSettings, PageRec } from './types';
import type { QualityMark } from './core/quality';
import { nextSlot, pickNewest, slotFile, type Slot } from './core/ledger';
import { makeThumb } from './imgutil';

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
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { ok: () => void; ng: (e: Error) => void }>();
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./opfsWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.ok();
      else p.ng(new Error(e.data.error));
    };
  }
  return worker;
}
export const writerMode = (): 'writable' | 'worker' => {
  const forced = new URLSearchParams(location.search).get('writer') === 'worker';
  return !forced && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype ? 'writable' : 'worker';
};

async function writeFile(path: string[], data: Blob): Promise<void> {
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
    pending.set(id, { ok, ng });
    getWorker().postMessage({ id, path, data });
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
  if (!r) throw new Error('本のデータを読めません: ' + id);
  return r;
}

/** 反対側のファイルに、世代を1つ進めて書く。途中で止まっても、いま読めている方は無傷 */
async function persistBook(book: Book, cur: Slot | null) {
  book.gen = (book.gen || 0) + 1;
  book.updatedAt = Date.now();
  await writeFile(['books', book.id, slotFile(nextSlot(cur))], new Blob([JSON.stringify(book)], { type: 'application/json' }));
}

/** 読んで → 変えて → 保存、を本ごとに排他で行う */
function mutate<T>(id: string, fn: (b: Book) => T | Promise<T>): Promise<T> {
  return withLock(id, async () => {
    const { book, slot } = await load(id);
    const r = await fn(book);
    await persistBook(book, slot);
    return r;
  });
}

const origPath = (id: string, pid: string) => ['books', id, 'orig', pid + '.jpg'];
const thumbPath = (id: string, pid: string) => ['books', id, 'thumb', pid + '.jpg'];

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
    for (const pid of pd) {
      if (b.pages.some((p) => p.id === pid)) continue;
      await removeFile(origPath(id, pid));
      await removeFile(thumbPath(id, pid));
    }
    b.pendingDelete = [];
    changed = true;
  }
  const known = new Set(b.pages.map((p) => p.id));
  const orphans: { pid: string; file: File }[] = [];
  for (const pid of await origIds(id)) {
    if (known.has(pid)) continue;
    try {
      const file = await readFile(origPath(id, pid));
      if (file.size > 0) orphans.push({ pid, file });
    } catch { /* 読めないものは触らない */ }
  }
  orphans.sort((x, y) => x.file.lastModified - y.file.lastModified);
  for (const { pid, file } of orphans) {
    let width = 0;
    let height = 0;
    try {
      const bmp = await createImageBitmap(file);
      width = bmp.width;
      height = bmp.height;
      bmp.close();
    } catch { /* 寸法が分からなくても原本は残す */ }
    b.pages.push({
      id: pid, takenAt: file.lastModified || Date.now(), width, height, bytes: file.size,
      layout: b.settings.layout, binding: b.settings.binding,
      mark: { kind: 'unknown', reason: '撮影が途中で止まったため、あとから回収した原本です' },
      sharp: null, trashed: false, recovered: true,
    });
    changed = true;
  }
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
const testDelay = () => new Promise((r) => setTimeout(r, Number((window as unknown as { __saveDelay?: number }).__saveDelay) || 0));

/**
 * ページを足す。原本を書き切ってから台帳に載せる（同じ1回の台帳更新で確定）。
 * afterId を渡すとその後ろ、無ければ末尾。replaceId を渡すと、その後ろに入れて古い方をごみ箱へ（撮り直し）
 */
export function addPage(bookId: string, np: NewPage, afterId?: string | null, replaceId?: string | null): Promise<PageRec> {
  const id = uid();
  return mutate(bookId, async (b) => {
    await testDelay();
    try {
      await writeFile(origPath(bookId, id), np.orig);
    } catch (e) {
      await removeFile(origPath(bookId, id)).catch(() => undefined);
      throw e;
    }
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
