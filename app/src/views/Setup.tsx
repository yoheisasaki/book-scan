import { useState } from 'preact/hooks';
import type { Nav } from '../App';
import { getSettings, updateSettings } from '../settings';
import { createBook } from '../storage';
import { prepareCapture } from '../gesture';
import type { BookSettings } from '../types';
import { Header } from './common';

function Choice<T extends string>(p: { label: string; value: T; options: [T, string, string][]; onChange(v: T): void; id: string }) {
  return (
    <fieldset class="choice">
      <legend>{p.label}</legend>
      <div class={'choice-row' + (p.options.length === 3 ? ' c3' : '')}>
        {p.options.map(([v, text, sub]) => (
          <button key={v} class={'opt' + (p.value === v ? ' on' : '')} aria-pressed={p.value === v} onClick={() => p.onChange(v)} data-testid={`${p.id}-${v}`}>
            <b>{text}</b><small>{sub}</small>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const defaultTitle = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} の本`;
};

export function Setup({ nav }: { nav: Nav }) {
  const [title, setTitle] = useState('');
  const [s, setS] = useState<BookSettings>({ ...getSettings().last, mode: getSettings().last.mode ?? 'gray' });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof BookSettings>(k: K, v: BookSettings[K]) => setS((o) => ({ ...o, [k]: v }));

  async function start() {
    if (busy) return;
    setBusy(true);
    prepareCapture(s.method === 'handheld');
    updateSettings({ last: s });
    const book = await createBook(title.trim() || defaultTitle(), s);
    nav.go({ v: 'capture', bookId: book.id });
  }

  return (
    <main class="page">
      <Header title="撮る前の設定" back={{ label: 'ホーム', onClick: () => nav.go({ v: 'home' }) }} />
      <label class="field">
        <span>題名（空でもOK）</span>
        <input type="text" value={title} placeholder={defaultTitle()} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} data-testid="title" />
      </label>
      <Choice id="method" label="撮り方" value={s.method} onChange={(v) => set('method', v)}
        options={[['handheld', '手持ち', '手で持ってかざす'], ['tripod', '固定台', '台に置いて撮る']]} />
      <Choice id="layout" label="ページ" value={s.layout} onChange={(v) => set('layout', v)}
        options={[['spread', '見開き', '2ページぶん'], ['single', '片面', '1ページずつ']]} />
      <Choice id="binding" label="とじ方" value={s.binding} onChange={(v) => set('binding', v)}
        options={[['right', '右開き', '縦書きの本'], ['left', '左開き', '横書きの本']]} />
      <Choice id="mode" label="仕上がりの色" value={s.mode} onChange={(v) => set('mode', v)}
        options={[['color', 'カラー', 'そのままの色'], ['gray', 'グレー', 'おすすめ'], ['bw', '白黒', '文字くっきり']]} />
      <button class="btn primary big" onClick={start} disabled={busy} data-testid="start">撮影をはじめる</button>
    </main>
  );
}
