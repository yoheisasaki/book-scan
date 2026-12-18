import { useEffect, useState } from 'preact/hooks';
import type { Nav, Route } from '../App';
import { activePages, getBook, movePage, readOrig, readThumb, restorePage, trashedPages, trashPage } from '../storage';
import { kickProc, onProc, procDisabled } from '../proc/scheduler';
import { useSettings } from '../settings';
import { ProcPair, procDone, useProcState } from './procParts';
import type { Book } from '../types';
import { useBlobUrl } from '../hooks';
import { prepareCapture } from '../gesture';
import { Header } from './common';

type R = Extract<Route, { v: 'viewer' }>;

export function Viewer({ nav, r }: { nav: Nav; r: R }) {
  const [book, setBook] = useState<Book | null>(null);
  const [pageId, setPageId] = useState(r.pageId);
  const [before, setBefore] = useState(false); // 補正前を見る
  const debug = useSettings().debug;
  const ps = useProcState();
  const reload = () => getBook(r.bookId).then(setBook);
  useEffect(() => { void reload(); return onProc(() => { void reload(); }); }, []);
  useEffect(() => { if (r.tab === 'pages') kickProc(r.bookId, pageId); }, [pageId]);
  const url = useBlobUrl(
    () => readOrig(r.bookId, pageId).catch(() => readThumb(r.bookId, pageId)),
    [r.bookId, pageId],
  );
  if (!book) return <main class="page"><p class="muted">読み込み中…</p></main>;

  const list = r.tab === 'trash' ? trashedPages(book) : activePages(book);
  const i = list.findIndex((p) => p.id === pageId);
  const page = list[i];
  const back = () => nav.go({ v: 'list', bookId: book.id, tab: r.tab });
  if (!page) { back(); return null; }

  const showAfter = r.tab === 'pages' && !before && procDone(page);
  const go = (d: number) => { const n = list[i + d]; if (n) setPageId(n.id); };
  const run = async (f: () => Promise<unknown>, after?: () => void) => { await f(); await reload(); after?.(); };

  return (
    <main class="viewer">
      <Header title={`${i + 1} / ${list.length}`} back={{ label: '一覧', onClick: back }} />
      {r.tab === 'pages' && (
        <div class="ba-toggle seg dark">
          <button class={!before ? 'on' : ''} aria-pressed={!before} onClick={() => setBefore(false)} data-testid="view-after">補正後</button>
          <button class={before ? 'on' : ''} aria-pressed={before} onClick={() => setBefore(true)} data-testid="view-before">補正前</button>
        </div>
      )}
      <div class="view-img" data-testid="viewer-img">
        {showAfter ? <ProcPair bookId={book.id} pr={page.proc!} />
          : url ? <img src={url} alt={`${i + 1}ページ目`} data-testid="viewer-orig" /> : <div class="ph" />}
      </div>
      {r.tab === 'pages' && !before && !procDone(page) && !procDisabled() && (
        page.proc?.status === 'failed'
          ? <div class="mark-note" data-testid="proc-failed">整えられませんでした。「整える」から、もう一度ためせます。（{page.proc.error}）</div>
          : ps.cvError ? <div class="mark-note">整える部品を読み込めていません。一覧でもう一度ためせます。</div>
          : <div class="adj-note" data-testid="proc-wait">整えています…</div>
      )}
      {debug && page.proc?.ms && <pre class="proc-ms" data-testid="proc-ms">{Object.entries(page.proc.ms).map(([k, v]) => `${k} ${v}ms`).join('\n')}</pre>}
      {page.mark && <div class="mark-note" data-testid="mark-note">⚠ {page.mark.reason}</div>}
      <div class="view-nav">
        <button class="btn" disabled={i <= 0} onClick={() => go(-1)} data-testid="prev">‹ 前のページ</button>
        <button class="btn" disabled={i >= list.length - 1} onClick={() => go(1)} data-testid="next">次のページ ›</button>
      </div>
      {r.tab === 'pages' ? (
        <div class="actions">
          <button class="btn" disabled={i <= 0} onClick={() => run(() => movePage(book.id, page.id, -1))} data-testid="move-prev">前へ移動</button>
          <button class="btn" disabled={i >= list.length - 1} onClick={() => run(() => movePage(book.id, page.id, 1))} data-testid="move-next">後ろへ移動</button>
          <button class="btn" onClick={() => { prepareCapture(book.settings.method === 'handheld'); nav.go({ v: 'capture', bookId: book.id, replaceId: page.id }); }} data-testid="retake">撮り直し</button>
          <button class="btn" onClick={() => { prepareCapture(book.settings.method === 'handheld'); nav.go({ v: 'capture', bookId: book.id, afterId: page.id }); }} data-testid="add-after">ここに追加</button>
          <button class="btn primary wide" onClick={() => nav.go({ v: 'adjust', bookId: book.id, pageId: page.id, tab: r.tab })} data-testid="to-adjust">整える（4隅・分割・色を直す）</button>
          <button class="btn danger wide" onClick={() => run(() => trashPage(book.id, page.id), back)} data-testid="delete">削除（ごみ箱へ）</button>
        </div>
      ) : (
        <div class="actions">
          <button class="btn primary wide" onClick={() => run(() => restorePage(book.id, page.id), back)} data-testid="restore-viewer">ごみ箱からもどす</button>
        </div>
      )}
    </main>
  );
}
