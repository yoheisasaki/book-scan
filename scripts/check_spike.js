// spike を headless Chrome で自動確認する。使い方: node scripts/check_spike.js
const path = require('path'), http = require('http'), fs = require('fs');
const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, '_work', 'npm', 'node_modules', 'playwright-core'));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = path.join(root, 'spike', decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!p.startsWith(path.join(root, 'spike')) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
});
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // SPIKE_URL があれば公開版など外のURLを確かめる（例: SPIKE_URL=https://.../spike/ node scripts/check_spike.js）
  const url = process.env.SPIKE_URL || 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--headless=new', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(url);
  const run = async (id, btn, to) => {
    const t = Date.now();
    await page.click('#' + btn);
    try {
      await page.waitForFunction((i) => window.__results[i] !== undefined, id, { timeout: to, polling: 500 });
      // cv は途中経過でも results が入るので、ボタンが戻るまで待つ
      await page.waitForFunction((b) => !document.getElementById(b).disabled, btn, { timeout: to, polling: 500 });
    } catch (e) { summary[id] = { timeout: true }; return; }
    summary[id] = await page.evaluate((i) => window.__results[i], id);
    summary[id].sec = ((Date.now() - t) / 1000).toFixed(1);
    if (id === 'cam') await page.waitForTimeout(500);
  };
  const summary = {};
  await run('env', 'btn-env', 30000); await run('cam', 'btn-cam', 60000); await run('photo', 'btn-photo', 60000);
  // 4: ファイル入力（canvas 上限 1600万画素を超える 6000x4500 の JPEG を渡す → 縮小経路も通る）
  const jpg = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 6000; c.height = 4500; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 6000, 4500); x.strokeStyle = '#000'; x.lineWidth = 12; x.strokeRect(300, 250, 5400, 4000); for (let y = 500; y < 4000; y += 60) { x.beginPath(); x.moveTo(500, y); x.lineTo(500 + (y * 37) % 4500, y); x.stroke(); } const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); return Array.from(new Uint8Array(await b.arrayBuffer())); });
  await page.setInputFiles('#input-file', { name: 't.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => window.__results.input !== undefined, null, { timeout: 60000 }).catch(() => {});
  summary.input = await page.evaluate(() => window.__results.input) || { timeout: true };
  await run('cv', 'btn-cv', 480000);
  await run('wake', 'btn-wake', 30000); await run('perm', 'btn-perm', 30000);
  await run('storage', 'btn-storage', 480000);
  const left = () => page.evaluate(async () => {
    let opfs = 0; try { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('spike-test'); opfs = 1; for await (const k of d.keys()) opfs++; } catch (e) {}
    const dbs = indexedDB.databases ? (await indexedDB.databases()).filter((x) => x.name === 'spike-test').length : -1;
    return { opfs, idb: dbs };
  });
  summary.storageLeft = await left();
  await run('motion', 'btn-motion', 30000); await run('still', 'btn-still', 30000);
  // 保存テスト途中で再読み込み → 起動時の自動片付け
  await page.click('#btn-storage');
  await page.waitForFunction(() => { const m = /書き込み (\d+)\//.exec(document.querySelector('#t-storage .status').textContent); return m && +m[1] >= 6; }, null, { timeout: 120000, polling: 'raf' }).catch(async () => { console.log('STORAGE-WAIT-FAIL', await page.evaluate(() => document.querySelector('#t-storage').innerText + JSON.stringify(window.__results.storage))); });
  summary.leftBeforeReload = await left();
  await page.reload();
  summary.boot = await page.evaluate(async () => { const b = await window.__boot; return { b, text: document.getElementById('storage-boot').textContent }; });
  summary.leftAfterReload = await left();
  await page.click('#btn-dlg-yes');
  await page.click('#btn-copy'); await page.waitForTimeout(500);
  summary.copy = await page.textContent('#copy-status');
  fs.mkdirSync(path.join(root, '_work'), { recursive: true });
  await page.screenshot({ path: path.join(root, '_work', 'spike_check.png'), fullPage: true });
  fs.writeFileSync(path.join(root, '_work', 'spike_check.json'), JSON.stringify({ summary, errors }, null, 1));
  for (const [k, v] of Object.entries(summary)) console.log(k, typeof v === 'string' ? v : !('ok' in v) && !v.timeout ? JSON.stringify(v) : v.timeout ? 'TIMEOUT' : v.ok ? 'OK (' + (v.sec || '') + 's)' : 'できなかった：' + v.error);
  console.log('console errors:', errors.length); errors.forEach((e) => console.log(' ', e));
  await browser.close(); server.close();
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
