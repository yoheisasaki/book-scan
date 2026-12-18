// 学習ボードとのつなぎ（アドレスと合言葉）。端末の localStorage にだけ置く。アプリのコードには入れない。
import { useEffect, useState } from 'preact/hooks';

export interface BoardConn { url: string; key: string }
const KEY = 'bookscan.board.v1';
const subs = new Set<() => void>();

export function getBoard(): BoardConn | null {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return j && typeof j.url === 'string' && typeof j.key === 'string' && j.url && j.key ? j : null;
  } catch { return null; }
}
export function setBoard(c: BoardConn | null) {
  try { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); } catch { /* 保存できない */ }
  subs.forEach((f) => f());
}
export function useBoard(): BoardConn | null {
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return getBoard();
}

export const validBoardUrl = (u: string) => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u.trim()) || /^https:\/\/[\w.-]+\/[\w./-]*$/.test(u.trim());

const b64uDecode = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
};
export const b64uEncode = (s: string) => {
  const u = new TextEncoder().encode(s);
  let t = '';
  u.forEach((c) => { t += String.fromCharCode(c); });
  return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** アドレスの #connect=… から {url,key} を取り出す。読めなければ null */
export function parseConnect(hash: string): BoardConn | null {
  const m = /^#connect=([\w-]+)$/.exec(hash);
  if (!m) return null;
  try {
    const j = JSON.parse(b64uDecode(m[1]));
    return typeof j.url === 'string' && typeof j.key === 'string' && validBoardUrl(j.url) && j.key ? { url: j.url.trim(), key: j.key } : null;
  } catch { return null; }
}
export const clearHash = () => { try { history.replaceState(null, '', location.pathname + location.search); } catch { /* 無視 */ } };
