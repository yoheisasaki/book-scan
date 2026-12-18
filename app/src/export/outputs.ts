// 書き出し・送信の共通部分：どのページを、どの順で、どの画像として使うか。
import { activePages, getBook, readOrig, readProcFile } from '../storage';
import { kickProc, procDisabled, procState } from '../proc/scheduler';
import type { Book, PageRec } from '../types';

export interface OutItem {
  pageId: string;
  key: 'L' | 'R' | 'S' | 'O'; // O = 原本をそのまま使った
  v: number; // 補正の版（原本のときは -1）
  blob: Blob;
  mime: 'image/jpeg' | 'image/png';
  w: number;
  h: number;
  fromOrig: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const needsWork = (p: PageRec) => !p.trashed && (!p.proc || p.proc.status === 'pending');

/** 選んだページが整うまで待つ（整えが進まない状態なら待たずに戻る） */
export async function ensureProcessed(bookId: string, ids: string[], onLeft: (n: number) => void): Promise<void> {
  kickProc(bookId);
  for (;;) {
    const b = await getBook(bookId);
    const left = ids.filter((id) => { const p = b.pages.find((x) => x.id === id); return !!p && needsWork(p); }).length;
    onLeft(left);
    if (left === 0 || procDisabled() || procState().cvError) return;
    await sleep(400);
  }
}

/** 出力ページの並び（本の並び順 → 各ページの出力順。右開きなら右が先）。整っていないページは原本を使う */
export async function collectOutputs(book: Book, ids: string[] | null): Promise<OutItem[]> {
  const want = ids ? new Set(ids) : null;
  const items: OutItem[] = [];
  for (const p of activePages(book)) {
    if (want && !want.has(p.id)) continue;
    if (p.proc?.status === 'done' && p.proc.outs.length > 0) {
      for (const o of p.proc.outs) {
        const blob = await readProcFile(book.id, o.file);
        items.push({ pageId: p.id, key: o.key, v: p.proc.v, blob, mime: o.file.endsWith('.png') ? 'image/png' : 'image/jpeg', w: o.w, h: o.h, fromOrig: false });
      }
    } else {
      items.push({ pageId: p.id, key: 'O', v: -1, blob: await readOrig(book.id, p.id), mime: 'image/jpeg', w: p.width, h: p.height, fromOrig: true });
    }
  }
  return items;
}

export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || '本';
