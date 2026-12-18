import { useEffect, useState } from 'preact/hooks';
import { updateSettings, useSettings } from '../settings';
import { estimate, persistOnce, writerMode } from '../storage';
import type { Sensitivity } from '../core/autoShutter';
import type { ColorMode } from '../types';
import { setBoard, useBoard, validBoardUrl } from '../connect';

function Seg<T extends string | number>(p: { value: T; options: [T, string][]; onChange(v: T): void; id: string }) {
  return (
    <div class="seg">
      {p.options.map(([v, t]) => (
        <button key={String(v)} class={p.value === v ? 'on' : ''} aria-pressed={p.value === v} onClick={() => p.onChange(v)} data-testid={`${p.id}-${v}`}>{t}</button>
      ))}
    </div>
  );
}

export function Settings({ onClose }: { onClose(): void }) {
  const s = useSettings();
  const [persist, setPersist] = useState('確認中…');
  const [quota, setQuota] = useState('');
  const conn = useBoard();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [cerr, setCerr] = useState('');
  useEffect(() => {
    persistOnce().then((r) => setPersist(r === 'granted' ? '許可された' : r === 'denied' ? '許可されなかった（容量が足りなくなると消される可能性があります）' : 'この端末では使えない'));
    estimate().then((e) => e && setQuota(`${(e.usage / 1048576).toFixed(0)} MB 使用 / 上限の目安 ${(e.quota / 1073741824).toFixed(1)} GB`));
  }, []);
  return (
    <div class="sheet-back" data-testid="settings">
      <div class="sheet tall">
        <h3>設定</h3>
        <div class="set-row"><span>撮影の音</span>
          <Seg id="sound" value={s.sound ? 'on' : 'off'} options={[['on', 'ON'], ['off', 'OFF']]} onChange={(v) => updateSettings({ sound: v === 'on' })} /></div>
        <div class="set-row"><span>感度（止まったと見なす厳しさ）</span>
          <Seg<Sensitivity> id="sens" value={s.sensitivity} options={[['dull', 'にぶい'], ['normal', 'ふつう'], ['sharp', 'するどい']]} onChange={(v) => updateSettings({ sensitivity: v })} /></div>
        <div class="set-row"><span>止まってから撮るまでの待ち時間</span>
          <Seg id="wait" value={s.waitMs} options={[[300, '0.3秒'], [500, '0.5秒'], [1000, '1.0秒']]} onChange={(v) => updateSettings({ waitMs: v })} /></div>
        <div class="set-row"><span>新しい本の仕上がりの色</span>
          <Seg<ColorMode> id="newmode" value={s.last.mode ?? 'gray'} options={[['color', 'カラー'], ['gray', 'グレー'], ['bw', '白黒']]} onChange={(v) => updateSettings({ last: { ...s.last, mode: v } })} /></div>
        <div class="set-row"><span>デバッグ表示（調整用）</span>
          <Seg id="debug" value={s.debug ? 'on' : 'off'} options={[['on', 'ON'], ['off', 'OFF']]} onChange={(v) => updateSettings({ debug: v === 'on' })} /></div>
        <div class="set-row"><span>学習ボードにつなぐ</span>
          {conn ? (
            <>
              <div class="info" data-testid="board-connected">つながっています。（アドレスと合言葉はこの端末にだけ保存されています）</div>
              <button class="btn" onClick={() => setBoard(null)} data-testid="board-disconnect">つなぐのをやめる</button>
            </>
          ) : (
            <>
              <label class="field"><span>ボードのアドレス</span><input type="url" value={url} onInput={(e) => setUrl((e.target as HTMLInputElement).value)} placeholder="https://script.google.com/…/exec" data-testid="board-url" /></label>
              <label class="field"><span>合言葉</span><input type="password" value={key} onInput={(e) => setKey((e.target as HTMLInputElement).value)} data-testid="board-key" /></label>
              {cerr && <div class="notice">{cerr}</div>}
              <button class="btn" data-testid="board-save" onClick={() => {
                if (!validBoardUrl(url) || !key.trim()) { setCerr('アドレスと合言葉を入れてください。'); return; }
                setBoard({ url: url.trim(), key: key.trim() }); setCerr(''); setKey('');
              }}>つなぐ</button>
            </>
          )}
        </div>
        <div class="info">
          <div>データの保護（persist）：<span data-testid="persist">{persist}</span></div>
          <div>容量：{quota || '不明'}</div>
          <div>保存方式：{writerMode() === 'writable' ? 'createWritable' : 'ワーカー'}</div>
        </div>
        <button class="btn primary" onClick={onClose} data-testid="settings-close">とじる</button>
      </div>
    </div>
  );
}
