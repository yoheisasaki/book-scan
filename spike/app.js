'use strict';
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('時間切れ（' + what + 'が' + ms / 1000 + '秒以内に来ない）')), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
const fmt = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? n.toFixed(d) : String(n));
const TITLES = { env: '1. 環境', cam: '2. カメラ映像', photo: '3. 静止画', input: '4. 標準カメラ', cv: '5. OpenCV.js', wake: '6. スリープ防止', perm: '7. カメラ許可', storage: '8. 端末内保存', motion: '9. 傾きセンサー', still: '10. 静止検知' };
const results = {};          // id -> {ok, rows, error}
const state = { stream: null, bigBlob: null, bigLabel: '', abort: false, liveStill: false, dialog: null };

function setStatus(id, t) { const s = document.querySelector('#t-' + id + ' .status'); if (s) s.textContent = t; }
function render(id) {
  const r = results[id], box = document.querySelector('#t-' + id + ' .res');
  if (!box) return;
  if (!r) { box.className = 'res'; box.innerHTML = ''; return; }
  if (!r.ok) { box.className = 'res ng'; box.textContent = 'できなかった：' + r.error; return; }
  box.className = 'res ok';
  const tb = document.createElement('table');
  for (const [k, v] of r.rows) { const tr = tb.insertRow(); tr.insertCell().textContent = k; tr.insertCell().textContent = v; }
  box.innerHTML = ''; box.appendChild(tb);
}
function ok(id, rows) { results[id] = { ok: true, rows: rows.map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]) }; render(id); }
function ng(id, e) { results[id] = { ok: false, error: String((e && e.message) || e) }; render(id); }
// ボタンを「落ちない」ように包む
function wire(btnId, id, fn) {
  $(btnId).addEventListener('click', async () => {
    const b = $(btnId); b.disabled = true; setStatus(id, '実行中…');
    try { await fn(); setStatus(id, ''); } catch (e) { ng(id, e); setStatus(id, ''); }
    b.disabled = false;
  });
}

// ---- 1 環境
wire('btn-env', 'env', async () => {
  const mq = (q) => { try { return matchMedia(q).matches; } catch (e) { return '不明'; } };
  ok('env', [
    ['userAgent', navigator.userAgent],
    ['画面(screen)', screen.width + 'x' + screen.height],
    ['表示領域(inner)', innerWidth + 'x' + innerHeight],
    ['devicePixelRatio', devicePixelRatio],
    ['ホーム画面アプリ(display-mode:standalone)', mq('(display-mode: standalone)')],
    ['navigator.standalone', navigator.standalone === undefined ? '未対応' : navigator.standalone],
    ['isSecureContext', isSecureContext],
    ['hardwareConcurrency', navigator.hardwareConcurrency ?? '不明'],
    ['deviceMemory(GB)', navigator.deviceMemory ?? '未対応'],
  ]);
});

// ---- カメラ共通
function stopStream() { if (state.stream) { state.stream.getTracks().forEach((t) => t.stop()); state.stream = null; } $('preview').srcObject = null; }
async function openCamera() {
  stopStream();
  const attempts = [[4032, 3024], [3840, 2160], [1920, 1080]];
  let best = null; const log = [];
  for (const [w, h] of attempts) {
    let s;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: w }, height: { ideal: h } } });
    } catch (e) { log.push(w + 'x' + h + ' → 失敗: ' + (e.name || e)); continue; }
    const st = s.getVideoTracks()[0].getSettings();
    log.push(w + 'x' + h + ' → ' + st.width + 'x' + st.height);
    if (!best || st.width * st.height > best.area) { if (best) best.s.getTracks().forEach((t) => t.stop()); best = { s, area: st.width * st.height }; }
    else s.getTracks().forEach((t) => t.stop());
    if (st.width >= w * 0.95) break;
  }
  if (!best) throw new Error('どの解像度でもカメラを開けませんでした（' + log.join(' / ') + '）');
  state.stream = best.s;
  const v = $('preview'); v.srcObject = best.s;
  try { await v.play(); } catch (e) { stopStream(); throw new Error('映像の再生に失敗（' + (e.name || '') + ' ' + (e.message || '') + '）'); }
  try { await withTimeout(new Promise((r) => { if (v.videoWidth) r(); else v.onloadedmetadata = r; }), 10000, '映像情報'); } catch (e) { stopStream(); throw e; }
  return log;
}
async function ensureStream() { if (!state.stream || !state.stream.active) await openCamera(); return state.stream.getVideoTracks()[0]; }
$('btn-camstop').addEventListener('click', stopStream);

