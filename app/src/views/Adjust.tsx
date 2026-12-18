import { useEffect, useRef, useState } from 'preact/hooks';
import type { Nav, Route } from '../App';
import { applyModeToBook, bookMode, getBook, readOrig, requestReprocess } from '../storage';
import { kickProc } from '../proc/scheduler';
import { useBlobUrl } from '../hooks';
import type { Book, ColorMode, PageRec } from '../types';
import { Header } from './common';
import { ProcImg, physicalOuts, procDone } from './procParts';

type R = Extract<Route, { v: 'adjust' }>;
type Tab = 'quad' | 'split' | 'mode';
type P = [number, number];

const MODES: [ColorMode, string, string][] = [['color', 'カラー', 'そのままの色'], ['gray', 'グレー', 'おすすめ'], ['bw', '白黒', '文字くっきり']];
const LOUPE = 112;
const ZOOM = 3;

export function Adjust({ nav, r }: { nav: Nav; r: R }) {
  const [book, setBook] = useState<Book | null>(null);
  const [tab, setTab] = useState<Tab>('quad');
  const [quad, setQuad] = useState<P[] | null>(null);
  const [quadDirty, setQuadDirty] = useState(false);
  const [quadReset, setQuadReset] = useState(false);
  const [split, setSplit] = useState<number | null>(null);
  const [splitDirty, setSplitDirty] = useState(false);
  const [splitReset, setSplitReset] = useState(false);
  const [mode, setMode] = useState<ColorMode | null>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [drag, setDrag] = useState<{ i: number; p: P } | null>(null);
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const splitBox = useRef<HTMLDivElement>(null);
  const orig = useBlobUrl(() => readOrig(r.bookId, r.pageId), [r.bookId, r.pageId]);

  useEffect(() => { void getBook(r.bookId).then(setBook); }, []);
  const page: PageRec | undefined = book?.pages.find((p) => p.id === r.pageId);
  const pr = page?.proc;
  // 最初に1回だけ、いまの設定を手元にコピーする
  useEffect(() => {
    if (!book || !page || quad || mode) return;
    setMode(pr?.mode ?? bookMode(book));
    if (pr?.quad) setQuad(pr.quad.map((p) => [p[0], p[1]] as P));
    setSplit(pr?.split ?? null);
  }, [book, page?.id]);
  // 4隅が無い（失敗・未処理）ときは、画像サイズが分かってから画面いっぱいの少し内側を置く
  useEffect(() => {
    if (nat && book && !quad) setQuad([[nat.w * 0.05, nat.h * 0.05], [nat.w * 0.95, nat.h * 0.05], [nat.w * 0.95, nat.h * 0.95], [nat.w * 0.05, nat.h * 0.95]]);
  }, [nat, book]);

  if (!book || !page) return <main class="viewer"><p class="muted">読み込み中…</p></main>;
  const back = () => nav.go({ v: 'viewer', bookId: book.id, pageId: page.id, tab: r.tab });
  const spread = page.layout === 'spread';
  const done = procDone(page);

  const toImg = (e: PointerEvent): P | null => {
    const el = stage.current?.querySelector('img');
    if (!el || !nat) return null;
    const b = el.getBoundingClientRect();
    return [Math.min(nat.w, Math.max(0, ((e.clientX - b.left) / b.width) * nat.w)), Math.min(nat.h, Math.max(0, ((e.clientY - b.top) / b.height) * nat.h))];
  };
  const down = (i: number) => (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = toImg(e);
    if (p) setDrag({ i, p });
    e.preventDefault();
  };
  const move = (i: number) => (e: PointerEvent) => {
    if (!drag || drag.i !== i) return;
    const p = toImg(e);
    if (!p) return;
    setDrag({ i, p });
    setQuad((q) => q && q.map((x, k) => (k === i ? p : x)));
    setQuadDirty(true);
    setQuadReset(false);
  };
  const up = () => setDrag(null);

  const apply = async () => {
    if (busy) return;
    setBusy(true);
    const patch: Parameters<typeof requestReprocess>[2] = {};
    if (quadReset) patch.quad = null;
    else if (quadDirty && quad) patch.quad = quad;
    if (splitReset) patch.split = null;
    else if (splitDirty && split !== null) patch.split = split;
    if (mode) patch.mode = mode;
    await requestReprocess(book.id, page.id, patch);
    kickProc(book.id, page.id);
    back();
  };
  const applyAll = async () => {
    if (busy || !mode) return;
    setBusy(true);
    await applyModeToBook(book.id, mode);
    kickProc(book.id, page.id);
    back();
  };
  const resetQuad = () => {
    const q0 = pr?.quad0;
    if (q0) setQuad(q0.map((p) => [p[0], p[1]] as P));
    setQuadDirty(false);
    setQuadReset(true);
  };
  const resetSplit = () => {
    setSplit(pr?.split0 ?? 0.5);
    setSplitDirty(false);
    setSplitReset(true);
  };

  const outs = pr ? physicalOuts(pr) : [];
  const splitMove = (e: PointerEvent) => {
    if (!splitBox.current || !(e.buttons || e.pointerType === 'touch')) return;
    const b = splitBox.current.getBoundingClientRect();
    setSplit(Math.min(0.95, Math.max(0.05, (e.clientX - b.left) / b.width)));
    setSplitDirty(true);
    setSplitReset(false);
  };

  const loupeStyle = () => {
    if (!drag || !nat || !orig) return null;
    const left = drag.p[0] / nat.w < 0.5 && drag.p[1] / nat.h < 0.5 ? 'auto' : '0px';
    const right = left === 'auto' ? '0px' : 'auto';
    const sw = stage.current?.querySelector('img')?.getBoundingClientRect().width ?? 300;
    const scale = (sw / nat.w) * ZOOM;
    return {
      left, right,
      backgroundImage: `url(${orig})`,
      backgroundSize: `${nat.w * scale}px ${nat.h * scale}px`,
      backgroundPosition: `${LOUPE / 2 - drag.p[0] * scale}px ${LOUPE / 2 - drag.p[1] * scale}px`,
    };
  };
  const ls = loupeStyle();

  return (
    <main class="viewer" data-testid="adjust">
      <Header title="整える" back={{ label: '見る', onClick: back }} />
      <div class="adj-tabs">
        <button class={tab === 'quad' ? 'on' : ''} onClick={() => setTab('quad')} data-testid="adj-tab-quad">4隅</button>
        <button class={tab === 'split' ? 'on' : ''} onClick={() => setTab('split')} disabled={!spread} data-testid="adj-tab-split">分割</button>
        <button class={tab === 'mode' ? 'on' : ''} onClick={() => setTab('mode')} data-testid="adj-tab-mode">色</button>
      </div>

      {tab === 'quad' && (
        <>
          <p class="adj-note">丸い点を、紙の4つの角にあわせてください。{pr && !pr.quadAuto && !quadReset ? '（手で直した位置です）' : '（いまは自動です）'}</p>
          <div class="adj-wrap">
            <div class="adj-stage" ref={stage} data-testid="adj-stage">
              {orig && <img src={orig} alt="原本" onLoad={(e) => { const im = e.currentTarget; setNat({ w: im.naturalWidth, h: im.naturalHeight }); }} data-testid="adj-orig" />}
              {nat && quad && (
                <>
                  <svg class="adj-svg" viewBox={`0 0 ${nat.w} ${nat.h}`} preserveAspectRatio="none">
                    <polygon points={quad.map((p) => p.join(',')).join(' ')} fill="rgba(47,111,106,.18)" stroke="#8fd0c9" stroke-width={Math.max(2, nat.w / 250)} />
                  </svg>
                  {quad.map((p, i) => (
                    <button key={i} class={'handle' + (drag?.i === i ? ' drag' : '')} aria-label={`角${i + 1}`} data-testid={`handle-${i}`}
                      style={{ left: `${(p[0] / nat.w) * 100}%`, top: `${(p[1] / nat.h) * 100}%` }}
                      onPointerDown={down(i)} onPointerMove={move(i)} onPointerUp={up} onPointerCancel={up} />
                  ))}
                  {ls && <div class="loupe" style={ls} data-testid="loupe" />}
                </>
              )}
            </div>
          </div>
          <div class="adj-row">
            <button class="btn" onClick={resetQuad} data-testid="reset-auto">自動に戻す</button>
            <button class="btn primary" onClick={apply} disabled={busy} data-testid="adj-apply">この設定で整える</button>
          </div>
        </>
      )}

      {tab === 'split' && (
        <>
          <p class="adj-note">黄色い線を、2ページの境目にあわせてください。{pr && !pr.splitAuto && !splitReset ? '（手で直した位置です）' : '（いまは自動です）'}</p>
          {done && split !== null ? (
            <div class="adj-wrap">
              <div class="adj-stage" ref={splitBox} data-testid="split-stage" style={{ display: 'flex', maxWidth: 'calc(100vw - 84px)' }}>
                {outs.map((o) => <div key={o.file} style={{ width: `${(o.w / outs.reduce((a, x) => a + x.w, 0)) * 100}%`, maxHeight: '56vh' }}><ProcImg bookId={book.id} file={o.file} /></div>)}
                <div class="split-line" style={{ left: `${split * 100}%` }}>
                  <button class="split-grip" aria-label="分割の線" data-testid="split-handle"
                    onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); e.preventDefault(); }}
                    onPointerMove={splitMove} />
                </div>
              </div>
            </div>
          ) : <p class="adj-note" data-testid="split-wait">まだ整っていません。少し待ってからもう一度ひらいてください。</p>}
          <div class="adj-row">
            <button class="btn" onClick={resetSplit} data-testid="reset-split">自動に戻す</button>
            <button class="btn primary" onClick={apply} disabled={busy} data-testid="adj-apply-split">この設定で整える</button>
          </div>
        </>
      )}

      {tab === 'mode' && (
        <>
          <p class="adj-note">仕上がりの色を選びます。</p>
          <div class="choice-row c3">
            {MODES.map(([v, t, sub]) => (
              <button key={v} class={'opt dark' + (mode === v ? ' on' : '')} aria-pressed={mode === v} onClick={() => setMode(v)} data-testid={`adj-mode-${v}`}>
                <b>{t}</b><small>{sub}</small>
              </button>
            ))}
          </div>
          <div class="adj-row">
            <button class="btn" onClick={applyAll} disabled={busy} data-testid="adj-mode-all">この本の全ページをこの色にする</button>
            <button class="btn primary" onClick={apply} disabled={busy} data-testid="adj-apply-mode">この設定で整える</button>
          </div>
        </>
      )}
    </main>
  );
}
