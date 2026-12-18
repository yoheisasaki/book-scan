import { useEffect, useState } from 'preact/hooks';
import type { Nav, Route } from '../App';
import { activePages, getBook, movePage, readOrig, readThumb, restorePage, trashedPages, trashPage } from '../storage';
import type { Book } from '../types';
import { useBlobUrl } from '../hooks';
import { prepareCapture } from '../gesture';
import { Header } from './common';

type R = Extract<Route, { v: 'viewer' }>;

export function Viewer({ nav, r }: { nav: Nav; r: R }) {
  const [book, setBook] = useState<Book | null>(null);
  const [pageId, setPageId] = useState(r.pageId);
  const reload = () => getBook(r.bookId).then(setBook);
  useEffect(() => { void reload(); }, []);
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

  const go = (d: number) => { const n = list[i + d]; if (n) setPageId(n.id); };
  const run = async (f: () => Promise<unknown>, after?: () => void) => { await f(); await reload(); after?.(); };

  return (
    <main class="viewer">
      <Header title={`${i + 1} / ${list.length}`} back={{ label: '一覧', onClick: back }} />
      <div class="view-img" data-testid="viewer-img">{url ? <img src={url} alt={`${i + 1}ページ目`} /> : <div class="ph" />}</div>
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
