// 第2段階（整える）の e2e。見開きの合成画像を偽カメラで撮り、処理・調整・保存・復元を通しで確かめる。
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function phase2({ browser, base, errors, ok, shotsDir, SHOT, timing }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const cvReqs = [];
  ctx.on('request', (r) => { if (/vendor\/opencv(-missing)?\.js/.test(r.url())) cvReqs.push(r.url()); });
  const expected = (t, url = '') => /opencv-missing/.test(t + url);
  page.on('console', (m) => { if (m.type() === 'error' && !expected(m.text(), m.location()?.url)) errors.push('console2: ' + m.text()); });
  page.on('pageerror', (e) => { if (!expected(e.message)) errors.push('pageerror2: ' + e.message); });
  const T = (id) => page.getByTestId(id);
  const shot = async (n) => { if (SHOT) await page.screenshot({ path: join(shotsDir, n + '.png') }); };
  const sleep = (ms) => page.waitForTimeout(ms);
  const count = async () => parseInt((await T('count').innerText()).trim(), 10);
  const waitCount = (n, timeout = 15000) => page.waitForFunction((n) => parseInt(document.querySelector('[data-testid=count]')?.textContent ?? '-1', 10) === n, n, { timeout });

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
  const lastBook = async () => (await books()).at(-1);
  const active = (b) => b.pages.filter((p) => !p.trashed);
  const dirNames = (bid, sub) => page.evaluate(async ([bid, sub]) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid);
    const o = [];
    try { for await (const [n] of (await d.getDirectoryHandle(sub)).entries()) o.push(n); } catch { /* 無い */ }
    return o.sort();
  }, [bid, sub]);
  const origHashes = (bid) => page.evaluate(async (bid) => {
    const root = await navigator.storage.getDirectory();
    const od = await (await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid)).getDirectoryHandle('orig');
    const o = {};
    for await (const [n, h] of od.entries()) {
      const f = await h.getFile();
      o[n] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('');
    }
    return o;
  }, bid);
  const waitProcDone = async (bid, n, timeout = 150000, pred = () => true) => {
    const t0 = Date.now();
    for (;;) {
      const b = (await books()).find((x) => x.id === bid);
      const pg = active(b);
      if (pg.length >= n && pg.every((p) => p.proc?.status === 'done') && pred(b)) return b;
      if (pg.some((p) => p.proc?.status === 'failed')) throw new Error('処理が失敗: ' + JSON.stringify(pg.map((p) => p.proc?.error)));
      if (Date.now() - t0 > timeout) throw new Error('処理が終わらない: ' + JSON.stringify(pg.map((p) => p.proc?.status)));
      await sleep(400);
    }
  };
  // OPFS の補正ファイルを画像として読み、黒画素などを数える
  const readOut = (bid, file) => page.evaluate(async ([bid, file]) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid)).getDirectoryHandle('proc');
    const f = await (await d.getFileHandle(file)).getFile();
    const bmp = await createImageBitmap(f);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    const { data } = g.getImageData(0, 0, bmp.width, bmp.height);
    const gray = new Uint8Array(bmp.width * bmp.height);
    for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4];
    return { w: bmp.width, h: bmp.height, size: f.size, gray: Array.from(gray) };
  }, [bid, file]);
  const saveOut = async (bid, file, name) => {
    const b64 = await page.evaluate(async ([bid, file]) => {
      const root = await navigator.storage.getDirectory();
      const d = await (await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid)).getDirectoryHandle('proc');
      const f = await (await d.getFileHandle(file)).getFile();
      const u = new Uint8Array(await f.arrayBuffer());
      let s = '';
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(s);
    }, [bid, file]);
    writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'));
  };

  const URL2 = `${base}&fakeKind=spread`;
  await page.goto(URL2);
  await T('new-book').waitFor();

  // ---- 設定：色の既定はグレー。設定画面から「新しい本の色」を選べる ----
  await T('open-settings').click();
  await T('newmode-gray').waitFor();
  assert.equal(await T('newmode-gray').getAttribute('aria-pressed'), 'true');
  await T('debug-on').click();
  await T('settings-close').click();
  await T('new-book').click();
  await T('start').waitFor();
  assert.equal(await T('mode-gray').getAttribute('aria-pressed'), 'true');
  ok('色の既定はグレー（設定画面と撮る前の設定に色の選択がある）');
  await T('title').fill('見開きテスト');
  await T('start').click();

  // ---- 撮影中は処理しない ----
  await T('state').waitFor();
  await waitCount(1, 60000);
  for (let i = 2; i <= 3; i++) { await page.evaluate(() => window.__fake.turn()); await waitCount(i, 30000); }
  await sleep(2500);
  const truth = await page.evaluate(() => window.__fake.truth());
  assert.ok(truth);
  const bCap = await lastBook();
  assert.equal(active(bCap).length, 3);
  assert.equal(active(bCap).filter((p) => p.proc).length, 0, '撮影中に処理が始まった');
  assert.deepEqual(await dirNames(bCap.id, 'proc'), [], '撮影中に補正ファイルができた');
  assert.equal(cvReqs.length, 0, '撮影中に OpenCV を読み込んだ');
  const hashBefore = await origHashes(bCap.id);
  ok('撮影画面を開いている間は、整える処理も OpenCV の読み込みも始まらない');

  // ---- 撮影画面を出たら処理が始まり、終わる ----
  await T('to-list').click();
  await T('proc-progress').waitFor({ timeout: 10000 });
  await shot('phase2-list-progress');
  const b1 = await waitProcDone(bCap.id, 3);
  ok('撮影画面を出ると処理が始まり、3枚とも終わる（見開き3枚→補正済み）');
  assert.equal(cvReqs.filter((u) => /opencv\.js/.test(u)).length, 1, 'OpenCV の読み込みが1回ではない');
  ok('OpenCV の読み込みは1回だけ');
  await T('proc-progress').waitFor({ state: 'detached', timeout: 5000 });

  const pages = active(b1);
  assert.ok(pages.every((p) => p.proc.outs.length === 2), '見開きが2枚にならない');
  assert.ok(pages.every((p) => p.proc.outs.map((o) => o.key).join('') === 'RL'), '右開きの出力順が R,L ではない');
  ok('見開き1枚が2ページになる（右開き＝右が先）');

  const L = Math.max(truth.quad.length ? 1200 : 0, 1600);
  const dev = (q) => Math.max(...q.map((p, i) => Math.max(Math.abs(p[0] - truth.quad[i][0]), Math.abs(p[1] - truth.quad[i][1])))) / L;
  const expectSplit = (truth.split - 0.01) / 0.98;
  const quadDevs = pages.map((p) => dev(p.proc.quad));
  const splitDevs = pages.map((p) => Math.abs(p.proc.split - expectSplit));
  assert.ok(quadDevs.every((d) => d <= 0.02), '4隅のずれ ' + quadDevs.join(','));
  assert.ok(splitDevs.every((d) => d <= 0.02), '分割のずれ ' + splitDevs.join(','));
  assert.ok(pages.every((p) => p.proc.warn.length === 0));
  console.log(`  実測  4隅のずれ(長辺比) ${quadDevs.map((d) => d.toFixed(4)).join(' ')}  分割のずれ ${splitDevs.map((d) => d.toFixed(4)).join(' ')}`);
  ok('自動検出の4隅は正解から長辺の2%以内、分割位置も2%以内');

  const hashAfter = await origHashes(bCap.id);
  assert.deepEqual(hashAfter, hashBefore);
  ok('処理の前後で原本のバイト列（SHA-256）が同じ');

  // ---- 一覧：補正後のサムネ、見開きは2つ並び、ラベル ----
  const cells = page.getByTestId('cell');
  assert.equal(await cells.count(), 3);
  assert.equal(await page.locator('[data-testid=cell].wide').count(), 3);
  assert.equal(await page.locator('[data-testid=proc-thumb] img').count(), 6);
  assert.equal((await cells.nth(0).locator('.num').innerText()).trim(), 'p.1–2');
  assert.equal((await cells.nth(2).locator('.num').innerText()).trim(), 'p.5–6');
  await shot('phase2-list');
  ok('一覧に補正後のサムネが出る（見開きは2つ並び・p.1–2 のラベル）');

  // ---- ビューア：補正前後の切り替え ----
  await cells.first().locator('button').first().click();
  await T('proc-img').waitFor();
  assert.equal(await page.locator('[data-testid=proc-img] img').count(), 2);
  assert.equal(await T('viewer-orig').count(), 0);
  await sleep(500);
  await shot('phase2-viewer-after');
  await T('view-before').click();
  await T('viewer-orig').waitFor();
  assert.equal(await T('proc-img').count(), 0);
  await sleep(500);
  await shot('phase2-viewer-before');
  await T('view-after').click();
  await T('proc-img').waitFor();
  const msText = await T('proc-ms').innerText();
  assert.match(msText, /輪郭 [\d.]+ms/);
  assert.match(msText, /影除去/);
  ok('ビューアで補正前/補正後を切り替えられ、デバッグ表示に工程ごとの時間が出る');

  // ---- 保存して再読み込みしても残る ----
  const procBefore = JSON.stringify(active(b1).map((p) => p.proc));
  await page.reload();
  await T('new-book').waitFor();
  await page.getByTestId('book-card').first().click();
  await page.locator('[data-testid=proc-thumb] img').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=proc-thumb] img').length === 6);
  assert.equal(JSON.stringify(active(await lastBook()).map((p) => p.proc)), procBefore);
  assert.equal(await T('proc-progress').count(), 0);
  ok('再読み込みしても補正結果が残り、やり直しは起きない');

  // ---- 調整画面：4隅を動かす ----
  await page.getByTestId('cell').first().locator('button').first().click();
  await T('to-adjust').click();
  await T('adj-orig').waitFor();
  await T('handle-0').waitFor();
  await sleep(500);
  const pg0 = active(b1)[0];
  const stageBox = async () => (await page.locator('[data-testid=adj-orig]').boundingBox());
  const sb = await stageBox();
  const nat = await page.evaluate(() => { const i = document.querySelector('[data-testid=adj-orig]'); return { w: i.naturalWidth, h: i.naturalHeight }; });
  const h0 = await T('handle-0').boundingBox();
  const cx = h0.x + h0.width / 2, cy = h0.y + h0.height / 2;
  assert.ok(h0.width >= 44 && h0.height >= 44, 'ハンドルが44px未満');
  await shot('phase2-adjust-corners');
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 12, cy + 12, { steps: 3 });
  await T('loupe').waitFor({ timeout: 2000 });
  await page.mouse.move(cx + 30, cy + 24, { steps: 4 });
  await shot('phase2-adjust-loupe');
  await page.mouse.up();
  assert.equal(await T('loupe').count(), 0);
  ok('ハンドル（44px以上）をつまむと拡大鏡が出て、離すと消える');
  const dxImg = (30 / sb.width) * nat.w, dyImg = (24 / sb.height) * nat.h;
  await T('adj-apply').click();
  const b2 = await waitProcDone(bCap.id, 3, 150000, (b) => active(b)[0].proc.v > pg0.proc.v && active(b)[0].proc.quadAuto === false);
  const q2 = active(b2)[0].proc.quad;
  const moved = [q2[0][0] - pg0.proc.quad[0][0], q2[0][1] - pg0.proc.quad[0][1]];
  assert.ok(Math.abs(moved[0] - dxImg) < 6 && Math.abs(moved[1] - dyImg) < 6, `動かした量 ${moved} 期待 ${dxImg},${dyImg}`);
  assert.deepEqual(q2.slice(1), pg0.proc.quad.slice(1));
  assert.ok(active(b2)[0].proc.v === pg0.proc.v + 1);
  // 古い補正ファイルは新しい結果が載ってから消える（このページの補正ファイルは新しい版だけ）
  const procFiles = (await dirNames(bCap.id, 'proc')).filter((n) => n.startsWith(pg0.id + '-'));
  assert.ok(procFiles.every((n) => n.includes(`-${pg0.proc.v + 1}.`)), '古い補正ファイルが残っている ' + procFiles);
  ok('4隅を動かして「整える」と作り直され、動かした量が反映される（古い補正ファイルは消える）');

  // 手で直した4隅は、ほかの再処理（色の変更）で自動に上書きされない
  await T('to-adjust').click();
  await T('adj-tab-mode').click();
  await T('adj-mode-color').click();
  await T('adj-apply-mode').click();
  const b3 = await waitProcDone(bCap.id, 3, 150000, (b) => active(b)[0].proc.mode === 'color' && active(b)[0].proc.v > active(b2)[0].proc.v);
  assert.equal(active(b3)[0].proc.quadAuto, false);
  assert.deepEqual(active(b3)[0].proc.quad, q2);
  ok('手で直した4隅は、色を変えて作り直しても自動で上書きされない');
  await page.reload();
  await T('new-book').waitFor();
  assert.deepEqual(active(await lastBook())[0].proc.quad, q2);
  ok('手で直した設定は再読み込みしても残る');

  // 自動に戻す
  await page.getByTestId('book-card').first().click();
  await page.getByTestId('cell').first().locator('button').first().click();
  await T('to-adjust').click();
  await T('handle-0').waitFor();
  await T('reset-auto').click();
  await T('adj-apply').click();
  const b4 = await waitProcDone(bCap.id, 3, 150000, (b) => active(b)[0].proc.v > active(b3)[0].proc.v && active(b)[0].proc.quadAuto === true);
  assert.ok(dev(active(b4)[0].proc.quad) <= 0.02);
  for (const o of active(b4)[0].proc.outs) await saveOut(bCap.id, o.file, 'phase2-out-gray-' + o.key + '.jpg');
  ok('「自動に戻す」で自動の4隅に戻る');

  // ---- 分割線を動かす ----
  await T('to-adjust').click();
  await T('adj-tab-split').click();
  await T('split-handle').waitFor();
  await sleep(600);
  await shot('phase2-adjust-split');
  const sh = await T('split-handle').boundingBox();
  const stage = await T('split-stage').boundingBox();
  const targetX = stage.x + stage.width * 0.45;
  await page.mouse.move(sh.x + sh.width / 2, sh.y + sh.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetX, sh.y + sh.height / 2, { steps: 8 });
  await page.mouse.up();
  await T('adj-apply-split').click();
  const b5 = await waitProcDone(bCap.id, 3, 150000, (b) => active(b)[0].proc.v > active(b4)[0].proc.v && active(b)[0].proc.splitAuto === false);
  const sp = active(b5)[0].proc;
  assert.ok(Math.abs(sp.split - 0.45) <= 0.02, '分割位置 ' + sp.split);
  const wL = sp.outs.find((o) => o.key === 'L').w, wR = sp.outs.find((o) => o.key === 'R').w;
  assert.ok(Math.abs(wL / (wL + wR) - sp.split) < 0.01);
  ok('分割線をドラッグして作り直すと、その位置で2枚に分かれる（手で決めた分割は自動で上書きされない）');

  // ---- 白黒：細い線が残り、背景にごま塩が出ない／保存形式と大きさ ----
  await T('to-adjust').click();
  await T('adj-tab-mode').click();
  await T('adj-mode-bw').click();
  await T('adj-mode-all').click();
  const b6 = await waitProcDone(bCap.id, 3, 200000, (b) => active(b).every((p) => p.proc.mode === 'bw' && p.proc.outs.every((o) => o.file.endsWith('.png'))));
  assert.equal(b6.settings.mode, 'bw');
  ok('「この本の全ページをこの色にする」で全ページが白黒に作り直される（本の既定も白黒に）');
  await page.getByTestId('book-card').first().waitFor().catch(() => undefined);
  const bwOut = active(b6)[0].proc.outs[0];
  const bwSizes = active(b6).flatMap((p) => p.proc.outs.map((o) => o.bytes));
  await saveOut(bCap.id, bwOut.file, 'phase2-out-bw-' + bwOut.key + '.png');
  // PNG と JPEG の大きさ比べ（同じ白黒画像を JPEG 0.9 にし直す）
  const cmp = await page.evaluate(async ([bid, file]) => {
    const root = await navigator.storage.getDirectory();
    const d = await (await (await root.getDirectoryHandle('books')).getDirectoryHandle(bid)).getDirectoryHandle('proc');
    const f = await (await d.getFileHandle(file)).getFile();
    const bmp = await createImageBitmap(f);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    const j = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    return { png: f.size, jpeg: j.size, w: bmp.width, h: bmp.height };
  }, [bCap.id, bwOut.file]);
  console.log(`  実測  白黒の保存 PNG ${cmp.png} バイト / 同じ絵を JPEG(0.9) にすると ${cmp.jpeg} バイト（${cmp.w}x${cmp.h}）。全ページの白黒出力サイズ ${bwSizes.join(',')}`);
  timing.bw = cmp;
  await T('proc-img').waitFor();
  await sleep(800);
  await shot('phase2-bw');
  ok('白黒の保存形式は PNG（大きさを JPEG と比べて測定）');

  // ---- 平らな1ページ（細線）と、真っ黒・真っ白 ----
  await page.goto(URL2);
  await T('new-book').waitFor();
  await page.waitForFunction(() => window.__fakeImages && window.__store);
  const flat = await page.evaluate(async () => {
    const { __store: s, __fakeImages: f } = window;
    const book = await s.createBook('細線テスト', { method: 'handheld', layout: 'single', binding: 'right', mode: 'bw' });
    const toNew = (r) => ({ orig: r.blob, thumb: null, width: r.width, height: r.height, layout: 'single', binding: 'right', mark: null, sharp: null });
    const fl = await f.flat(3);
    const p1 = await s.addPage(book.id, toNew(fl));
    await s.requestReprocess(book.id, p1.id, { quad: [[0, 0], [fl.width - 1, 0], [fl.width - 1, fl.height - 1], [0, fl.height - 1]] });
    await s.addPage(book.id, toNew(await f.solid(0)));
    await s.addPage(book.id, toNew(await f.solid(255)));
    return { id: book.id, p1: p1.id, W: fl.width, H: fl.height, hlines: fl.hlines, blank: fl.blank };
  });
  await page.reload();
  await T('new-book').waitFor();
  await page.getByTestId('book-card').first().click(); // 新しい順に並ぶ
  await page.getByTestId('cell').first().waitFor();
  const bF = await waitProcDone(flat.id, 3, 150000);
  const fp = active(bF).find((p) => p.id === flat.p1);
  assert.equal(fp.proc.mode, 'bw');
  const out = await readOut(flat.id, fp.proc.outs[0].file);
  const ix = Math.round((flat.W - out.w) / 2), iy = Math.round((flat.H - out.h) / 2);
  let hit = 0, tot = 0;
  for (const l of flat.hlines) {
    for (let u = l.u0 + 10; u < l.u1 - 10; u += 3) {
      tot++;
      const x = u - ix, y = l.v - iy;
      let dark = false;
      for (let dy = -3; dy <= 3; dy++) if (out.gray[(y + dy) * out.w + x] < 128) dark = true;
      if (dark) hit++;
    }
  }
  const bl = flat.blank;
  let black = 0, n = 0;
  for (let y = bl.v0 - iy + 4; y < bl.v1 - iy - 4; y++) for (let x = bl.u0 - ix; x < bl.u1 - ix; x++) { n++; if (out.gray[y * out.w + x] < 128) black++; }
  console.log(`  実測  白黒の細線 ${(hit / tot * 100).toFixed(1)}% 残る / 余白の黒 ${(black / n * 100).toFixed(3)}%`);
  assert.ok(hit / tot >= 0.9, '細線が消えた ' + hit / tot);
  assert.ok(black / n <= 0.005, '背景に黒い点が出た ' + black / n);
  ok('白黒でも1〜2pxの薄い線が残り（9割以上）、背景の黒い点は0.5%以下');
  const others = active(bF).filter((p) => p.id !== flat.p1);
  assert.ok(others.every((p) => p.proc.warn.includes('noquad')), '真っ黒・真っ白が noquad にならない');
  assert.equal(await page.locator('[data-testid=cell][data-warn]').filter({ hasText: '' }).count(), 3);
  await T('filter-sus').click();
  assert.equal(await page.getByTestId('cell').count(), 2);
  assert.equal((await page.locator('[data-testid=cell] .warn').first().innerText()).trim(), '⚠ 輪郭？');
  await shot('phase2-suspects');
  ok('真っ黒・真っ白でも落ちず、「輪郭？」の印が付き、疑いのあるものだけ見るに出る');

  // ---- OpenCV を読めなくても、一覧と撮影は動く ----
  await page.goto(`${base}&fakeKind=spread&cvfail=1`);
  await T('new-book').waitFor();
  await page.getByTestId('book-card').first().click();
  await page.getByTestId('cell').first().waitFor();
  const bPend = await page.evaluate(async () => {
    const { __store: s, __fakeImages: f } = window;
    const book = await s.createBook('読み込み失敗テスト', { method: 'handheld', layout: 'single', binding: 'right', mode: 'gray' });
    const fl = await f.flat(5);
    await s.addPage(book.id, { orig: fl.blob, thumb: null, width: fl.width, height: fl.height, layout: 'single', binding: 'right', mark: null, sharp: null });
    return book.id;
  });
  await page.goto(`${base}&fakeKind=spread&cvfail=1`);
  await T('new-book').waitFor();
  await page.getByTestId('book-card').first().click();
  await T('cv-error').waitFor({ timeout: 30000 });
  assert.equal(await page.getByTestId('cell').count(), 1);
  assert.equal(await T('proc-progress').count(), 0);
  await T('more-shots').click();
  await T('state').waitFor();
  await sleep(500);
  await T('to-list').click();
  await page.getByTestId('cell').first().waitFor();
  await T('cv-error').waitFor({ timeout: 30000 });
  void bPend;
  ok('OpenCV を読めなくても、理由つきの案内が出て、一覧も撮影画面も動く');

  // 2回目は通信なしで読める（Cache API）
  const before = cvReqs.filter((u) => /vendor\/opencv\.js/.test(u)).length;
  await page.goto(URL2);
  await T('new-book').waitFor();
  await page.getByTestId('book-card').first().click();
  await page.getByTestId('cell').first().waitFor();
  await page.evaluate(async () => { const s = window.__store; const bs = await s.listBooks(); const b = bs.find((x) => x.title === '読み込み失敗テスト'); await s.requestReprocess(b.id, b.pages[0].id, { mode: 'color' }); });
  await page.getByTestId('book-card').first().waitFor().catch(() => undefined);
  await page.reload();
  await T('new-book').waitFor();
  const bb = (await books()).find((x) => x.title === '読み込み失敗テスト');
  await page.getByTestId('book-card').filter({ hasText: '読み込み失敗テスト' }).click();
  await waitProcDone(bb.id, 1, 120000);
  assert.equal(cvReqs.filter((u) => /vendor\/opencv\.js/.test(u)).length, before, 'OpenCV を2回目も通信して読んだ');
  ok('OpenCV は Cache API に残り、再読み込み後は通信なしで使える');

  await ctx.close();
}
