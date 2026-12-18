import { useEffect, useState } from 'preact/hooks';
import type { Nav, Route } from '../App';
import { activePages, clearRecoveredFlags, emptyTrash, openBook, readThumb, restorePage, trashedPages } from '../storage';
import type { Book, PageRec } from '../types';
import { useBlobUrl } from '../hooks';
import { prepareCapture } from '../gesture';
import { Confirm, Header, markLabel } from './common';

type R = Extract<Route, { v: 'list' }>;

function Thumb({ bookId, page }: { bookId: string; page: PageRec }) {
  const url = useBlobUrl(() => readThumb(bookId, page.id), [bookId, page.id]);
  return url ? <img src={url} alt="" /> : <div class="ph" />;
}

export function List({ nav, r }: { nav: Nav; r: R }) {
  const [book, setBook] = useState<Book | null>(null);
  const [tab, setTab] = useState<'pages' | 'trash'>(r.tab ?? 'pages');
  const [onlySus, setOnlySus] = useState(false);
  const [confirm, setConfirm] = useState<string[] | null>(null); // 確認した時点のごみ箱のID
  const reload = () => openBook(r.bookId).then(setBook);
  useEffect(() => { void reload(); }, []);
  if (!book) return <main class="page"><p class="muted">読み込み中…</p></main>;

  const act = activePages(book);
  const trash = trashedPages(book);
  const shown = tab === 'pages' ? act.map((p, i) => ({ p, n: i + 1 })).filter((x) => !onlySus || x.p.mark) : trash.map((p, i) => ({ p, n: i + 1 }));
  const recovered = book.pages.filter((p) => p.recovered && !p.trashed).length;
  const susCount = act.filter((p) => p.mark).length;

  return (
    <main class="page">
      <Header title={book.title} back={{ label: 'ホーム', onClick: () => nav.go({ v: 'home' }) }} />
      <div class="tabs">
        <button class={tab === 'pages' ? 'on' : ''} onClick={() => setTab('pages')} data-testid="tab-pages">ページ {act.length}</button>
        <button class={tab === 'trash' ? 'on' : ''} onClick={() => setTab('trash')} data-testid="tab-trash">ごみ箱 {trash.length}</button>
      </div>
      {recovered > 0 && (
        <div class="notice" data-testid="recovered-note">
          <b>撮影の途中で止まっていた原本を {recovered} 枚、見つけて末尾に入れました。</b>
          <button class="btn small" onClick={async () => { await clearRecoveredFlags(book.id); await reload(); }} data-testid="recovered-ok">わかった</button>
        </div>
      )}
      {tab === 'pages' && (
        <div class="toolbar">
          <button class={'chip' + (onlySus ? ' on' : '')} aria-pressed={onlySus} onClick={() => setOnlySus(!onlySus)} data-testid="filter-sus">疑いのあるものだけ見る（{susCount}）</button>
          <button class="btn primary" onClick={() => { prepareCapture(book.settings.method === 'handheld'); nav.go({ v: 'capture', bookId: book.id }); }} data-testid="more-shots">つづけて撮る</button>
        </div>
      )}
      {tab === 'trash' && trash.length > 0 && (
        <div class="toolbar"><button class="btn danger" onClick={() => setConfirm(trash.map((p) => p.id))} data-testid="empty-trash">ごみ箱を空にする</button></div>
      )}
      {shown.length === 0 && <p class="muted pad">{tab === 'pages' ? (onlySus ? '疑いのあるページはありません。' : 'ページがありません。') : 'ごみ箱は空です。'}</p>}
      <div class="grid" data-testid="grid">
        {shown.map(({ p, n }) => (
          <div class="cell" key={p.id} data-testid="cell" data-mark={p.mark?.kind ?? ''}>
            <button class="cell-img" onClick={() => nav.go({ v: 'viewer', bookId: book.id, pageId: p.id, tab })} aria-label={`${n}ページ目`}>
              <Thumb bookId={book.id} page={p} />
              <span class="num">{n}</span>
              {p.mark && <span class="warn" title={p.mark.reason}>⚠ {markLabel(p.mark.kind)}</span>}
            </button>
            {tab === 'trash' && <button class="btn small" onClick={async () => { await restorePage(book.id, p.id); await reload(); }} data-testid="restore">もどす</button>}
          </div>
        ))}
      </div>
      {confirm && (
        <Confirm title="ごみ箱を空にしますか？" body={`${confirm.length} 枚の写真が完全に消えます。元には戻せません。`} ok="空にする" danger
          onCancel={() => setConfirm(null)} onOk={async () => { const ids = confirm; setConfirm(null); await emptyTrash(book.id, ids); await reload(); }} />
      )}
    </main>
  );
}