wire('btn-cam', 'cam', async () => {
  const log = await openCamera();
  const track = state.stream.getVideoTracks()[0];
  const st = track.getSettings();
  let caps = {}; try { caps = track.getCapabilities ? track.getCapabilities() : null; } catch (e) { caps = null; }
  const v = $('preview');
  const t0 = performance.now();
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  const x = c.getContext('2d'); x.drawImage(v, 0, 0);
  const tDraw = performance.now() - t0;
  const t1 = performance.now(); x.getImageData(0, 0, c.width, c.height); const tRead = performance.now() - t1;
  const rng = (o) => (o ? JSON.stringify(o) : 'なし');
  ok('cam', [
    ['試した順と結果', log.join(' | ')],
    ['getSettings 解像度', st.width + 'x' + st.height],
    ['getSettings フレームレート', st.frameRate ?? '不明'],
    ['getSettings focusMode/zoom/torch', JSON.stringify({ focusMode: st.focusMode, zoom: st.zoom, torch: st.torch })],
    ['getCapabilities width.max', caps && caps.width ? caps.width.max : (caps === null ? '未対応' : 'なし')],
    ['getCapabilities height.max', caps && caps.height ? caps.height.max : (caps === null ? '未対応' : 'なし')],
    ['focusMode', caps ? rng(caps.focusMode) : '未対応'],
    ['torch', caps ? rng(caps.torch) : '未対応'],
    ['zoom', caps ? rng(caps.zoom) : '未対応'],
    ['canvasの実際の画素数', c.width + 'x' + c.height],
    ['1コマ描画(ms)', fmt(tDraw, 1)],
    ['画素読み出し(ms)', fmt(tRead, 1)],
  ]);
});

// ---- 3 静止画
async function bmpSize(blob) { const b = await createImageBitmap(blob); const s = b.width + 'x' + b.height; return { b, s }; }
function keepBig(blob, w, h, label) { if (!state.bigBlob || w * h > state.bigBlob.px) state.bigBlob = Object.assign(blob, { px: w * h }), state.bigLabel = label + ' ' + w + 'x' + h; }
wire('btn-photo', 'photo', async () => {
  const rows = [['ImageCapture', typeof ImageCapture !== 'undefined' ? 'あり' : 'なし']];
  if (typeof ImageCapture === 'undefined') { results.photo = { ok: false, error: 'このブラウザには ImageCapture がありません' }; render('photo'); return; }
  const track = await ensureStream();
  const ic = new ImageCapture(track);
  let opts;
  try {
    const pc = await ic.getPhotoCapabilities();
    rows.push(['getPhotoCapabilities imageWidth', JSON.stringify(pc.imageWidth)]);
    rows.push(['getPhotoCapabilities imageHeight', JSON.stringify(pc.imageHeight)]);
    if (pc.imageWidth && pc.imageHeight) opts = { imageWidth: pc.imageWidth.max, imageHeight: pc.imageHeight.max };
  } catch (e) { rows.push(['getPhotoCapabilities', '失敗: ' + e.message]); }
  rows.push(['takePhoto 指定', opts ? JSON.stringify(opts) : '指定なし']);
  let okCount = 0;
  for (let i = 1; i <= 3; i++) {
    setStatus('photo', i + '/3 枚目…');
    const t0 = performance.now();
    const tries = opts ? [['最大サイズ指定', opts], ['指定なし', undefined]] : [['指定なし', undefined]];
    const errs = [];
    let done = false;
    for (const [lab, o] of tries) {
      try {
        const blob = await ic.takePhoto(o);
        const ms = performance.now() - t0;
        const { b, s } = await bmpSize(blob); const w = b.width, h = b.height; b.close();
        rows.push(['撮影' + i, s + ' / ' + (blob.size / 1048576).toFixed(2) + 'MB / ' + fmt(ms) + 'ms / ' + blob.type + ' / 成功した指定：' + lab + (errs.length ? '（先に失敗：' + errs.join('、') + '）' : '')]);
        keepBig(blob, w, h, 'takePhoto');
        okCount++; done = true; break;
      } catch (e) { errs.push(lab + ' → ' + (e.message || e.name || e)); }
    }
    if (!done) rows.push(['撮影' + i, 'できなかった：' + errs.join(' / ')]);
  }
  if (!okCount) { results.photo = { ok: false, error: '3回とも撮影に失敗（' + rows.filter((r) => /^撮影/.test(r[0])).map((r) => r[1].replace('できなかった：', '')).join(' // ') + '）' }; render('photo'); return; }
  ok('photo', rows);
});

