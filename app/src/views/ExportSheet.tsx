import { useState } from 'preact/hooks';
import { getBook, updateBookMeta } from '../storage';
import { collectOutputs, ensureProcessed, safeName, ymd } from '../export/outputs';
import { buildPdf } from '../export/pdf';
import { deliver } from '../export/deliver';
import { useBoard } from '../connect';
import { DEFAULT_SEND, GRADES, KINDS, SUBJECTS, TERMS, checkInfo, recentTitles, rememberTitle, sendBook } from '../send/sender';
import type { SendResult } from '../send/sender';
import type { Book, SendInfo } from '../types';

type Mode = 'export' | 'send';

function Seg<T extends string>(p: { value: T; options: [T, string][]; onChange(v: T): void; id: string }) {
  return (
    <div class="seg">
      {p.options.map(([v, t]) => (
        <button key={v} class={p.value === v ? 'on' : ''} aria-pressed={p.value === v} onClick={() => p.onChange(v)} data-testid={`${p.id}-${v}`}>{t}</button>
      ))}
    </div>
  );
}

const hasLog = new URLSearchParams(location.search).get('fake') === '1';
const logExport = (e: unknown) => { if (hasLog) { const w = window as unknown as { __exportLog?: unknown[] }; (w.__exportLog ??= []).push(e); } };

