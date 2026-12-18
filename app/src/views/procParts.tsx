import { useEffect, useState } from 'preact/hooks';
import { procThumbName, readProcFile, readThumb } from '../storage';
import { useBlobUrl } from '../hooks';
import { onProc, procState, type ProcState } from '../proc/scheduler';
import type { PageProc, PageRec } from '../types';

const ORDER: Record<string, number> = { L: 0, S: 1, R: 2 };
/** 画面に並べる順（左→右）。出力の順（右開きなら右が先）とは別 */
export const physicalOuts = (pr: PageProc) => [...pr.outs].sort((a, b) => ORDER[a.key] - ORDER[b.key]);
export const procDone = (p: PageRec) => !!p.proc && p.proc.status === 'done' && p.proc.outs.length > 0;
/** 整える処理の結果に疑いがあるか（輪郭？・分割？・失敗） */
export const procSuspect = (p: PageRec): '輪郭？' | '分割？' | '失敗' | null =>
  !p.proc ? null : p.proc.status === 'failed' ? '失敗' : p.proc.status === 'done' && p.proc.warn.includes('noquad') ? '輪郭？' : p.proc.status === 'done' && p.proc.warn.includes('nosplit') ? '分割？' : null;

export function ProcImg({ bookId, file, alt, testid }: { bookId: string; file: string; alt?: string; testid?: string }) {
  const url = useBlobUrl(() => readProcFile(bookId, file), [bookId, file]);
  return url ? <img src={url} alt={alt ?? ''} data-testid={testid} /> : <div class="ph" />;
}

/** 整えたページ（見開きは左右に並べて1枚に見せる）。thumb=true なら縮小版 */
export function ProcPair({ bookId, pr, thumb }: { bookId: string; pr: PageProc; thumb?: boolean }) {
  const outs = physicalOuts(pr);
  return (
    <div class={thumb ? 'pair' : 'view-pair'} data-testid={thumb ? 'proc-thumb' : 'proc-img'}>
      {outs.map((o) => <ProcImg key={o.file} bookId={bookId} file={thumb ? procThumbName(o.file) : o.file} />)}
    </div>
  );
}

export function OrigThumb({ bookId, page }: { bookId: string; page: PageRec }) {
  const url = useBlobUrl(() => readThumb(bookId, page.id), [bookId, page.id]);
  return url ? <img src={url} alt="" /> : <div class="ph" />;
}

export function useProcState(): ProcState {
  const [s, setS] = useState(procState());
  useEffect(() => { setS(procState()); return onProc(() => setS(procState())); }, []);
  return s;
}