// ---- 4 標準カメラ
$('input-file').addEventListener('change', async (ev) => {
  const f = ev.target.files && ev.target.files[0]; if (!f) return;
  try {
    const t0 = performance.now(); const { b, s } = await bmpSize(f); const ms = performance.now() - t0; const w = b.width, h = b.height; b.close();
    keepBig(f, w, h, 'input');
    ok('input', [['画素数', s], ['バイト数', (f.size / 1048576).toFixed(2) + 'MB'], ['種類', f.type], ['デコード(ms)', fmt(ms)]]);
  } catch (e) { ng('input', e); }
});

// ---- 5 OpenCV
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src + ' を読めません')); document.head.appendChild(s); }); }
const heap = () => (performance.memory ? performance.memory.usedJSHeapSize : null);
const mb = (n) => (n == null ? '取れない' : (n / 1048576).toFixed(0) + 'MB');
async function getSourceImage() {
  if (state.bigBlob) {
    const b = await createImageBitmap(state.bigBlob);
    let w = b.width, h = b.height; const MAXPX = 16000000;
    if (w * h > MAXPX) { const k = Math.sqrt(MAXPX / (w * h)); w = Math.floor(w * k); h = Math.floor(h * k); }
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(b, 0, 0, w, h); b.close();
    return { img: x.getImageData(0, 0, w, h), label: state.bigLabel + (w * h === state.bigBlob.px ? '' : '（iOSのcanvas上限のため' + w + 'x' + h + 'に縮小）') };
  }
  return { img: CVCORE.makeSynthetic(4032, 3024), label: '合成画像 4032x3024（3/4で撮った写真が無かったため）' };
}
function stageRows(prefix, r) { return Object.entries(r.times).map(([k, v]) => [prefix + k + '(ms)', fmt(v)]).concat([[prefix + '四角形検出', r.found ? 'できた' : '見つからず全面で代用'], [prefix + '輪郭数/出力', r.contours + ' / ' + r.out]]); }
function repeatRows(prefix, arr, heaps, wasms) {
  const first = arr[0], last = arr[arr.length - 1], mx = Math.max(...arr);
  return [[prefix + '10回の合計時間(ms)', arr.map((v) => fmt(v)).join(', ')], [prefix + '最初→最後', fmt(first) + ' → ' + fmt(last) + 'ms（' + fmt(last / first, 2) + '倍、最大' + fmt(mx) + 'ms）'], [prefix + 'JSメモリ 最初→最後', heaps[0] == null ? '取れない（この端末では JS メモリ量を測れない）' : mb(heaps[0]) + ' → ' + mb(heaps[heaps.length - 1])], [prefix + 'OpenCV Wasmヒープ 実行前→最後', wasms[0] == null ? '取れない' : mb(wasms[0]) + ' → ' + mb(wasms[wasms.length - 1])]];
}
wire('btn-cv', 'cv', async () => {
  const rows = []; const flush = () => ok('cv', rows);
  setStatus('cv', '画像を用意中…');
  const { img, label } = await getSourceImage();
  rows.push(['対象画像', label]);
  // メイン
  setStatus('cv', 'メインスレッド：OpenCV 読み込み中…');
  const t0 = performance.now();
  await loadScript('vendor/opencv.js');
  const { cv } = await CVCORE.loadCV();
  rows.push(['メイン 読み込み(ms)', fmt(performance.now() - t0)]);
  flush();
  setStatus('cv', 'メインスレッド：1回目…');
  await sleep(30);
  let r = CVCORE.pipeline(cv, img);
  rows.push(...stageRows('メイン ', r)); flush();
  const arrM = [], hM = [], wM = [CVCORE.wasmHeap(cv)];
  for (let i = 0; i < 10; i++) { setStatus('cv', 'メイン 繰り返し ' + (i + 1) + '/10'); await sleep(30); arrM.push(CVCORE.pipeline(cv, img).times['合計']); hM.push(heap()); wM.push(CVCORE.wasmHeap(cv)); }
  rows.push(...repeatRows('メイン ', arrM, hM, wM)); flush();
  // Worker
  setStatus('cv', 'Worker：読み込み中…');
  const wk = new Worker('worker.js');
  const call = (msg, tr) => new Promise((res, rej) => { wk.onmessage = (e) => (e.data.type === 'error' ? rej(new Error('Worker: ' + e.data.error)) : res(e.data)); wk.onerror = (e) => rej(new Error('Worker エラー: ' + (e.message || '読み込み失敗'))); wk.postMessage(msg, tr || []); });
  const callT = (msg, tr, what) => withTimeout(call(msg, tr), 60000, 'Worker の応答（' + what + '）');
  try {
    const t1 = performance.now();
    const ini = await callT({ type: 'init' }, null, '読み込み');
    rows.push(['Worker 読み込み(ms)', fmt(performance.now() - t1) + '（OpenCV初期化 ' + fmt(ini.ms) + '）']);
    const nbytes = img.data.buffer.byteLength;
    const tx0 = performance.now();
    await callT({ type: 'setimage', buf: img.data.buffer, width: img.width, height: img.height }, [img.data.buffer], '画像の受け渡し');
    rows.push(['Worker への転送＋復元(ms)（処理時間とは別。' + mb(nbytes) + '）', fmt(performance.now() - tx0, 1)]);
    setStatus('cv', 'Worker：1回目…');
    let wr = await callT({ type: 'run' }, null, '1回目');
    rows.push(...stageRows('Worker ', wr.r)); flush();
    const arrW = [], hW = [], wW = [ini.wasm];
    for (let i = 0; i < 10; i++) { setStatus('cv', 'Worker 繰り返し ' + (i + 1) + '/10'); const o = await callT({ type: 'run' }, null, '繰り返し'); arrW.push(o.r.times['合計']); hW.push(o.heap); wW.push(o.wasm); }
    rows.push(...repeatRows('Worker ', arrW, hW, wW));
  } catch (e) { rows.push(['Worker', 'できなかった：' + e.message]); }
  finally { wk.terminate(); }
  flush();
});

