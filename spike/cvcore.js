// OpenCV.js 読み込みと計測パイプライン（メインスレッドと Worker で共用）
(function (g) {
  function now() { return performance.now(); }

  async function loadCV() {
    const t0 = now();
    let c = g.cv;
    if (!c) throw new Error('opencv.js が読み込まれていません');
    if (typeof c.then === 'function') {
      c = await new Promise((res, rej) => { c.then((m) => { try { delete m.then; } catch (e) {} res(m); }, rej); });
    } else if (!c.Mat) {
      await new Promise((res) => { c.onRuntimeInitialized = res; });
    }
    g.cv = c;
    if (!c.Mat) throw new Error('cv.Mat が見つかりません');
    return { cv: c, ms: now() - t0 };
  }

  function orderPoints(pts) {
    const s = pts.map((p) => p.x + p.y), d = pts.map((p) => p.x - p.y);
    const tl = pts[s.indexOf(Math.min(...s))], br = pts[s.indexOf(Math.max(...s))];
    const tr = pts[d.indexOf(Math.max(...d))], bl = pts[d.indexOf(Math.min(...d))];
    return [tl, tr, br, bl];
  }

  // imgData: {data: Uint8ClampedArray(RGBA), width, height}
  function pipeline(cv, imgData) {
    const T = {}; const w = imgData.width, h = imgData.height;
    const del = [];
    const keep = (m) => { del.push(m); return m; };
    try {
      let t = now();
      const src = keep(new cv.Mat(h, w, cv.CV_8UC4)); src.data.set(imgData.data);
      T['取り込み'] = now() - t;
      t = now();
      const gray = keep(new cv.Mat()); cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      T['グレー化'] = now() - t;
      t = now();
      const blur = keep(new cv.Mat()); cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
      T['ぼかし'] = now() - t;
      t = now();
      const bin = keep(new cv.Mat()); cv.adaptiveThreshold(blur, bin, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 31, 10);
      T['適応的二値化'] = now() - t;
      t = now();
      const contours = new cv.MatVector(); const hier = keep(new cv.Mat());
      let best = null, bestArea = 0, count = 0, cnt = null, ap = null;
      try {
        cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
        count = contours.size();
        for (let i = 0; i < count; i++) {
          cnt = contours.get(i);
          const area = cv.contourArea(cnt);
          if (area > bestArea) {
            ap = new cv.Mat();
            cv.approxPolyDP(cnt, ap, 0.02 * cv.arcLength(cnt, true), true);
            if (ap.rows === 4) {
              if (best) best.delete();
              best = ap; bestArea = area;
            } else ap.delete();
            ap = null;
          }
          cnt.delete(); cnt = null;
        }
      } catch (e) {
        if (best) { try { best.delete(); } catch (e2) {} best = null; }
        throw e;
      } finally {
        if (cnt) { try { cnt.delete(); } catch (e) {} }
        if (ap) { try { ap.delete(); } catch (e) {} }
        try { contours.delete(); } catch (e) {}
      }
      let quad, found = !!best;
      if (best) {
        const pts = []; for (let i = 0; i < 4; i++) pts.push({ x: best.data32S[i * 2], y: best.data32S[i * 2 + 1] });
        best.delete(); quad = orderPoints(pts);
      } else quad = [{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }];
      T['輪郭検出（最大四角形）'] = now() - t;
      t = now();
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const ow = Math.max(2, Math.round(Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]))));
      const oh = Math.max(2, Math.round(Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]))));
      const sp = keep(cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap((p) => [p.x, p.y])));
      const dp = keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, ow - 1, 0, ow - 1, oh - 1, 0, oh - 1]));
      const M = keep(cv.getPerspectiveTransform(sp, dp));
      const out = keep(new cv.Mat());
      cv.warpPerspective(src, out, M, new cv.Size(ow, oh), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar());
      T['透視変換'] = now() - t;
      T['合計'] = Object.values(T).reduce((a, b) => a + b, 0);
      return { times: T, found, contours: count, out: ow + 'x' + oh };
    } finally {
      for (const m of del) { try { m.delete(); } catch (e) {} }
    }
  }

  // 合成画像（白地＋文字風の線＋四角）を ImageData で返す
  function makeSynthetic(w, h) {
    const cvs = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = cvs.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#000'; x.lineWidth = 14; x.strokeRect(150, 120, w - 300, h - 240);
    let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    x.lineWidth = 6; x.lineCap = 'round';
    for (let y = 260; y < h - 260; y += 46) {
      let px = 260;
      while (px < w - 300) {
        const len = 30 + rnd() * 160; x.beginPath(); x.moveTo(px, y); x.lineTo(Math.min(px + len, w - 260), y); x.stroke(); px += len + 20 + rnd() * 30;
      }
    }
    x.lineWidth = 5;
    for (let i = 0; i < 12; i++) x.strokeRect(300 + rnd() * (w - 900), 300 + rnd() * (h - 800), 120 + rnd() * 300, 80 + rnd() * 200);
    return x.getImageData(0, 0, w, h);
  }

  // OpenCV の Wasm ヒープのバイト数（取れなければ null）
  function wasmHeap(cv) {
    try { const h = cv.HEAP8 || cv.HEAPU8 || cv.HEAP32; if (h && h.buffer) return h.buffer.byteLength; } catch (e) {}
    try { if (cv.asm && cv.asm.memory) return cv.asm.memory.buffer.byteLength; } catch (e) {}
    try { const m = new cv.Mat(1, 1, cv.CV_8UC1); try { return m.data.buffer.byteLength; } finally { m.delete(); } } catch (e) {} // Mat のデータは Wasm メモリの一部
    return null;
  }

  g.CVCORE = { loadCV, pipeline, makeSynthetic, wasmHeap };
})(typeof self !== 'undefined' ? self : window);
