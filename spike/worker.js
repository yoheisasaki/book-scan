// OpenCV.js を Worker で動かす
importScripts('vendor/opencv.js', 'cvcore.js');
let cvm = null, img = null;
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const r = await CVCORE.loadCV(); cvm = r.cv;
      self.postMessage({ type: 'init', ms: r.ms, wasm: CVCORE.wasmHeap(cvm) });
    } else if (m.type === 'setimage') {
      img = { data: new Uint8ClampedArray(m.buf), width: m.width, height: m.height };
      self.postMessage({ type: 'setimage' });
    } else if (m.type === 'run') {
      const r = CVCORE.pipeline(cvm, img);
      self.postMessage({ type: 'run', r, heap: self.performance && performance.memory ? performance.memory.usedJSHeapSize : null, wasm: CVCORE.wasmHeap(cvm) });
    }
  } catch (err) {
    self.postMessage({ type: 'error', error: String(err && err.message || err) });
  }
};