// ---- 6 wake lock
wire('btn-wake', 'wake', async () => {
  if (!navigator.wakeLock) { results.wake = { ok: false, error: 'navigator.wakeLock がありません' }; render('wake'); return; }
  const t0 = performance.now();
  const l = await navigator.wakeLock.request('screen');
  const ms = performance.now() - t0; const type = l.type, rel0 = l.released;
  await sleep(1000); await l.release();
  ok('wake', [['request', '成功'], ['type', type], ['取得(ms)', fmt(ms, 1)], ['取得直後 released', rel0], ['release後 released', l.released]]);
});

// ---- 7 camera permission
function permRows() { const r = [['人の観察：許可ダイアログ', state.dialog === null ? '未回答' : (state.dialog ? '出た' : '出なかった')]]; return r; }
wire('btn-perm', 'perm', async () => {
  let st;
  if (!navigator.permissions || !navigator.permissions.query) st = '未対応（permissions.query が無い）';
  else { try { st = (await navigator.permissions.query({ name: 'camera' })).state; } catch (e) { st = '未対応（' + (e.message || e.name) + '）'; } }
  ok('perm', [['permissions.query camera', st], ...permRows()]);
});
for (const [id, v] of [['btn-dlg-yes', true], ['btn-dlg-no', false]]) $(id).addEventListener('click', () => {
  state.dialog = v;
  const base = results.perm && results.perm.ok ? results.perm.rows.filter((r) => !r[0].startsWith('人の観察')) : [];
  ok('perm', [...base, ...permRows()]);
});

