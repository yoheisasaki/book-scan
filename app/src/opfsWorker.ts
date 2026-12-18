// OPFS への書き込み専用ワーカー（createWritable が無い Safari 用。createSyncAccessHandle を使う）
interface Msg { id: number; path: string[]; data: Blob }

self.onmessage = async (e: MessageEvent<Msg>) => {
  const { id, path, data } = e.data;
  try {
    let dir = await navigator.storage.getDirectory();
    for (const p of path.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const fh = await dir.getFileHandle(path[path.length - 1], { create: true });
    // createSyncAccessHandle はワーカー内でだけ使える
    const h = await fh.createSyncAccessHandle();
    try {
      const buf = new Uint8Array(await data.arrayBuffer());
      h.truncate(0);
      h.write(buf, { at: 0 });
      h.flush();
    } finally {
      h.close();
    }
    (self as unknown as Worker).postMessage({ id, ok: true });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
