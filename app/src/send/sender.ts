import { collectOutputs } from '../export/outputs';
import { getBook, mutate } from '../storage';
import type { BoardConn } from '../connect';
import type { SendInfo } from '../types';
import { BoardError, blobToBase64, registerPage } from './board';

export interface SendResult { sent: number; before: number; failed: number; total: number; error: string | null; origPages: number }

export const GRADES = ['小3', '小4', '小5', '小6'];
export const TERMS = ['プレ', '前期', '後期'];
export const SUBJECTS = ['算数', '国語', '理科', '社会'];
export const KINDS = ['問題', '解答・解説'];

export const DEFAULT_SEND: SendInfo = { grade: '小3', term: '後期', subject: '算数', kind: '問題', title: '', lesson: '', startPage: '', qpages: '' };
const TITLES = 'bookscan.titles.v1';
export const recentTitles = (): string[] => { try { return JSON.parse(localStorage.getItem(TITLES) ?? '[]'); } catch { return []; } };
export const rememberTitle = (t: string) => { try { localStorage.setItem(TITLES, JSON.stringify([t, ...recentTitles().filter((x) => x !== t)].slice(0, 12))); } catch { /* 無視 */ } };

export function checkInfo(i: SendInfo): string | null {
  if (!i.title.trim()) return '教材名を入れてください。';
  if (i.title.trim().length > 40) return '教材名は40字までです。';
  if (i.lesson && !/^\d{1,3}$/.test(i.lesson)) return '授業回は数字で入れてください。';
  if (i.startPage && !/^\d{1,4}$/.test(i.startPage)) return '開始ページは数字で入れてください。';
  if (i.kind === '解答・解説' && i.qpages && !/^[\d,\-]+$/.test(i.qpages.replace(/[，、\s]+/g, ','))) return '対応する問題のページは「73,74」の形で入れてください。';
  return null;
}

const sendIdOf = (bookId: string, pageId: string, key: string) => `${bookId}-${pageId}-${key}`.replace(/[^0-9A-Za-z-]/g, '').slice(0, 40);

/** 1出力ページ＝1回の送信、1枚ずつ順に。送り済み（同じ補正の版）は飛ばす。最初のエラーで止まり、残りは次に押した時に送る */
export async function sendBook(bookId: string, ids: string[] | null, info: SendInfo, conn: BoardConn, onStep?: (done: number, total: number) => void): Promise<SendResult> {
  const book0 = await getBook(bookId);
  const items = await collectOutputs(book0, ids);
  const res: SendResult = { sent: 0, before: 0, failed: 0, total: items.length, error: null, origPages: items.filter((i) => i.fromOrig).length };
  const start = info.startPage ? parseInt(info.startPage, 10) : null;
  const qp = info.kind === '解答・解説' ? info.qpages.replace(/[，、\s]+/g, ',').replace(/^,|,$/g, '') : '';
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const page = (await getBook(bookId)).pages.find((p) => p.id === it.pageId);
    const rec = page?.sent?.[it.key];
    if (rec && rec.v === it.v) { res.before++; onStep?.(i + 1, items.length); continue; }
    try {
      const r = await registerPage(conn, {
        grade: info.grade, term: info.term, subject: info.subject, kind: info.kind, title: info.title.trim(), lesson: info.lesson,
        page: start !== null ? String(start + i) : '', base64: await blobToBase64(it.blob), mime: it.mime,
        fix: it.fromOrig, order: 1, sendId: sendIdOf(bookId, it.pageId, it.key), qpages: qp,
      });
      await mutate(bookId, (b) => {
        const p = b.pages.find((x) => x.id === it.pageId);
        if (!p) return;
        (p.sent ??= {})[it.key] = { id: r.id, at: Date.now(), v: it.v, ...(r.dup ? { before: true } : {}) };
        if (p.sendErr) delete p.sendErr[it.key];
      });
      if (r.dup) res.before++; else res.sent++;
    } catch (e) {
      const msg = e instanceof BoardError ? e.message : '送れませんでした';
      res.failed = items.length - i - res.before - res.sent;
      res.error = msg;
      await mutate(bookId, (b) => { const p = b.pages.find((x) => x.id === it.pageId); if (p) (p.sendErr ??= {})[it.key] = msg; });
      break;
    }
    onStep?.(i + 1, items.length);
  }
  return res;
}

export const sentAll = (p: { sent?: Record<string, { v: number }>; proc?: { v: number; status: string; outs: { key: string }[] } }) =>
  !!p.proc && p.proc.status === 'done' && p.proc.outs.length > 0 && p.proc.outs.every((o) => p.sent?.[o.key]?.v === p.proc!.v);