// ---- 8 storage
const TMP = 'spike-test';
const MAXN = 200, FILE_MB = 3;
async function leftover() { // 残っている試験ファイルの数（OPFS, IndexedDB）
  const r = { opfs: 0, idb: 0, idbKnown: true };
  try {
    const root = await navigator.storage.getDirectory();
    let d = null; try { d = await root.getDirectoryHandle(TMP); } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    if (d) { r.opfs = 1; for await (const k of d.keys()) r.opfs++; r.opfs--; if (r.opfs < 0) r.opfs = 0; r.dirExists = true; }
  } catch (e) { r.opfs = 0; }
  try {
    if (indexedDB.databases) {
      const dbs = await indexedDB.databases();
      if (dbs.some((x) => x.name === TMP)) {
        r.idb = await new Promise((res) => { const q = indexedDB.open(TMP); q.onsuccess = () => { const db = q.result; try { if (!db.objectStoreNames.contains('b')) { db.close(); return res(0); } const c = db.transaction('b').objectStore('b').count(); c.onsuccess = () => { db.close(); res(c.result); }; c.onerror = () => { db.close(); res(0); }; } catch (e) { db.close(); res(0); } }; q.onerror = () => res(0); q.onblocked = () => res(0); });
        r.idbExists = true;
      }
    } else r.idbKnown = false;
  } catch (e) { r.idbKnown = false; }
  return r;
}
async function removeAll(dbHandle) { // OPFS と IndexedDB の両方を必ず消す。戻り値は消し残しの説明（空なら全部消えた）
  const errs = [];
  try { const root = await navigator.storage.getDirectory(); await root.removeEntry(TMP, { recursive: true }); } catch (e) { if (e.name !== 'NotFoundError') errs.push('OPFS 削除失敗: ' + (e.message || e.name)); }
  try { if (dbHandle) dbHandle.close(); } catch (e) {}
  try {
    await withTimeout(new Promise((res, rej) => { const q = indexedDB.deleteDatabase(TMP); q.onsuccess = res; q.onerror = () => rej(q.error || new Error('削除エラー')); q.onblocked = () => {}; }), 8000, 'IndexedDB 削除');
  } catch (e) { errs.push('IndexedDB 削除失敗: ' + (e.message || e.name)); }
  const left = await leftover();
  const parts = [];
  if (left.dirExists) parts.push('OPFS フォルダが残っている（ファイル ' + left.opfs + ' 個）');
  if (left.idbExists) parts.push('IndexedDB が残っている（' + left.idb + ' 個）');
  return { errs, left, text: errs.concat(parts).join(' / ') };
}
// 起動時：前回の試験の残りを消す
window.__boot = (async () => {
  const box = $('storage-boot');
  try {
    if (!navigator.storage || !navigator.storage.getDirectory) return { n: 0 };
    const l = await leftover();
    if (!l.dirExists && !l.idbExists) return { n: 0 };
    const n = l.opfs + l.idb;
    const r = await removeAll(null);
    const msg = r.text ? '前回の残り ' + n + ' 個を消そうとしましたが、消し残しがあります：' + r.text : '前回の残り ' + n + ' 個を消しました';
    box.textContent = msg; return { n, msg, clean: !r.text };
  } catch (e) { box.textContent = '前回の残りの確認に失敗：' + (e.message || e.name); return { n: -1, error: String(e.message || e) }; }
})();

