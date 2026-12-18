// 第3段階（書き出し）・第4段階（学習ボードへ送る）の e2e。ボードは Playwright の route で偽物にする。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, PDFName } from 'pdf-lib';

const BOARD = 'https://script.google.com/macros/s/AKfycbTEST0000/exec';
const b64u = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function phase34({ browser, base, errors, ok, shotsDir, SHOT, timing }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage();
  let cutting = false;
  const expected = (t, url = '') => /opencv-missing/.test(t + url) || (cutting && /ERR_FAILED/.test(t));
  page.on('console', (m) => { if (m.type() === 'error' && !expected(m.text(), m.location()?.url)) errors.push('console34: ' + m.text()); });
  page.on('pageerror', (e) => { if (!expected(e.message)) errors.push('pageerror34: ' + e.message); });
  const T = (id) => page.getByTestId(id);
  const shot = async (n) => { if (SHOT) await page.screenshot({ path: join(shotsDir, n + '.png') }); };
  const sleep = (ms) => page.waitForTimeout(ms);
  const waitCount = (n, timeout = 30000) => page.waitForFunction((n) => parseInt(document.querySelector('[data-testid=count]')?.textContent ?? '-1', 10) === n, n, { timeout });
  const books = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const bs = await root.getDirectoryHandle('books');
    const out = [];
    for await (const [, h] of bs.entries()) {
      let best = null;
      for (const n of ['book.a.json', 'book.b.json']) {
        try { const j = JSON.parse(await (await (await h.getFileHandle(n)).getFile()).text()); if (!best || j.gen > best.gen) best = j; } catch { /* 無い */ }
      }
      if (best) out.push(best);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  });
  const byTitle = async (t) => (await books()).find((b) => b.title === t);
  const active = (b) => b.pages.filter((p) => !p.trashed);
  const outsOf = (b) => active(b).flatMap((p) => p.proc.outs);

  // 本を作って n 枚撮り、一覧まで進む
  async function makeBook(url, title, binding, n) {
    await page.goto(url);
    await T('new-book').waitFor();
    await T('new-book').click();
    await T('start').waitFor();
    await T('binding-' + binding).click();
    await T('title').fill(title);
    await T('start').click();
    await T('state').waitFor();
    await waitCount(1, 60000);
    for (let i = 2; i <= n; i++) { await page.evaluate(() => window.__fake.turn()); await waitCount(i, 30000); }
    await sleep(1500);
    await T('to-list').click();
  }
  const waitAllDone = async (title, timeout = 150000) => {
    const t0 = Date.now();
    for (;;) {
      const b = await byTitle(title);
      if (b && active(b).length > 0 && active(b).every((p) => p.proc?.status === 'done')) return b;
      if (Date.now() - t0 > timeout) throw new Error('処理が終わらない');
      await sleep(500);
    }
  };
  // PDF の各ページの画像（幅・高さ・生データ長）
  async function pdfImages(path) {
    const doc = await PDFDocument.load(readFileSync(path));
    return { n: doc.getPageCount(), imgs: doc.getPages().map((p) => {
      const xo = p.node.Resources().lookup(PDFName.of('XObject')).dict;
      const o = doc.context.lookup([...xo.values()][0]);
      return { w: o.dict.get(PDFName.of('Width')).asNumber(), h: o.dict.get(PDFName.of('Height')).asNumber(), len: o.contents.length, size: p.getSize() };
    }) };
  }
  const nextDownload = () => page.waitForEvent('download', { timeout: 120000 });

  const URLS = `${base}&fakeKind=spread&noshare=1`;

  // ================= 書き出し（右開き） =================
  await makeBook(URLS, '書き出し右', 'right', 3);
  await T('proc-progress').waitFor({ timeout: 10000 }).catch(() => undefined);
  // 整える前でも「書き出す」が押せる（足りない分は書き出し時に整える）
  await T('export-open').waitFor();
  await T('export-open').click();
  await T('export-sheet').waitFor();
  await shot('phase3-export-form');
  assert.equal(await T('scope-all').getAttribute('aria-pressed'), 'true');
  const dl1 = nextDownload();
  await T('export-go').click();
  const d1 = await dl1;
  assert.match(d1.suggestedFilename(), /^書き出し右_\d{8}\.pdf$/);
  await T('export-msg').waitFor({ timeout: 20000 });
  await shot('phase3-export');
  const bR = await waitAllDone('書き出し右');
  const pdfR = await pdfImages(await d1.path());
  const outsR = outsOf(bR);
  assert.equal(pdfR.n, outsR.length);
  assert.deepEqual(pdfR.imgs.map((i) => [i.w, i.h]), outsR.map((o) => [o.w, o.h]));
  assert.deepEqual(pdfR.imgs.map((i) => i.len), outsR.map((o) => o.bytes), 'PDF の画像が保存済みの補正画像そのままではない');
  assert.ok(pdfR.imgs.every((i) => Math.round(i.size.width) === 595 && Math.round(i.size.height) === 842));
  assert.equal(outsR.map((o) => o.key).join(''), 'RLRLRL');
  ok(`書き出し（右開き）：整える前に押しても待って、PDF ${pdfR.n} ページ・A4・順序（右→左）・画像は再エンコードなし`);
  await T('export-close').click();

  // 選んだページだけ・画像
  await T('select-mode').click();
  await page.getByTestId('cell').nth(1).locator('button.cell-img').click();
  assert.equal(await T('picked').count(), 1);
  await T('export-open').click();
  assert.equal(await T('scope-sel').getAttribute('aria-pressed'), 'true');
  await T('fmt-img').click();
  const files = [];
  page.on('download', (d) => files.push(d.suggestedFilename()));
  await T('export-go').click();
  await T('export-msg').waitFor({ timeout: 20000 });
  await sleep(800);
  assert.equal(files.length, 2, '選んだ1枚（見開き=2ページ）の画像が2枚ではない: ' + files);
  assert.match(files[0], /^書き出し右_\d{8}_001\.jpg$/);
  assert.match(files[1], /_002\.jpg$/);
  ok('選んだページだけを画像（1ページ1枚・JPEG）で書き出せる');
  await T('export-close').click();
  assert.ok((await byTitle('書き出し右')).exportedAt > 0);

  // ホームの表示
  await T('select-mode').click();
  await T('back').click();
  await T('new-book').waitFor();
  assert.match(await page.getByTestId('book-card').first().getByTestId('export-state').innerText(), /^書き出し済み（/);
  ok('ホームの本に「書き出し済み（日付）」が出る');

  // ================= 左開き =================
  await makeBook(URLS, '書き出し左', 'left', 2);
  await T('export-open').waitFor();
  await T('export-open').click();
  const dl2 = nextDownload();
  await T('export-go').click();
  const d2 = await dl2;
  const bL = await waitAllDone('書き出し左');
  const pdfL = await pdfImages(await d2.path());
  const outsL = outsOf(bL);
  assert.equal(outsL.map((o) => o.key).join(''), 'LRLR');
  assert.deepEqual(pdfL.imgs.map((i) => i.len), outsL.map((o) => o.bytes));
  assert.equal(pdfL.n, 4);
  ok('書き出し（左開き）：PDF 4 ページ・順序（左→右）');
  await T('export-close').click();
  await T('back').click();
  await T('new-book').waitFor();

  // ================= 100 ページの PDF =================
  const big = await page.evaluate(async (bookTitle) => {
    const root = await navigator.storage.getDirectory();
    const bs = await root.getDirectoryHandle('books');
    let book = null;
    for await (const [, h] of bs.entries()) {
      for (const n of ['book.a.json', 'book.b.json']) {
        try { const j = JSON.parse(await (await (await h.getFileHandle(n)).getFile()).text()); if (j.title === bookTitle && (!book || j.gen > book.gen)) book = j; } catch { /* 無い */ }
      }
    }
    const items = [];
    for (const p of book.pages.filter((p) => !p.trashed)) for (const o of p.proc.outs) {
      const d = await (await (await bs.getDirectoryHandle(book.id)).getDirectoryHandle('proc')).getFileHandle(o.file);
      items.push({ blob: await d.getFile(), mime: o.file.endsWith('.png') ? 'image/png' : 'image/jpeg' });
    }
    const list = [];
    for (let i = 0; i < 100; i++) list.push(items[i % items.length]);
    const t0 = performance.now();
    const pdf = await window.__buildPdf(list);
    return { ms: Math.round(performance.now() - t0), bytes: pdf.size, perImg: Math.round(list.reduce((a, x) => a + x.blob.size, 0) / list.length) };
  }, '書き出し右');
  timing.pdf100 = big;
  console.log('[計測] 100ページPDF', JSON.stringify(big));
  assert.ok(big.bytes > 100 * 1000);
  ok(`100ページの PDF を端末内で作れる（${big.ms}ms・${(big.bytes / 1048576).toFixed(1)}MB・画像1枚平均 ${big.perImg}B）`);

  // ================= 補正に失敗したページは原本で書き出し、そう伝える =================
  await makeBook(`${base}&noshare=1&cvfail=1`, '失敗書き出し', 'right', 2);
  await T('export-open').waitFor();
  await T('export-open').click();
  const dl3 = nextDownload();
  await T('export-go').click();
  const d3 = await dl3;
  await T('export-msg').waitFor({ timeout: 60000 });
  assert.match(await T('export-msg').innerText(), /撮ったままの画像/);
  assert.equal((await pdfImages(await d3.path())).n, 2);
  ok('整えられなかったページは撮ったままの画像で書き出し、画面でそう伝える');
  await T('export-close').click();

  // ================= デバッグ表示は既定では出ない =================
  await page.goto(`${base}&fakeKind=spread`);
  await T('new-book').waitFor();
  await page.getByTestId('book-card').filter({ hasText: '書き出し右' }).click();
  await page.getByTestId('cell').first().locator('button.cell-img').click();
  await T('proc-img').waitFor();
  assert.equal(await T('proc-ms').count(), 0);
  ok('デバッグ表示が OFF（既定）のとき、工程ごとの時間は出ない');

  // ================= 学習ボードへ送る =================
  const posts = [];
  let mode = 'ok'; // ok | error | cut:N（N回目の登録で通信が切れる）
  let cutAt = 0;
  const seen = new Map();
  await page.route(BOARD, async (route) => {
    const req = route.request();
    const body = JSON.parse(req.postData() ?? '{}');
    posts.push({ ctype: req.headers()['content-type'], body });
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (mode === 'error') return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ error: '合言葉が違います' }) });
    if (body.op === 'register') {
      if (mode === 'cut' && posts.filter((p) => p.body.op === 'register').length === cutAt) return route.abort();
      const k = body.info.title + "|" + body.info.base64;
      if (seen.has(k)) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true, dup: true, id: seen.get(k) }) });
      const id = 'id' + (seen.size + 1);
      seen.set(k, id);
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true, id }) });
    }
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true }) });
  });

  // つなぐリンク
  await page.goto(`${base}&fakeKind=spread#connect=${b64u(JSON.stringify({ url: BOARD, key: 'TESTKEY' }))}`);
  await T('confirm').waitFor();
  await T('confirm-ok').click();
  await T('confirm').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => location.hash), '');
  assert.ok(await page.evaluate(() => !!localStorage.getItem('bookscan.board.v1')));
  await page.goto(`${base}&fakeKind=spread`);
  await T('new-book').waitFor();
  await T('open-settings').click();
  await T('board-connected').waitFor();
  await shot('phase4-settings');
  await T('settings-close').click();
  ok('#connect= のリンクを開くと確認のあと保存され、アドレス欄から #… が消える');

  await page.getByTestId('book-card').filter({ hasText: '書き出し右' }).click();
  await T('send-open').waitFor();
  await T('send-open').click();
  await T('send-sheet').waitFor();
  await T('f-title').fill('');
  await T('export-go').click();
  assert.match(await T('export-error').innerText(), /教材名/);
  await T('f-title').fill('テスト教材');
  await T('f-start').fill('10');
  await T('f-lesson').fill('3');
  await shot('phase4-send-form');
  await T('export-go').click();
  await T('export-msg').waitFor({ timeout: 60000 });
  assert.match(await T('export-msg').innerText(), /^6 枚送りました$/);
  await shot('phase4-send-done');
  const regs = posts.filter((p) => p.body.op === 'register');
  assert.equal(regs.length, 6);
  assert.ok(regs.every((p) => /^text\/plain/.test(p.ctype)));
  assert.deepEqual(regs.map((p) => p.body.info.page), ['10', '11', '12', '13', '14', '15']);
  const i0 = regs[0].body.info;
  assert.equal(regs[0].body.api, 'kyozai');
  assert.equal(regs[0].body.key, 'TESTKEY');
  assert.deepEqual([i0.grade, i0.term, i0.subject, i0.kind, i0.title, i0.lesson, i0.fix, i0.order, i0.mime], ['小3', '後期', '算数', '問題', 'テスト教材', '3', false, 1, 'image/jpeg']);
  assert.match(i0.sendId, /^[0-9A-Za-z-]{1,40}$/);
  assert.ok(i0.base64.length > 1000);
  assert.equal(new Set(regs.map((p) => p.body.info.sendId)).size, 6);
  ok('送信：1出力ページ＝1回・順に・text/plain・補正済み（fix=false）・ページ番号が連番・「6枚送りました」');
  await T('export-close').click();
  assert.equal(await T('sent-mark').count(), 3);
  ok('送り済みのページに印が出る');

  // もう一度押すと送らない
  const n0 = posts.length;
  await T('send-open').click();
  await T('export-go').click();
  await T('export-msg').waitFor({ timeout: 30000 });
  assert.match(await T('export-msg').innerText(), /^0 枚送りました（6 枚は前に送り済み）$/);
  assert.equal(posts.length, n0);
  ok('もう一度押しても重複して送らない（通信もしない）');
  await T('export-close').click();

  // ボードが「前に登録済み」と返す（dup）
  const bks = await byTitle('書き出し右');
  await page.evaluate(async (id) => { await window.__store.updateBookMeta(id, (b) => { for (const p of b.pages) delete p.sent; }); }, bks.id);
  await page.reload();
  await T('new-book').waitFor();
  await page.getByTestId('book-card').filter({ hasText: '書き出し右' }).click();
  await T('send-open').click();
  await T('export-go').click();
  await T('export-msg').waitFor({ timeout: 30000 });
  assert.match(await T('export-msg').innerText(), /^0 枚送りました（6 枚は前に送り済み）$/);
  const pr = (await byTitle('書き出し右')).pages.filter((p) => !p.trashed)[0].sent.R;
  assert.equal(pr.before, true);
  ok('ボードが「登録済み(dup)」と返したものは「前に送り済み」と数える');
  await T('export-close').click();

  // 解答・解説＋対応ページ、エラー応答
  await T('back').click();
  await page.getByTestId('book-card').filter({ hasText: '書き出し左' }).click();
  await T('send-open').click();
  await T('f-title').fill('テスト解説');
  await T('kind-解答・解説').click();
  await T('f-qpages').fill('73,74');
  mode = 'error';
  const nE = posts.length;
  await T('export-go').click();
  await T('export-error').waitFor({ timeout: 30000 });
  assert.match(await T('export-error').innerText(), /合言葉が違います/);
  assert.equal(posts.length, nE + 1, 'エラーのあと次を送り続けた');
  assert.equal(posts.at(-1).body.info.qpages, '73,74');
  assert.equal(posts.at(-1).body.info.kind, '解答・解説');
  ok('ボードのエラーはそのまま画面に出て、そこで止まる。解答・解説は対応ページ(qpages)つきで送る');

  // 途中で通信が切れる → もう一度で残りだけ
  await T('export-close').click();
  await T('send-open').click();
  cutting = true;
  mode = 'cut';
  cutAt = posts.filter((p) => p.body.op === 'register').length + 3; // 3 回目の登録で切る
  await T('export-go').click();
  await sleep(1500);
  await page.waitForFunction(() => /送れていません/.test(document.querySelector('[data-testid=export-error]')?.textContent ?? ''), null, { timeout: 30000 });
  const mid = await byTitle('書き出し左');
  const sentMid = active(mid).flatMap((p) => Object.keys(p.sent ?? {})).length;
  assert.equal(sentMid, 2);
  mode = 'ok';
  await T('export-close').click();
  await T('send-open').click();
  const before = posts.filter((p) => p.body.op === 'register').length;
  await T('export-go').click();
  await T('export-msg').waitFor({ timeout: 30000 });
  assert.match(await T('export-msg').innerText(), /^2 枚送りました（2 枚は前に送り済み）$/);
  assert.equal(posts.filter((p) => p.body.op === 'register').length - before, 2);
  ok('途中で通信が切れても、もう一度押すと残りだけ送る（「2枚送りました（2枚は前に送り済み）」）');
  await T('export-close').click();

  // つなぐのをやめると送るボタンが消える
  await T('back').click();
  await T('open-settings').click();
  await T('board-disconnect').click();
  await T('settings-close').click();
  await page.getByTestId('book-card').filter({ hasText: '書き出し左' }).click();
  await T('export-open').waitFor();
  assert.equal(await T('send-open').count(), 0);
  ok('ボードにつながっていないときは「学習ボードへ送る」が出ない');

  await ctx.close();
}
