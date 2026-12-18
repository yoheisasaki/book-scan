// e2e：vite preview を立て、偽カメラ（?fake=1）で通しで確かめる。headless。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { phase2 } from './phase2.mjs';
import { phase34 } from './phase34.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, '..');
const shots = join(appDir, '..', '_work', 'shots');
mkdirSync(shots, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright-core');

const PORT = 4173;
const WRITER = process.env.WRITER === 'worker' ? '&writer=worker' : '';
// APP_URL を指定すると公開版を確かめる（例：APP_URL=https://…/scan/）
const BASE_ = `${process.env.APP_URL ?? `http://localhost:${PORT}/`}?fake=1${WRITER}`;
const URL_ = BASE_ + '&noproc=1'; // 第1段階の確認では整える処理を止める（第2段階は phase2.mjs）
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
  const expected = (t) => /fake-worker-crash|Failed to load resource/.test(t) && /fake-worker-crash/.test(t); // 偽の worker 落としで出る想定内のログ
  page.on('console', (m) => { if (m.type() === 'error' && !expected(m.text())) errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => { if (!expected(e.message)) errors.push('pageerror: ' + e.message); });
  const T = (id) => page.getByTestId(id);
  const shot = async (n) => { if (SHOT) await page.screenshot({ path: join(shots, n + '.png') }); };
  const count = async () => parseInt((await T('count').innerText()).trim(), 10);
  const waitCount = (n, timeout = 8000) => page.waitForFunction((n) => parseInt(document.querySelector('[data-testid=count]')?.textContent ?? '-1', 10) === n, n, { timeout });
  const sleep = (ms) => page.waitForTimeout(ms);
  // 台帳は book.a.json / book.b.json の新しい方（gen が大きい方）
  const bookJson = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const books = await root.getDirectoryHandle('books');
    let out = null;
    for await (const [, h] of books.entries()) {
      let best = null;
      for (const n of ['book.a.json', 'book.b.json']) {
        try { const j = JSON.parse(await (await (await h.getFileHandle(n)).getFile()).text()); if (!best || j.gen > best.gen) best = j; } catch { /* 無い・壊れている */ }
      }
      if (best && (!out || best.updatedAt > out.updatedAt)) out = best;
    }
    return out;
  });
  // 原本のバイト列の SHA-256 とサイズ、サムネの有無
  const opfs = (bookId) => page.evaluate(async (bookId) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await root.getDirectoryHandle('books')).getDirectoryHandle(bookId);
    const names = async (sub) => { const o = []; try { const dd = await d.getDirectoryHandle(sub); for await (const [n] of dd.entries()) o.push(n.replace(/\.jpg$/, '')); } catch { /* 無い */ } return o; };
    const orig = {};
    for (const id of await names('orig')) {
      const f = await (await (await d.getDirectoryHandle('orig')).getFileHandle(id + '.jpg')).getFile();
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
      orig[id] = { hash: [...h].map((x) => x.toString(16).padStart(2, '0')).join(''), size: f.size };
    }
    return { orig, thumb: await names('thumb') };
  }, bookId);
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
  {
    const shots = await page.evaluate(() => window.__fakeShots);
    const fs = await opfs(b.id);
    assert.equal(shots.length, 6);
    for (const p of active(b)) {
      assert.ok(fs.orig[p.id], '原本のファイルが無い ' + p.id);
      assert.ok(shots.includes(fs.orig[p.id].hash), '保存された原本のバイト列が撮影時と違う ' + p.id);
      assert.equal(fs.orig[p.id].size, p.bytes);
    }
    ok('保存した原本のバイト列のハッシュが、撮影時のものと一致する');
  }

  await page.evaluate(() => window.__fake.shake(1500));
  await sleep(2500);
  assert.equal(await count(), 6);
  ok('手ぶれ（shake）では増えない');

  // 「つづけて撮る」で入り直しても、同じページを二度撮らない
  await T('to-list').click();
  await page.getByTestId('cell').first().waitFor();
  await T('more-shots').click();
  await T('state').waitFor();
  await sleep(3000);
  assert.equal(await count(), 6);
  assert.equal(active(await bookJson()).length, 6);
  ok('入り直し（つづけて撮る）で、同じページを二度撮らない');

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

  // ごみ箱を空にする（確認 → 確認のあとにごみ箱へ入った1枚は残す → 実行）
  await T('tab-trash').click();
  b = await bookJson();
  const trashedIds = b.pages.filter((p) => p.trashed).map((p) => p.id);
  const nTrash = trashedIds.length;
  assert.equal(await page.getByTestId('cell').count(), nTrash);
  await T('empty-trash').click();
  await T('confirm').waitFor();
  const extra = active(b)[0].id;
  await page.evaluate(([bid, id]) => window.__store.trashPage(bid, id), [b.id, extra]);
  await T('confirm-ok').click();
  await sleep(700);
  assert.equal(await page.getByTestId('cell').count(), 1);
  b = await bookJson();
  const fs1 = await opfs(b.id);
  for (const id of trashedIds) {
    assert.ok(!fs1.orig[id] && !fs1.thumb.includes(id), '空にした ID のファイルが残っている ' + id);
    assert.ok(!b.pages.some((p) => p.id === id));
  }
  assert.ok(b.pages.find((p) => p.id === extra)?.trashed === true, '確認のあとにごみ箱へ入った1枚が消えた');
  assert.ok(fs1.orig[extra], '確認のあとにごみ箱へ入った1枚の原本が消えた');
  assert.equal((b.pendingDelete ?? []).length, 0);
  ok(`ごみ箱を空にする（${nTrash} 枚。確認のあとに入った1枚は残る）`);

  // 空にする途中で止まった（消す予定だけ台帳にあり、ファイルは残っている）状態を作る
  await page.evaluate(async ([bid, id]) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid);
    let best = null; let bestName = '';
    for (const n of ['book.a.json', 'book.b.json']) {
      try { const j = JSON.parse(await (await (await d.getFileHandle(n)).getFile()).text()); if (!best || j.gen > best.gen) { best = j; bestName = n; } } catch { /* 無い */ }
    }
    best.pages = best.pages.filter((p) => p.id !== id);
    best.pendingDelete = [id];
    best.gen++;
    const w = await (await d.getFileHandle(bestName === 'book.a.json' ? 'book.b.json' : 'book.a.json', { create: true })).createWritable();
    await w.write(JSON.stringify(best));
    await w.close();
  }, [b.id, extra]);

  b = await bookJson();
  assert.equal(b.pendingDelete.length, 1);
  const finalIds = active(b).map((p) => p.id);
  const fsBefore = await opfs(b.id);
  const shotsAll = await page.evaluate(() => window.__fakeShots);
  for (const id of finalIds) assert.ok(shotsAll.includes(fsBefore.orig[id].hash));

  // 孤立した原本（台帳に無い）を1つ作る：撮影の途中で止まった状況
  await page.evaluate(async ([bid, id]) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid);
    const od = await d.getDirectoryHandle('orig');
    const f = await (await od.getFileHandle(id + '.jpg')).getFile();
    const w = await (await od.getFileHandle('zorphan1.jpg', { create: true })).createWritable();
    await w.write(await f.arrayBuffer());
    await w.close();
  }, [b.id, finalIds[0]]);

  // 再読み込み後も残る。消す予定の続き・孤立した原本の回収は、起動時に行われる
  await page.goto(URL_);
  await T('book-card').first().waitFor();
  await sleep(700);
  await shot('home');
  assert.match(await T('book-card').first().innerText(), new RegExp(`${finalIds.length + 1} ページ`));
  await T('book-card').first().click();
  await page.getByTestId('cell').first().waitFor();
  assert.equal(await page.getByTestId('cell').count(), finalIds.length + 1);
  await T('recovered-note').waitFor();
  b = await bookJson();
  assert.deepEqual(active(b).map((p) => p.id).slice(0, -1), finalIds);
  const orphan = active(b)[active(b).length - 1];
  assert.equal(orphan.id, 'zorphan1');
  assert.equal(orphan.recovered, true);
  assert.equal(orphan.mark?.kind, 'unknown');
  assert.equal((b.pendingDelete ?? []).length, 0);
  const fsAfter = await opfs(b.id);
  assert.ok(!fsAfter.orig[extra] && !fsAfter.thumb.includes(extra), '消す予定だった原本が続きから消えていない');
  for (const id of finalIds) assert.equal(fsAfter.orig[id].hash, fsBefore.orig[id].hash, '再読み込みで原本のバイト列が変わった ' + id);
  ok('再読み込み後も本とページが残る。原本のハッシュが一致、孤立した原本は末尾に回収、消す予定は続きから消える');
  await T('recovered-ok').click();
  await T('recovered-note').waitFor({ state: 'detached' });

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

  // 保存中にめくり終えても、次のページが撮れる（保存を遅らせて確かめる）
  await T('mode-auto').click();
  await T('to-list').click();
  await T('back').click();
  await T('new-book').click();
  await T('title').fill('保存中めくり');
  await T('start').click();
  await waitCount(1);
  await sleep(800);
  await page.evaluate(() => { window.__saveDelay = 2200; });
  await page.evaluate(() => window.__fake.turn()); // 7割がた めくり終えて 0.5 秒止まると撮る → 保存が 2.2 秒かかる
  await page.waitForFunction(() => document.querySelector('[data-testid=state]')?.getAttribute('data-state') === 'busy', null, { timeout: 5000 });
  await sleep(300); // 遅延は保存の頭で読まれる。読まれたあとで 0 に戻す
  await page.evaluate(() => { window.__saveDelay = 0; });
  await page.evaluate(() => window.__fake.turn()); // 保存中にもう1ページめくる
  await sleep(1000);
  assert.equal(await count(), 1, '保存が終わる前に数が増えた');
  await waitCount(3, 9000);
  ok('保存中にめくり終えても、保存後に次のページが撮れる（計3枚）');

  // ---- 保存の失敗（偽の失敗を注入）：固まらず、理由が出て、自動撮影が止まり、その後も本の一覧が動く ----
  await page.goto(URL_);
  await T('new-book').waitFor();
  await T('new-book').click();
  await T('title').fill('保存失敗の本');
  await T('start').click();
  await waitCount(1);
  await sleep(800);
  await page.evaluate(() => { window.__writeTimeoutMs = 1500; });
  const faults = WRITER ? ['hang', 'crash', 'ledger'] : ['fail', 'ledger'];
  let want = 1;
  for (const f of faults) {
    await page.evaluate((f) => { window.__writeFault = f; }, f);
    await page.evaluate(() => window.__fake.turn());
    await T('cap-error').waitFor({ timeout: 8000 });
    const msg = await T('cap-error').innerText();
    if (f === 'ledger') assert.match(msg, /末尾に回収されます/, msg);
    else assert.match(msg, /この1枚は残っていません/, msg);
    assert.equal(await count(), want, '失敗したのに数が増えた');
    await page.evaluate(() => { window.__writeFault = null; });
    await page.evaluate(() => window.__fake.turn());
    await sleep(2200);
    assert.equal(await count(), want, '失敗後も自動撮影が続いている');
    // 失敗のあとも本の一覧が出る（ロックを握ったままにならない）
    await T('to-list').click();
    await page.getByTestId('cell').first().waitFor({ timeout: 5000 });
    await T('back').click();
    await T('book-card').first().waitFor({ timeout: 5000 });
    await T('book-card').first().click();
    await T('more-shots').click();
    await T('mode-manual').click();
    await page.evaluate(() => window.__fake.turn());
    await sleep(900);
    await T('shutter').click();
    want += 1;
    await waitCount(want, 8000); // worker は作り直されて、また書ける
    await T('mode-auto').click();
    await sleep(500);
    ok(`保存失敗（${f}）：理由が出て自動撮影が止まり、一覧も動き、そのあとまた撮れる`);
  }
  await page.evaluate(() => { window.__writeFault = null; });

  // ---- 台帳が2つとも壊れても、原本から本を作り直して回収する ----
  await T('to-list').click();
  await page.getByTestId('cell').first().waitFor();
  await sleep(500);
  const bk = await bookJson();
  const fsK = await opfs(bk.id);
  const origIds_ = Object.keys(fsK.orig);
  assert.ok(origIds_.length >= 3);
  await page.evaluate(async (bid) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid);
    for (const n of ['book.a.json', 'book.b.json']) {
      const w = await (await d.getFileHandle(n, { create: true })).createWritable();
      await w.write('{こわれた');
      await w.close();
    }
  }, bk.id);
  await page.goto(URL_);
  await T('book-card').first().waitFor();
  const card = await T('book-card').first().innerText();
  assert.match(card, new RegExp(`${origIds_.length} ページ`), card);
  const rb = await bookJson();
  assert.equal(rb.id, bk.id);
  assert.equal(rb.pages.length, origIds_.length);
  assert.ok(rb.pages.every((p) => p.recovered === true));
  const fsR = await opfs(bk.id);
  for (const id of origIds_) assert.equal(fsR.orig[id].hash, fsK.orig[id].hash, '回収後に原本のバイト列が変わった ' + id);
  ok(`台帳が両方こわれても、原本から本を作り直す（${origIds_.length} 枚。ハッシュ一致）`);

  // ---- 書きかけの原本：印つきで出る（消さない） ----
  await page.evaluate(async ([bid, id]) => {
    const root = await navigator.storage.getDirectory();
    const od = await (await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid)).getDirectoryHandle('orig');
    const f = await (await od.getFileHandle(id + '.jpg')).getFile();
    const w = await (await od.getFileHandle('zpartial1.jpg', { create: true })).createWritable();
    await w.write((await f.arrayBuffer()).slice(0, Math.floor(f.size / 2)));
    await w.close();
  }, [bk.id, origIds_[0]]);
  await page.goto(URL_);
  await T('book-card').first().waitFor();
  await T('book-card').first().click();
  await page.getByTestId('cell').first().waitFor();
  assert.equal(await page.locator('[data-testid=cell][data-mark=broken]').count(), 1);
  await T('filter-sus').click();
  assert.equal(await page.locator('[data-testid=cell][data-mark=broken]').count(), 1);
  assert.ok((await bookJson()).pages.some((p) => p.id === 'zpartial1' && p.mark?.kind === 'broken'));
  assert.ok((await opfs(bk.id)).orig.zpartial1, '書きかけの原本を消してしまった');
  ok('書きかけの原本は「こわれているかも」の印つきで回収され、疑い表示に出る（消さない）');

  // ---- 第2段階（整える） ----
  const timing = {};
  await phase2({ browser, base: BASE_, errors, ok, shotsDir: shots, SHOT, timing });

  await phase34({ browser, base: BASE_, errors, ok, shotsDir: shots, SHOT, timing });

  assert.deepEqual(errors, [], 'コンソールエラー: ' + errors.join(' | '));
  ok('コンソールエラー 0 件');
  console.log(`E2E 合格 ${passed} 項目`);
} catch (e) {
  console.error('E2E 失敗:', e.stack ?? e.message);
  if (errors.length) console.error('console errors:', errors);
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopServer();
}