$('btn-storage-stop').addEventListener('click', () => { state.abort = true; });
wire('btn-storage', 'storage', async () => {
  state.abort = false;
  await window.__boot;
  const rows = [];
  if (!navigator.storage) { results.storage = { ok: false, error: 'navigator.storage がありません' }; render('storage'); return; }
  const getRemain = async () => { try { const e = await navigator.storage.estimate(); return e && e.quota != null ? Math.max(0, e.quota - (e.usage || 0)) : null; } catch (e) { return null; } };
  const est0 = navigator.storage.estimate ? await navigator.storage.estimate() : null;
  rows.push(['estimate 前', est0 ? 'usage ' + mb(est0.usage) + ' / quota ' + mb(est0.quota) : '未対応']);
  let persisted = '未対応';
  if (navigator.storage.persist) { try { persisted = (await navigator.storage.persist()) ? '許可された' : '許可されず'; } catch (e) { persisted = '失敗: ' + e.message; } }
  rows.push(['persist()', persisted]);
  const fileBytes = FILE_MB * 1024 * 1024 + 2;
  const capByRemain = (remain) => (remain == null ? 20 : Math.floor(remain / 2 / fileBytes));
  let N = Math.min(MAXN, capByRemain(est0 ? Math.max(0, est0.quota - (est0.usage || 0)) : null));
  if (N < 1) { results.storage = { ok: false, error: '端末の残り枠が少なすぎるので測りませんでした（残り ' + mb(est0 && est0.quota - est0.usage) + '）' }; render('storage'); return; }
  const limited = N < MAXN;
  const base = new Uint8Array(FILE_MB * 1024 * 1024); const chunk = new Uint8Array(65536);
  crypto.getRandomValues(chunk); for (let o = 0; o < base.length; o += chunk.length) base.set(chunk.subarray(0, Math.min(chunk.length, base.length - o)), o);
  let okN = 0, failMsg = '', backend = 'OPFS', dir = null, db = null;
  let t0 = performance.now(), sec = 0, est1 = null, cleanup = null;
  try {
    try {
      const root = await navigator.storage.getDirectory();
      dir = await root.getDirectoryHandle(TMP, { create: true });
      const fh = await dir.getFileHandle('probe', { create: true });
      if (!fh.createWritable) throw new Error('createWritable 未対応');
      const w = await fh.createWritable(); await w.write(new Blob([base.subarray(0, 10)])); await w.close();
    } catch (e) { rows.push(['OPFS', '使えない（' + (e.message || e.name) + '）→ IndexedDB で測定']); backend = 'IndexedDB'; dir = null; }
    if (backend === 'IndexedDB') {
      db = await new Promise((res, rej) => { const q = indexedDB.open(TMP, 1); q.onupgradeneeded = () => q.result.createObjectStore('b'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error || new Error('IndexedDB を開けません')); });
    }
    t0 = performance.now();
    for (let i = 0; i < N; i++) {
      if (state.abort) { failMsg = '途中で止めた'; break; }
      if (i === 10 && N > 10) { // まず10個書いて、残り枠を見直す
        const rem = await getRemain();
        if (rem != null) { const n2 = Math.min(N, 10 + Math.floor(rem / 2 / fileBytes)); if (n2 < N) { N = Math.max(10, n2); } }
      }
      const blob = new Blob([new Uint8Array([i & 255, i >> 8]), base], { type: 'image/jpeg' });
      if (backend === 'OPFS') {
        const f = await dir.getFileHandle('p' + i, { create: true }); const w = await f.createWritable(); await w.write(blob); await w.close();
      } else {
        await new Promise((res, rej) => { const tx = db.transaction('b', 'readwrite'); tx.objectStore('b').put(blob, 'p' + i); tx.oncomplete = res; tx.onerror = () => rej(tx.error || new Error('書き込みエラー')); tx.onabort = () => rej(tx.error || new Error('中断')); });
      }
      okN++;
      if (i % 5 === 0) setStatus('storage', backend + ' 書き込み ' + (i + 1) + '/' + N);
    }
    sec = (performance.now() - t0) / 1000;
    try { est1 = await navigator.storage.estimate(); } catch (e) {}
  } catch (e) { failMsg = (e.name || '') + ' ' + (e.message || ''); sec = (performance.now() - t0) / 1000; }
  finally {
    setStatus('storage', '後片付け中…');
    cleanup = await removeAll(db);
  }
  rows.push(['保存先', backend]);
  if (limited || N < MAXN) rows.push(['件数の制限', '残り枠が少ないので ' + N + ' 個で測りました（上限 ' + MAXN + ' 個、残り枠の半分まで）']);
  rows.push(['成功数', okN + '/' + N + (failMsg ? '（' + failMsg + '）' : '')]);
  rows.push(['所要(秒)', fmt(sec, 1)]);
  rows.push(['estimate 後', est1 ? 'usage ' + mb(est1.usage) + ' / quota ' + mb(est1.quota) : '未対応']);
  rows.push(['後片付け', cleanup.text ? '消し残しあり：' + cleanup.text : (cleanup.left.idbKnown === false ? '消した（IndexedDB の残りは確認できない端末）' : '全部消した（OPFS・IndexedDB とも 0 個を確認）')]);
  ok('storage', rows);
});

