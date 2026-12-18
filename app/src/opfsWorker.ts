// OPFS への書き込み専用ワーカー（createWritable が無い Safari 用。createSyncAccessHandle を使う）
interface Msg { id: number; path: string[]; data: Blob; fault?: 'hang' | 'crash' }

self.onmessage = async (e: MessageEvent<Msg>) => {
  const { id, path, data, fault } = e.data;
  if (fault === 'hang') return; // テスト用：返事をしない
  if (fault === 'crash') { setTimeout(() => { throw new Error('fake-worker-crash'); }); return; } // テスト用：ワーカーを落とす
  try {
    let dir = await navigator.storage.getDirectory();
    for (const p of path.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const fh = await dir.getFileHandle(path[path.length - 1], { create: true });
    // createSyncAccessHandle はワーカー内でだけ使える
    const h = await fh.createSyncAccessHandle();
    try {
      const buf = new Uint8Array(await data.arrayBuffer());
      h.truncate(0);
      // write は一部しか書かないことがある。全部書き切るまで続け、進まなければ失敗にする
      let off = 0;
      while (off < buf.length) {
        const n = h.write(buf.subarray(off), { at: off });
        if (!(n > 0)) throw new Error(`書き込みが進みません（${off} / ${buf.length}）`);
        off += n;
      }
      h.flush();
      const size = h.getSize();
      if (size !== buf.length) throw new Error(`保存したサイズが合いません（${size} / ${buf.length}）`);
    } finally {
      h.close();
    }
    (self as unknown as Worker).postMessage({ id, ok: true });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
