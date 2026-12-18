// できたファイルを渡す。共有シートが使えれば共有、だめならダウンロード。
const params = new URLSearchParams(location.search);

export type Delivered = 'share' | 'download' | 'cancel' | 'needs-tap';

export async function deliver(files: File[]): Promise<Delivered> {
  const nav = navigator as Navigator & { canShare?(d: ShareData): boolean };
  if (params.get('noshare') !== '1' && typeof nav.share === 'function' && nav.canShare?.({ files })) {
    try {
      await nav.share({ files });
      return 'share';
    } catch (e) {
      const n = (e as DOMException).name;
      if (n === 'AbortError') return 'cancel';
      if (n === 'NotAllowedError') return 'needs-tap'; // 時間がたって「押した直後」でなくなった。もう一度押してもらう
    }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = url; a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (files.length > 1) await new Promise((r) => setTimeout(r, 250));
  }
  return 'download';
}
