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
  const url = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--headless=new', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(url);
  const order = [['env', 'btn-env', 30000], ['cam', 'btn-cam', 60000], ['photo', 'btn-photo', 60000], ['cv', 'btn-cv', 480000], ['wake', 'btn-wake', 30000], ['perm', 'btn-perm', 30000], ['storage', 'btn-storage', 480000], ['motion', 'btn-motion', 30000], ['still', 'btn-still', 30000]];
  const summary = {};
  for (const [id, btn, to] of order) {
    const t = Date.now();
    await page.click('#' + btn);
    try {
      await page.waitForFunction((i) => window.__results[i] !== undefined, id, { timeout: to, polling: 500 });
      // cv は途中経過でも results が入るので、ボタンが戻るまで待つ
      await page.waitForFunction((b) => !document.getElementById(b).disabled, btn, { timeout: to, polling: 500 });
    } catch (e) { summary[id] = { timeout: true }; continue; }
    summary[id] = await page.evaluate((i) => window.__results[i], id);
    summary[id].sec = ((Date.now() - t) / 1000).toFixed(1);
    if (id === 'cam') await page.waitForTimeout(500);
  }
  // 4: ファイル入力（合成JPEGを渡す）
  const jpg = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; const x = c.getContext('2d'); x.fillStyle = '#ccc'; x.fillRect(0, 0, 1600, 1200); const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); return Array.from(new Uint8Array(await b.arrayBuffer())); });
  await page.setInputFiles('#input-file', { name: 't.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => window.__results.input !== undefined, null, { timeout: 15000 }).catch(() => {});
  summary.input = await page.evaluate(() => window.__results.input) || { timeout: true };
  await page.click('#btn-dlg-yes');
  await page.click('#btn-copy'); await page.waitForTimeout(500);
  summary.copy = await page.textContent('#copy-status');
  fs.mkdirSync(path.join(root, '_work'), { recursive: true });
  await page.screenshot({ path: path.join(root, '_work', 'spike_check.png'), fullPage: true });
  fs.writeFileSync(path.join(root, '_work', 'spike_check.json'), JSON.stringify({ summary, errors }, null, 1));
  for (const [k, v] of Object.entries(summary)) console.log(k, typeof v === 'string' ? v : v.timeout ? 'TIMEOUT' : v.ok ? 'OK (' + (v.sec || '') + 's)' : 'できなかった：' + v.error);
  console.log('console errors:', errors.length); errors.forEach((e) => console.log(' ', e));
  await browser.close(); server.close();
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
