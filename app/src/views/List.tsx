import { useEffect, useState } from 'preact/hooks';
import type { Nav, Route } from '../App';
import { activePages, clearRecoveredFlags, emptyTrash, getBook, openBook, restorePage, trashedPages } from '../storage';
import type { Book, PageRec } from '../types';
import { kickProc, onProc, procDisabled, retryCv } from '../proc/scheduler';
import { OrigThumb, ProcPair, procDone, procSuspect, useProcState } from './procParts';
import { prepareCapture } from '../gesture';
import { Confirm, Header, markLabel } from './common';
import { ExportSheet } from './ExportSheet';
import { useBoard } from '../connect';
import { sentAll } from '../send/sender';

type R = Extract<Route, { v: 'list' }>;

const needsWork = (p: PageRec) => !p.trashed && (!p.proc || p.proc.status === 'pending');
/** 出力ページ数（整え済みならその枚数。まだなら、見開きは2・片面は1と見なす） */
const outCount = (p: PageRec) => (procDone(p) ? p.proc!.outs.length : p.layout === 'spread' ? 2 : 1);

export function List({ nav, r }: { nav: Nav; r: R }) {
  const [book, setBook] = useState<Book | null>(null);
  const [tab, setTab] = useState<'pages' | 'trash'>(r.tab ?? 'pages');
  const [onlySus, setOnlySus] = useState(false);
  const [confirm, setConfirm] = useState<string[] | null>(null); // 確認した時点のごみ箱のID
  const [selMode, setSelMode] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [sheet, setSheet] = useState<'export' | 'send' | null>(null);
  const conn = useBoard();
  const reload = () => openBook(r.bookId).then(setBook);
  const ps = useProcState();
  useEffect(() => {
    void reload();
    kickProc(r.bookId);
    return onProc(() => { void getBook(r.bookId).then(setBook); });
  }, []);
  if (!book) return <main class="page"><p class="muted">読み込み中…</p></main>;

  const act = activePages(book);
  const trash = trashedPages(book);
  const suspect = (p: PageRec) => !!p.mark || !!procSuspect(p);
  let outAt = 1;
  const labelled = act.map((p, i) => {
    const c = outCount(p);
    const label = c >= 2 ? `p.${outAt}–${outAt + c - 1}` : `p.${outAt}`;
    outAt += c;
    return { p, n: i + 1, label };
  });
  const shown = tab === 'pages' ? labelled.filter((x) => !onlySus || suspect(x.p)) : trash.map((p, i) => ({ p, n: i + 1, label: String(i + 1) }));
  const recovered = book.pages.filter((p) => p.recovered && !p.trashed).length;
  const susCount = act.filter(suspect).length;
  const waiting = procDisabled() ? 0 : act.filter(needsWork).length;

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
      {tab === 'pages' && ps.cvError && (
        <div class="notice" data-testid="cv-error">
          <b>ページを整える部品を読み込めませんでした。</b>
          <span>撮影と一覧はそのまま使えます。通信できる場所で、もう一度ためしてください。（{ps.cvError}）</span>
          <button class="btn small" onClick={retryCv} data-testid="cv-retry">もう一度ためす</button>
        </div>
      )}
      {tab === 'pages' && !ps.cvError && waiting > 0 && !ps.paused && (
        <div class="proc-progress" data-testid="proc-progress">整えています…（のこり {waiting} 枚）</div>
      )}
      {tab === 'pages' && (
        <div class="toolbar">
          <button class={'chip' + (onlySus ? ' on' : '')} aria-pressed={onlySus} onClick={() => setOnlySus(!onlySus)} data-testid="filter-sus">疑いのあるものだけ見る（{susCount}）</button>
          <button class={'chip' + (selMode ? ' on' : '')} aria-pressed={selMode} onClick={() => { setSelMode(!selMode); setSel([]); }} data-testid="select-mode">{selMode ? `選んでいる（${sel.length}）` : '選ぶ'}</button>
          <button class="btn primary" onClick={() => { prepareCapture(book.settings.method === 'handheld'); nav.go({ v: 'capture', bookId: book.id }); }} data-testid="more-shots">つづけて撮る</button>
        </div>
      )}
      {tab === 'pages' && act.length > 0 && (
        <div class="toolbar">
          <button class="btn" onClick={() => setSheet('export')} data-testid="export-open">書き出す{sel.length > 0 ? `（${sel.length}枚）` : ''}</button>
          {conn && <button class="btn" onClick={() => setSheet('send')} data-testid="send-open">学習ボードへ送る{sel.length > 0 ? `（${sel.length}枚）` : ''}</button>}
        </div>
      )}
      {tab === 'trash' && trash.length > 0 && (
        <div class="toolbar"><button class="btn danger" onClick={() => setConfirm(trash.map((p) => p.id))} data-testid="empty-trash">ごみ箱を空にする</button></div>
      )}
      {shown.length === 0 && <p class="muted pad">{tab === 'pages' ? (onlySus ? '疑いのあるページはありません。' : 'ページがありません。') : 'ごみ箱は空です。'}</p>}
      <div class="grid" data-testid="grid">
        {shown.map(({ p, n, label }) => {
          const done = tab === 'pages' && procDone(p);
          const ps2 = tab === 'pages' ? procSuspect(p) : null;
          const busy = tab === 'pages' && !procDisabled() && !ps.cvError && needsWork(p);
          return (
          <div class={'cell' + (done && p.proc!.outs.length > 1 ? ' wide' : '')} key={p.id} data-testid="cell" data-mark={p.mark?.kind ?? ''} data-proc={done ? 'done' : p.proc?.status ?? ''} data-warn={ps2 ?? ''}>
            <button class={'cell-img' + (sel.includes(p.id) ? ' picked' : '')} onClick={() => (selMode && tab === 'pages' ? setSel(sel.includes(p.id) ? sel.filter((x) => x !== p.id) : [...sel, p.id]) : nav.go({ v: 'viewer', bookId: book.id, pageId: p.id, tab }))} aria-label={`${n}ページ目`}>
              {done ? <ProcPair bookId={book.id} pr={p.proc!} thumb /> : <OrigThumb bookId={book.id} page={p} />}
              <span class="num">{label}</span>
              {p.mark && <span class="warn" title={p.mark.reason}>⚠ {markLabel(p.mark.kind)}</span>}
              {!p.mark && ps2 && <span class="warn proc" title={p.proc?.error}>⚠ {ps2}</span>}
              {busy && <span class="busy" data-testid="busy">整えています</span>}
              {tab === 'pages' && sentAll(p) && <span class="sent-mark" data-testid="sent-mark" title="学習ボードへ送り済み">送信済み</span>}
              {sel.includes(p.id) && <span class="pick-mark" data-testid="picked">✓</span>}
            </button>
            {tab === 'trash' && <button class="btn small" onClick={async () => { await restorePage(book.id, p.id); await reload(); }} data-testid="restore">もどす</button>}
          </div>
          );
        })}
      </div>
      {sheet && <ExportSheet key={sheet} book={book} mode={sheet} selected={sel} onClose={() => setSheet(null)} onChanged={() => void reload()} />}
      {confirm && (
        <Confirm title="ごみ箱を空にしますか？" body={`${confirm.length} 枚の写真が完全に消えます。元には戻せません。`} ok="空にする" danger
          onCancel={() => setConfirm(null)} onOk={async () => { const ids = confirm; setConfirm(null); await emptyTrash(book.id, ids); await reload(); }} />
      )}
    </main>
  );
}