export function ExportSheet({ book, mode, selected, onClose, onChanged }: { book: Book; mode: Mode; selected: string[]; onClose(): void; onChanged(): void }) {
  const conn = useBoard();
  const [scope, setScope] = useState<'all' | 'sel'>(selected.length > 0 ? 'sel' : 'all');
  const [fmt, setFmt] = useState<'pdf' | 'img'>('pdf');
  const [info, setInfo] = useState<SendInfo>({ ...DEFAULT_SEND, ...(book.send ?? {}) });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<File[] | null>(null);
  const set = (p: Partial<SendInfo>) => { setErr(null); setInfo((x) => ({ ...x, ...p })); };
  const ids = scope === 'sel' ? selected : null;
  const targetIds = () => (ids ?? book.pages.filter((p) => !p.trashed).map((p) => p.id));

  async function prepare(): Promise<boolean> {
    await ensureProcessed(book.id, targetIds(), (n) => setBusy(n > 0 ? `整えています　残り ${n} 枚` : '準備しています…'));
    return true;
  }
  const origNote = (n: number) => (n > 0 ? `（${n} ページは整えられなかったので、撮ったままの画像を使いました）` : '');

  async function runExport() {
    setErr(null); setMsg(null);
    try {
      await prepare();
      setBusy('書き出しています…');
      const b = await getBook(book.id);
      const items = await collectOutputs(b, ids);
      if (items.length === 0) { setBusy(null); setErr('書き出すページがありません。'); return; }
      const nOrig = new Set(items.filter((i) => i.fromOrig).map((i) => i.pageId)).size;
      const day = ymd(), base = safeName(book.title);
      let files: File[];
      if (fmt === 'pdf') {
        const pdf = await buildPdf(items, (d, t) => setBusy(`PDF を作っています… ${d} / ${t}`));
        files = [new File([pdf], `${base}_${day}.pdf`, { type: 'application/pdf' })];
      } else {
        files = items.map((it, i) => new File([it.blob], `${base}_${day}_${String(i + 1).padStart(3, '0')}.${it.mime === 'image/png' ? 'png' : 'jpg'}`, { type: it.mime }));
      }
      logExport({ files: files.map((f) => ({ name: f.name, size: f.size, type: f.type })), orig: nOrig });
      setBusy('渡しています…');
      const r = await deliver(files);
      setBusy(null);
      if (r === 'needs-tap') { setPending(files); setMsg('できました。下のボタンで保存・共有してください。' + origNote(nOrig)); return; }
      if (r === 'cancel') { setMsg('とりやめました。もう一度「書き出す」を押せます。'); return; }
      await updateBookMeta(book.id, (bk) => { bk.exportedAt = Date.now(); });
      onChanged();
      setMsg((r === 'share' ? '共有の画面に渡しました。' : 'ダウンロードしました。') + origNote(nOrig));
    } catch (e) {
      setBusy(null); setErr('書き出せませんでした：' + (e instanceof Error ? e.message : String(e)));
    }
  }

  async function runSend() {
    setErr(null); setMsg(null);
    const bad = checkInfo(info);
    if (bad) { setErr(bad); return; }
    if (!conn) { setErr('学習ボードにつながっていません。'); return; }
    try {
      await updateBookMeta(book.id, (bk) => { bk.send = info; });
      rememberTitle(info.title.trim());
      await prepare();
      setBusy('送っています…');
      const r: SendResult = await sendBook(book.id, ids, info, conn, (d, t) => setBusy(`送っています… ${d} / ${t}`));
      setBusy(null);
      onChanged();
      const parts = [`${r.sent} 枚送りました` + (r.before > 0 ? `（${r.before} 枚は前に送り済み）` : '')];
      if (r.error) parts.push(`残り ${r.failed} 枚は送れていません：${r.error} もう一度押すと、続きから送ります。`);
      if (r.origPages > 0) parts.push(`${r.origPages} ページは整えられなかったので、撮ったままの画像を送りました。`);
      if (r.error) setErr(parts.join('\n')); else setMsg(parts.join('\n'));
    } catch (e) {
      setBusy(null); setErr('送れませんでした：' + (e instanceof Error ? e.message : String(e)));
    }
  }

  const titles = recentTitles();
  const scopeSeg = (
    <div class="set-row"><span>どのページ</span>
      <Seg<'all' | 'sel'> id="scope" value={scope} options={[['all', '全ページ'], ['sel', `選んだ ${selected.length} 枚`]]} onChange={(v) => { if (v === 'all' || selected.length > 0) setScope(v); }} /></div>
  );

  return (
    <div class="sheet-back" data-testid={mode === 'export' ? 'export-sheet' : 'send-sheet'}>
      <div class="sheet tall">
        <h3>{mode === 'export' ? '書き出す' : '学習ボードへ送る'}</h3>
        {scopeSeg}
        {mode === 'export' && (
          <div class="set-row"><span>形</span>
            <Seg<'pdf' | 'img'> id="fmt" value={fmt} options={[['pdf', 'PDF（1ファイル）'], ['img', '画像（1ページ1枚）']]} onChange={setFmt} /></div>
        )}
        {mode === 'send' && (
          <>
            <div class="row3">
              <label class="field"><span>学年</span><select value={info.grade} onChange={(e) => set({ grade: (e.target as HTMLSelectElement).value })} data-testid="f-grade">{GRADES.map((g) => <option key={g}>{g}</option>)}</select></label>
              <label class="field"><span>時期</span><select value={info.term} onChange={(e) => set({ term: (e.target as HTMLSelectElement).value })} data-testid="f-term">{TERMS.map((g) => <option key={g}>{g}</option>)}</select></label>
              <label class="field"><span>教科</span><select value={info.subject} onChange={(e) => set({ subject: (e.target as HTMLSelectElement).value })} data-testid="f-subject">{SUBJECTS.map((g) => <option key={g}>{g}</option>)}</select></label>
            </div>
            <div class="set-row"><span>種類</span>
              <Seg<string> id="kind" value={info.kind} options={KINDS.map((k) => [k, k] as [string, string])} onChange={(v) => set({ kind: v })} /></div>
            <label class="field"><span>教材名（必ず入れる）</span>
              <input type="text" maxLength={40} list="titles" value={info.title} onInput={(e) => set({ title: (e.target as HTMLInputElement).value })} placeholder="例：練成問題集" data-testid="f-title" />
              <datalist id="titles">{titles.map((t) => <option key={t} value={t} />)}</datalist></label>
            <div class="row3">
              <label class="field"><span>授業回（あれば）</span><input type="text" inputMode="numeric" value={info.lesson} onInput={(e) => set({ lesson: (e.target as HTMLInputElement).value })} data-testid="f-lesson" /></label>
              <label class="field"><span>開始ページ（あれば）</span><input type="text" inputMode="numeric" value={info.startPage} onInput={(e) => set({ startPage: (e.target as HTMLInputElement).value })} data-testid="f-start" /></label>
            </div>
            {info.kind === '解答・解説' && (
              <label class="field"><span>対応する問題のページ（あれば）</span>
                <input type="text" value={info.qpages} onInput={(e) => set({ qpages: (e.target as HTMLInputElement).value })} placeholder="例：73,74" data-testid="f-qpages" /></label>
            )}
          </>
        )}
        {busy && <div class="proc-progress" data-testid="export-busy">{busy}</div>}
        {err && <div class="notice" data-testid="export-error" style={{ whiteSpace: 'pre-line' }}>{err}</div>}
        {msg && <div class="notice ok" data-testid="export-msg" style={{ whiteSpace: 'pre-line' }}>{msg}</div>}
        {pending && <button class="btn primary" data-testid="export-share" onClick={async () => { const r = await deliver(pending); if (r !== 'cancel') { setPending(null); await updateBookMeta(book.id, (bk) => { bk.exportedAt = Date.now(); }); onChanged(); } }}>保存・共有する</button>}
        <div class="row">
          <button class="btn" onClick={onClose} disabled={!!busy} data-testid="export-close">とじる</button>
          <button class="btn primary" onClick={mode === 'export' ? runExport : runSend} disabled={!!busy} data-testid="export-go">{mode === 'export' ? '書き出す' : '送る'}</button>
        </div>
      </div>
    </div>
  );
}
