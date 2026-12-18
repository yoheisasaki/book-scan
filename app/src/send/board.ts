// 学習ボードの「教材を外から登録する口」を呼ぶ。POST は text/plain（事前確認の通信が要らない形）。
import type { BoardConn } from '../connect';

export interface RegisterInfo {
  grade: string; term: string; subject: string; kind: string; title: string; lesson: string; page: string;
  base64: string; mime: string; fix: boolean; order: number; sendId: string; qpages: string;
}
export interface RegisterResult { id: string; dup: boolean }
export class BoardError extends Error { constructor(m: string, readonly network = false) { super(m); } }

async function post(c: BoardConn, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 120000);
  let res: Response;
  try {
    res = await fetch(c.url, { method: 'POST', body: JSON.stringify({ api: 'kyozai', key: c.key, ...body }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ctl.signal });
  } catch {
    throw new BoardError('通信できませんでした（ネットワークを確かめてください）', true);
  } finally { clearTimeout(t); }
  let j: Record<string, unknown>;
  try { j = await res.json(); } catch { throw new BoardError(`ボードの返事が読めませんでした（${res.status}）`, true); }
  if (typeof j.error === 'string') throw new BoardError(j.error);
  return j;
}

export async function registerPage(c: BoardConn, info: RegisterInfo): Promise<RegisterResult> {
  const j = await post(c, { op: 'register', info });
  if (j.ok !== true || typeof j.id !== 'string') throw new BoardError('ボードの返事が想定と違います');
  return { id: j.id, dup: j.dup === true };
}
export async function hidePage(c: BoardConn, id: string): Promise<void> {
  const j = await post(c, { op: 'hide', id });
  if (j.ok !== true) throw new BoardError('非表示にできませんでした');
}

export async function blobToBase64(b: Blob): Promise<string> {
  const u = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