// ---- 9 motion
wire('btn-motion', 'motion', async () => {
  if (typeof DeviceMotionEvent === 'undefined') { results.motion = { ok: false, error: 'DeviceMotionEvent がありません' }; render('motion'); return; }
  let perm = '不要（requestPermission なし）';
  if (typeof DeviceMotionEvent.requestPermission === 'function') {
    perm = await DeviceMotionEvent.requestPermission();
    if (perm !== 'granted') { results.motion = { ok: false, error: '許可されませんでした（' + perm + '）' }; render('motion'); return; }
  }
  const acc = [], rot = [];
  const h = (e) => { const a = e.accelerationIncludingGravity, r = e.rotationRate; if (a && a.x != null) acc.push([a.x, a.y, a.z]); if (r && r.alpha != null) rot.push([r.alpha, r.beta, r.gamma]); };
  addEventListener('devicemotion', h);
  await sleep(3000);
  removeEventListener('devicemotion', h);
  if (!acc.length && !rot.length) { results.motion = { ok: false, error: '3秒間データが来ませんでした（許可: ' + perm + '）' }; render('motion'); return; }
  const sd = (arr, k) => { const v = arr.map((a) => a[k]); const m = v.reduce((p, c) => p + c, 0) / v.length; return Math.sqrt(v.reduce((p, c) => p + (c - m) ** 2, 0) / v.length); };
  const trip = (arr) => (arr.length ? [0, 1, 2].map((k) => sd(arr, k).toFixed(4)).join(' / ') : 'なし');
  ok('motion', [['許可', perm], ['加速度サンプル数', acc.length], ['回転サンプル数', rot.length], ['加速度の標準偏差 x/y/z', trip(acc)], ['回転の標準偏差 α/β/γ', trip(rot)]]);
});

