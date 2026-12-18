// 端末の回転の大きさ（deg/s）。直近 300ms の最大値を返す。取れなければ 0。
let samples: { t: number; v: number }[] = [];
let on = false;
let granted = false;

function handler(e: DeviceMotionEvent) {
  const r = e.rotationRate;
  if (!r) return;
  const v = Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0);
  const t = performance.now();
  samples.push({ t, v });
  while (samples.length && t - samples[0].t > 300) samples.shift();
}

/** タップの中で呼ぶ（iOS は許可の確認が出る） */
export async function startMotion(): Promise<boolean> {
  const DME = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (!DME) return false;
  try {
    if (typeof DME.requestPermission === 'function') {
      granted = (await DME.requestPermission()) === 'granted';
    } else granted = true;
  } catch {
    granted = false;
  }
  if (granted && !on) {
    window.addEventListener('devicemotion', handler);
    on = true;
  }
  return granted;
}

export function stopMotion() {
  window.removeEventListener('devicemotion', handler);
  on = false;
  samples = [];
}

export function rotationMagnitude(): number {
  const t = performance.now();
  let m = 0;
  for (const s of samples) if (t - s.t <= 300 && s.v > m) m = s.v;
  return m;
}
