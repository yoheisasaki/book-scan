import { useEffect, useRef, useState } from 'preact/hooks';
import type { Nav, Route } from '../App';
import { CaptureController, type CaptureStatus } from '../capture';
import { getSettings, updateSettings, useSettings } from '../settings';
import { openBook } from '../storage';
import { PERSIST_NOTE, usePersistRisk } from '../hooks';
import { stopMotion } from '../motion';
import { beep } from '../sound';
import { Settings } from './Settings';

type R = Extract<Route, { v: 'capture' }>;

const TEXT: Record<string, string> = {
  flip: 'めくってください',
  hold: '止めてください',
  steady: 'そのまま…',
  shot: '撮りました',
  busy: '保存中…',
};

export function Capture({ nav, r }: { nav: Nav; r: R }) {
  const settings = useSettings();
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<CaptureController | null>(null);
  const [st, setSt] = useState<CaptureStatus | null>(null);
  const [paused, setPaused] = useState(false);
  const [auto, setAuto] = useState(getSettings().autoMode);
  const [flash, setFlash] = useState(0);
  const [undoOpen, setUndoOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [layout, setLayout] = useState<'spread' | 'single'>('spread');
  const soundRef = useRef(settings.sound);
  soundRef.current = settings.sound;

  useEffect(() => {
    let dead = false;
    (async () => {
      const book = await openBook(r.bookId);
      if (dead) return;
      setLayout(book.settings.layout);
      const c = new CaptureController({
        book,
        afterId: r.afterId,
        replaceId: r.replaceId,
        handheld: book.settings.method === 'handheld',
        sensitivity: getSettings().sensitivity,
        waitMs: getSettings().waitMs,
        onStatus: setSt,
        onShutter: () => { setFlash((n) => n + 1); if (soundRef.current) beep(); },
        onReplaced: () => nav.go({ v: 'list', bookId: r.bookId }),
      });
      c.setAuto(getSettings().autoMode);
      ctl.current = c;
      await c.start(host.current!);
      if (dead) c.stop();
    })();
    return () => { dead = true; ctl.current?.stop(); ctl.current = null; stopMotion(); };
  }, []);

  useEffect(() => { ctl.current?.setParams({ sensitivity: settings.sensitivity, waitMs: settings.waitMs }); }, [settings.sensitivity, settings.waitMs]);

  const togglePause = () => { const c = ctl.current; if (!c) return; c.setPaused(!c.paused); setPaused(c.paused); };
  const setMode = (a: boolean) => { const c = ctl.current; if (!c) return; c.setAuto(a); setAuto(a); updateSettings({ autoMode: a }); };

  const phase = st?.phase ?? 'hold';
  const label = paused ? '一時停止中' : !auto ? 'シャッターを押してください' : TEXT[phase] ?? '';
  const stateKey = paused ? 'paused' : !auto ? 'manual' : phase;
  const dbg = st?.debug;
  const risk = usePersistRisk();
  const ar = dbg && dbg.w > 0 ? dbg.w / dbg.h : 0.75; // 映像の縦横比（実際に撮れる範囲）

  return (
    <main class="cap">
      <div class="cam-host">
        {/* 撮れる範囲の全体を、黒い余白つきで見せる。枠・ガイド線は映像の実際の範囲に合わせる */}
        <div class="cam-stage" style={{ '--ar': String(ar) } as never} data-testid="cam-stage">
          <div class="cam-video-host" ref={host} />
          {layout === 'spread' ? <div class="guide-line" /> : <div class="guide-frame" />}
        </div>
      </div>
      <div class="cap-top">
        <div class="count" data-testid="count">{st?.count ?? 0}<small> 枚</small></div>
        <div class={'state s-' + stateKey} data-testid="state" data-state={stateKey} role="status">{label}</div>
        <button class="icon-btn" onClick={() => setShowSettings(true)} aria-label="設定" data-testid="cap-settings">設定</button>
      </div>
      {st?.error && <div class={'cap-error' + (st.saveFailed ? ' big' : '')} data-testid="cap-error" role="alert">{st.error}</div>}
      {st?.lowSpace && <div class="cap-warn" data-testid="low-space">保存できる容量が少なくなっています。不要な本を整理してください。</div>}
      {settings.debug && dbg && (
        <pre class="debug" data-testid="debug">{`差分 ${dbg.diff.toFixed(2)}\nしきい値 ${dbg.threshold.toFixed(2)} 床 ${dbg.floor.toFixed(2)}\n回転 ${dbg.rot.toFixed(1)} 差(前の1枚) ${dbg.novelty === null ? '-' : dbg.novelty.toFixed(1)}\n静止 ${Math.round(dbg.stillMs)}ms 待機 ${dbg.armed ? '撮れる' : 'めくり待ち'}\n${stateKey} ${dbg.w}x${dbg.h} ${dbg.via}`}</pre>
      )}
      {flash > 0 && <div class="flash" key={flash} />}
      <div class="cap-bottom">
        {risk && <div class="cap-note" data-testid="persist-note">{PERSIST_NOTE}</div>}
        <div class="cap-row">
          <button class="thumb-btn" onClick={() => st?.lastId && setUndoOpen(true)} aria-label="直前の1枚" data-testid="last-thumb" disabled={!st?.lastId}>
            {st?.lastThumbUrl ? <img src={st.lastThumbUrl} alt="" /> : <span>-</span>}
          </button>
          <button class="shutter" onClick={() => void ctl.current?.manualShot()} aria-label="シャッター" data-testid="shutter"><span /></button>
          <button class={'pill' + (paused ? ' on' : '')} onClick={togglePause} disabled={!auto} data-testid="pause">{paused ? '再開' : '一時停止'}</button>
        </div>
        <div class="cap-row sub">
          <div class="seg dark">
            <button class={auto ? 'on' : ''} onClick={() => setMode(true)} data-testid="mode-auto">自動</button>
            <button class={!auto ? 'on' : ''} onClick={() => setMode(false)} data-testid="mode-manual">手動</button>
          </div>
          <button class="pill" onClick={() => nav.go({ v: 'list', bookId: r.bookId })} data-testid="to-list">一覧へ</button>
        </div>
      </div>
      {undoOpen && (
        <div class="sheet-back" onClick={() => setUndoOpen(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            {st?.lastThumbUrl && <img class="undo-img" src={st.lastThumbUrl} alt="" />}
            <div class="row">
              <button class="btn" onClick={() => setUndoOpen(false)}>とじる</button>
              <button class="btn danger" onClick={async () => { await ctl.current?.undoLast(); setUndoOpen(false); }} data-testid="undo">この1枚を取り消す</button>
            </div>
          </div>
        </div>
      )}
      {showSettings && <Settings onClose={() => setShowSettings(false)} />}
    </main>
  );
}
