import type { ComponentChildren } from 'preact';

export function Confirm(p: { title: string; body?: string; ok: string; onOk(): void; onCancel(): void; danger?: boolean }) {
  return (
    <div class="sheet-back" data-testid="confirm">
      <div class="sheet">
        <h3>{p.title}</h3>
        {p.body && <p>{p.body}</p>}
        <div class="row">
          <button class="btn" onClick={p.onCancel} data-testid="confirm-cancel">やめる</button>
          <button class={'btn ' + (p.danger ? 'danger' : 'primary')} onClick={p.onOk} data-testid="confirm-ok">{p.ok}</button>
        </div>
      </div>
    </div>
  );
}

export function Header(p: { title: string; back?: { label: string; onClick(): void }; right?: ComponentChildren }) {
  return (
    <header class="bar">
      {p.back ? <button class="btn ghost" onClick={p.back.onClick} data-testid="back">‹ {p.back.label}</button> : <span />}
      <h1>{p.title}</h1>
      <div class="bar-right">{p.right}</div>
    </header>
  );
}

export const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const markLabel = (k: 'blur' | 'dup' | 'unknown' | 'broken') => (k === 'blur' ? 'ぼけ' : k === 'dup' ? '重複' : k === 'broken' ? 'こわれ？' : '未判定');