// ---- 10 still
async function stillRun(ms) {
  await ensureStream();
  const v = $('preview');
  if (!v.videoWidth) await sleep(300);
  const W = 320, H = Math.max(1, Math.round(W * v.videoHeight / v.videoWidth));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true });
  const hasRVFC = typeof v.requestVideoFrameCallback === 'function';
  let lastT = -1;
  // 新しい映像フレームが来たら true（来なければ 500ms で false）
  const nextFrame = () => new Promise((res) => {
    if (hasRVFC) {
      let done = false; const id = v.requestVideoFrameCallback(() => { done = true; res(true); });
      setTimeout(() => { if (!done) { try { v.cancelVideoFrameCallback(id); } catch (e) {} res(false); } }, 500);
    } else requestAnimationFrame(() => { const t = v.currentTime; if (t !== lastT) { lastT = t; res(true); } else res(false); });
  });
  let prev = null, n = 0, frames = 0, mn = Infinity, mx = -Infinity, sum = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    if (state.liveStillStop) break;
    if (!(await nextFrame())) continue;
    frames++;
    x.drawImage(v, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data;
    if (prev) {
      let s = 0; for (let i = 0; i < d.length; i += 4) s += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
      const m = s / (d.length / 4 * 3); n++; sum += m; if (m < mn) mn = m; if (m > mx) mx = m;
      $('diff-now').textContent = m.toFixed(2);
    }
    prev = new Uint8ClampedArray(d);
  }
  return { n, frames, method: hasRVFC ? 'requestVideoFrameCallback' : 'currentTime の変化', sec: (performance.now() - t0) / 1000, mn, mx, avg: n ? sum / n : NaN, size: W + 'x' + H };
}
wire('btn-still', 'still', async () => {
  const r = await stillRun(5000);
  if (!r.n) throw new Error('差分を1回も計算できませんでした');
  ok('still', [['縮小サイズ', r.size], ['新規フレーム検出方法', r.method], ['比較した回数', r.n], ['1秒あたりの新規フレーム数', fmt(r.frames / r.sec, 1) + ' 枚/秒'], ['差分 最小', fmt(r.mn, 3)], ['差分 最大', fmt(r.mx, 3)], ['差分 平均', fmt(r.avg, 3)]]);
});
$('btn-still-live').addEventListener('click', async () => {
  const b = $('btn-still-live');
  if (state.liveStill) { state.liveStillStop = true; return; }
  state.liveStill = true; state.liveStillStop = false; b.textContent = '止める';
  try { await stillRun(10 * 60 * 1000); } catch (e) { ng('still', e); }
  state.liveStill = false; state.liveStillStop = false; b.textContent = '止めるまで表示（もう一度押すと止まる）';
});

// ---- コピー
function buildText() {
  const out = [];
  for (const id of Object.keys(TITLES)) {
    out.push('■ ' + TITLES[id]);
    const r = results[id];
    if (!r) out.push('  （未実施）');
    else if (!r.ok) out.push('  できなかった：' + r.error);
    else for (const [k, v] of r.rows) out.push('  ' + k + '：' + v);
  }
  return out.join('\n');
}
$('btn-copy').addEventListener('click', async () => {
  const payload = { 計測日時: new Date().toISOString(), 結果: results };
  const text = buildText() + '\n\n--- JSON ---\n' + JSON.stringify(payload);
  const ta = $('copy-area'); let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch (e) {
    try { ta.hidden = false; ta.value = text; ta.select(); copied = document.execCommand('copy'); } catch (e2) {}
  }
  if (copied) { $('copy-status').textContent = 'コピーしました。そのまま貼り付けて送ってください。'; }
  else { ta.hidden = false; ta.value = text; ta.focus(); ta.select(); $('copy-status').textContent = 'コピーできませんでした。下の文字を全部選んでコピーしてください。'; }
});
window.__results = results;
