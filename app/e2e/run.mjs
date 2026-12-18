// e2e：vite preview を立て、偽カメラ（?fake=1）で通しで確かめる。headless。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, '..');
const shots = join(appDir, '..', '_work', 'shots');
mkdirSync(shots, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright-core');

const PORT = 4173;
const WRITER = process.env.WRITER === 'worker' ? '&writer=worker' : '';
const URL_ = `http://localhost:${PORT}/?fake=1${WRITER}`;
const SHOT = process.env.NOSHOT ? false : true;

const server = spawn(process.execPath, [join(appDir, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: appDir, stdio: 'ignore' });
const stopServer = () => { try { server.kill(); } catch { /* 済み */ } };
process.on('exit', stopServer);

async function waitHttp() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL_)).ok) return; } catch { /* まだ */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('preview が起動しない');
}

let browser;
const errors = [];
let passed = 0;
const ok = (name) => { passed++; console.log('  ok  ' + name); };

try {
  await waitHttp();
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--headless=new'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const T = (id) => page.getByTestId(id);
  const shot = async (n) => { if (SHOT) await page.screenshot({ path: join(shots, n + '.png') }); };
  const count = async () => parseInt((await T('count').innerText()).trim(), 10);
  const waitCount = (n, timeout = 8000) => page.waitForFunction((n) => parseInt(document.querySelector('[data-testid=count]')?.textContent ?? '-1', 10) === n, n, { timeout });
  const sleep = (ms) => page.waitForTimeout(ms);
  const bookJson = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const books = await root.getDirectoryHandle('books');
    let out = null;
    for await (const [, h] of books.entries()) {
      const f = await (await h.getFileHandle('book.json')).getFile();
      out = JSON.parse(await f.text());
    }
    return out;
  });
  const active = (b) => b.pages.filter((p) => !p.trashed);

  await page.goto(URL_);
  await T('new-book').waitFor();
  ok('ホームが開く');

  await T('new-book').click();
  await T('start').waitFor();
  await shot('setup');
  await T('title').fill('テスト用の本');
  await T('start').click();

  // 自動で1枚
  await T('state').waitFor();
  await waitCount(1);
  ok('自動で1枚撮れる');
  for (let i = 2; i <= 6; i++) {
    await page.evaluate(() => window.__fake.turn());
    await waitCount(i);
  }
  assert.equal(await count(), 6);
  await sleep(1500);
  await shot('capture');
  assert.equal(await count(), 6);
  let b = await bookJson();
  assert.equal(active(b).length, 6);
  assert.equal(active(b).filter((p) => p.mark).length, 0, '重複・ぼけの印が付いている');
  ok('turn を5回 → 計6枚、印なし');

  await page.evaluate(() => window.__fake.shake(1500));
  await sleep(2500);
  assert.equal(await count(), 6);
  ok('手ぶれ（shake）では増えない');

  await T('pause').click();
  await page.evaluate(() => window.__fake.turn());
  await sleep(2500);
  assert.equal(await count(), 6);
  assert.equal(await T('state').getAttribute('data-state'), 'paused');
  ok('一時停止中は turn しても増えない');

  await T('to-list').click();
  await page.getByTestId('cell').first().waitFor();
  assert.equal(await page.getByTestId('cell').count(), 6);
  const ids0 = active(b).map((p) => p.id);

  // 並べ替え
  await page.getByTestId('cell').first().locator('button').first().click();
  await T('move-next').click();
  await sleep(400);
  b = await bookJson();
  assert.deepEqual(active(b).map((p) => p.id).slice(0, 2), [ids0[1], ids0[0]]);
  ok('並べ替え（後ろへ移動）');

  // 削除 → ごみ箱 → 戻す
  await T('delete').click();
  await T('tab-trash').waitFor();
  assert.equal(await page.getByTestId('cell').count(), 5);
  await T('tab-trash').click();
  assert.equal(await page.getByTestId('cell').count(), 1);
  b = await bookJson();
  assert.equal(b.pages.filter((p) => p.trashed).length, 1);
  await T('empty-trash').click();
  await T('confirm').waitFor();
  await T('confirm-cancel').click();
  assert.equal(await page.getByTestId('cell').count(), 1);
  await T('restore').click();
  await sleep(400);
  assert.equal(await page.getByTestId('cell').count(), 0);
  await T('tab-pages').click();
  assert.equal(await page.getByTestId('cell').count(), 6);
  ok('削除 → ごみ箱 → 空にするは確認つき → 戻す');

  // 撮り直し（古い方がごみ箱へ）
  await page.getByTestId('cell').nth(2).locator('button').first().click();
  await T('retake').click();
  await page.getByTestId('cell').first().waitFor({ timeout: 10000 });
  b = await bookJson();
  assert.equal(active(b).length, 6);
  assert.equal(b.pages.filter((p) => p.trashed).length, 1);
  ok('撮り直し（古い1枚はごみ箱へ）');

  // この後ろに追加で撮る
  const before = active(b).map((p) => p.id);
  await page.getByTestId('cell').nth(0).locator('button').first().click();
  await T('add-after').click();
  await waitCount(7);
  await T('to-list').click();
  await page.getByTestId('cell').first().waitFor();
  b = await bookJson();
  assert.equal(active(b).length, 7);
  assert.ok(!before.includes(active(b)[1].id) && active(b)[0].id === before[0] && active(b)[2].id === before[1]);
  ok('この後ろに追加で撮る（1枚目の直後に入る）');

  // ぼけ・重複の印
  await T('more-shots').click();
  await waitCount(7);
  await T('mode-manual').click();
  await page.evaluate(() => window.__fake.turn());
  await sleep(1200);
  await page.evaluate(() => window.__fake.setBlur(true));
  await sleep(300);
  await T('shutter').click();
  await waitCount(8);
  await page.evaluate(() => window.__fake.setBlur(false));
  await sleep(300);
  await T('shutter').click();
  await waitCount(9);
  await sleep(300);
  await T('shutter').click();
  await waitCount(10);
  await sleep(500);
  assert.equal(await count(), 10);
  await T('to-list').click();
  await page.getByTestId('cell').first().waitFor();
  b = await bookJson();
  const marks = active(b).map((p) => p.mark?.kind).filter(Boolean);
  assert.ok(marks.includes('blur'), 'ぼけの印がない: ' + JSON.stringify(marks));
  assert.ok(marks.includes('dup'), '重複の印がない: ' + JSON.stringify(marks));
  ok('ぼけ・重複に印が付く ' + JSON.stringify(marks));

  await T('filter-sus').click();
  const susCells = await page.getByTestId('cell').count();
  assert.equal(susCells, marks.length);
  await T('filter-sus').click();
  ok('疑いのあるものだけ見る');
  await sleep(300);
  await shot('list');

  // ビューア
  const susIdx = active(b).findIndex((p) => p.mark?.kind === 'blur');
  await page.getByTestId('cell').nth(susIdx).locator('button').first().click();
  await T('viewer-img').locator('img').waitFor();
  await sleep(400);
  await shot('viewer');
  await T('back').click();

  // ごみ箱を空にする（確認 → 実行）
  await T('tab-trash').click();
  const nTrash = await page.getByTestId('cell').count();
  await T('empty-trash').click();
  await T('confirm-ok').click();
  await sleep(500);
  assert.equal(await page.getByTestId('cell').count(), 0);
  ok(`ごみ箱を空にする（${nTrash} 枚）`);

  // 設定画面（デバッグ表示）
  b = await bookJson();
  const finalIds = active(b).map((p) => p.id);

  // 再読み込み後も残る
  await page.goto(URL_);
  await T('book-card').first().waitFor();
  await sleep(500);
  await shot('home');
  assert.match(await T('book-card').first().innerText(), new RegExp(`${finalIds.length} ページ`));
  await T('book-card').first().click();
  await page.getByTestId('cell').first().waitFor();
  assert.equal(await page.getByTestId('cell').count(), finalIds.length);
  b = await bookJson();
  assert.deepEqual(active(b).map((p) => p.id), finalIds);
  ok('再読み込み後も本とページが残る');

  // デバッグ表示
  await T('back').click();
  await T('open-settings').click();
  await T('debug-on').click();
  await T('persist').waitFor();
  const persist = await T('persist').innerText();
  await T('settings-close').click();
  await T('book-card').first().click();
  await T('more-shots').click();
  await T('debug').waitFor();
  await sleep(1200);
  console.log('  debug: ' + (await T('debug').innerText()).replace(/\n/g, ' / '));
  console.log('  persist 表示: ' + persist);
  ok('デバッグ表示');

  assert.deepEqual(errors, [], 'コンソールエラー: ' + errors.join(' | '));
  ok('コンソールエラー 0 件');
  console.log(`E2E 合格 ${passed} 項目`);
} catch (e) {
  console.error('E2E 失敗:', e.message);
  if (errors.length) console.error('console errors:', errors);
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopServer();
}
