import { useEffect, useState } from 'preact/hooks';
import type { Nav } from '../App';
import { activePages, listBooks, readThumb, unsupportedReason } from '../storage';
import type { Book } from '../types';
import { PERSIST_NOTE, useBlobUrl, usePersistRisk } from '../hooks';
import { fmtDate, Header } from './common';

function Cover({ book }: { book: Book }) {
  const first = activePages(book)[0];
  const url = useBlobUrl(() => (first ? readThumb(book.id, first.id) : Promise.reject()), [book.id, first?.id]);
  return <div class="cover">{url ? <img src={url} alt="" /> : <span>なし</span>}</div>;
}

export function Home({ nav }: { nav: Nav }) {
  const [books, setBooks] = useState<Book[] | null>(null);
  const reason = unsupportedReason();
  const risk = usePersistRisk();
  useEffect(() => {
    if (reason) return;
    listBooks().then(setBooks).catch(() => setBooks([]));
  }, []);
  return (
    <main class="page">
      <Header title="ブックスキャン" right={<button class="btn ghost" onClick={nav.openSettings} data-testid="open-settings">設定</button>} />
      {reason ? (
        <div class="notice" data-testid="unsupported"><b>この端末では使えません</b><p>{reason}</p></div>
      ) : (
        <>
          {risk && <p class="persist-note" data-testid="persist-note">{PERSIST_NOTE}</p>}
          <button class="btn primary big" onClick={() => nav.go({ v: 'setup' })} data-testid="new-book">新しい本を撮る</button>
          <section class="books" data-testid="books">
            {books === null && <p class="muted">読み込み中…</p>}
            {books?.length === 0 && <p class="muted">まだ本がありません。「新しい本を撮る」からはじめましょう。</p>}
            {books?.map((b) => (
              <button class="book" key={b.id} onClick={() => nav.go({ v: 'list', bookId: b.id })} data-testid="book-card">
                <Cover book={b} />
                <div class="book-info">
                  <strong>{b.title}</strong>
                  <span>{activePages(b).length} ページ</span>
                  <span class="muted">{fmtDate(b.updatedAt)}</span>
                  <span class={'muted exp' + (b.exportedAt ? ' done' : '')} data-testid="export-state">{b.exportedAt ? `書き出し済み（${fmtDate(b.exportedAt)}）` : 'まだ書き出していません'}</span>
                </div>
              </button>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
