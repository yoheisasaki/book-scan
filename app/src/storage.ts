// OPFS への保存。第2段階（輪郭検出・見開き分割）・第3段階（PDF）もこの API を使う。
//   books/<本ID>/orig/<ページID>.jpg, thumb/<ページID>.jpg, book.json
import type { Book, BookSettings, PageRec } from './types';
import type { QualityMark } from './core/quality';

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
const bookPath = (id: string) => ['books', id, 'book.json'];
const tmpPath = (id: string) => ['books', id, 'book.json.tmp'];
const locks = new Map<string, Promise<unknown>>();
function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(id, next.catch(() => undefined));
  return next;
}

async function readBook(id: string): Promise<Book> {
  for (const p of [bookPath(id), tmpPath(id)]) {
    try {
      return JSON.parse(await (await readFile(p)).text()) as Book;
    } catch {
      /* 次の候補へ */
    }
  }
  throw new Error('本のデータを読めません: ' + id);
}

/** 一時ファイルに書いてから置き換える。途中で止まっても book.json か book.json.tmp のどちらかは無事 */
async function persistBook(book: Book) {
  book.updatedAt = Date.now();
  const blob = new Blob([JSON.stringify(book)], { type: 'application/json' });
  await writeFile(tmpPath(book.id), blob);
  const dir = await dirAt(['books', book.id], true);
  try {
    const tmp = await dir.getFileHandle('book.json.tmp');
    // @ts-expect-error move は一部の型定義に無い
    await tmp.move(dir, 'book.json');
  } catch {
    await writeFile(bookPath(book.id), blob);
    await removeFile(tmpPath(book.id));
  }
}

/** 読んで → 変えて → 保存、を本ごとに順番に行う */
function mutate<T>(id: string, fn: (b: Book) => T | Promise<T>): Promise<T> {
  return withLock(id, async () => {
    const b = await readBook(id);
    const r = await fn(b);
    await persistBook(b);
    return r;
  });
}

export async function listBooks(): Promise<Book[]> {
  let d: FileSystemDirectoryHandle;
  try {
    d = await dirAt(['books'], false);
  } catch {
    return [];
  }
  const out: Book[] = [];
  for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind !== 'directory') continue;
    try {
      out.push(await readBook(name));
    } catch {
      /* 壊れたものは飛ばす */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export const getBook = (id: string) => withLock(id, () => readBook(id));

export async function createBook(title: string, settings: BookSettings): Promise<Book> {
  const book: Book = { id: uid(), title, createdAt: Date.now(), updatedAt: Date.now(), settings, pages: [] };
  await withLock(book.id, () => persistBook(book));
  return book;
}

export const activePages = (b: Book) => b.pages.filter((p) => !p.trashed);
export const trashedPages = (b: Book) => b.pages.filter((p) => p.trashed);

// ---- ページ ----
export interface NewPage {
  orig: Blob;
  thumb: Blob;
  width: number;
  height: number;
  layout: PageRec['layout'];
  binding: PageRec['binding'];
  mark: QualityMark | null;
  sharp: number | null;
}

/** ページを足す。afterId を渡すとその後ろ、無ければ末尾（ごみ箱は数えない） */
export async function addPage(bookId: string, np: NewPage, afterId?: string | null): Promise<PageRec> {
  const id = uid();
  await writeFile(['books', bookId, 'orig', id + '.jpg'], np.orig);
  await writeFile(['books', bookId, 'thumb', id + '.jpg'], np.thumb);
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
  await mutate(bookId, (b) => {
    const i = afterId ? b.pages.findIndex((p) => p.id === afterId) : -1;
    if (i >= 0) b.pages.splice(i + 1, 0, rec);
    else b.pages.push(rec);
  });
  return rec;
}

/** 撮り直し：新しい1枚を古い1枚の位置に入れ、古い方はごみ箱へ */
export async function replacePage(bookId: string, oldId: string, np: NewPage): Promise<PageRec> {
  const rec = await addPage(bookId, np, oldId);
  await trashPage(bookId, oldId);
  return rec;
}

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

/** ごみ箱を空にする（ここで初めて原本を消す） */
export function emptyTrash(bookId: string): Promise<number> {
  return mutate(bookId, async (b) => {
    const gone = b.pages.filter((p) => p.trashed);
    b.pages = b.pages.filter((p) => !p.trashed);
    for (const p of gone) {
      await removeFile(['books', bookId, 'orig', p.id + '.jpg']);
      await removeFile(['books', bookId, 'thumb', p.id + '.jpg']);
    }
    return gone.length;
  });
}

export const readThumb = (bookId: string, pageId: string) => readFile(['books', bookId, 'thumb', pageId + '.jpg']);
export const readOrig = (bookId: string, pageId: string) => readFile(['books', bookId, 'orig', pageId + '.jpg']);
