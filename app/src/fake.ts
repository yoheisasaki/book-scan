// ?fake=1 のときカメラの代わりに使う偽カメラ。「ページ番号つきの文字だらけの紙」を canvas に描いて captureStream する。
// ?fakeSize=3024x4032 のように寸法を変えられる（描く内容は 600x800 を拡大するだけ）。既定は 600x800
const SIZE = new URLSearchParams(location.search).get('fakeSize')?.match(/^(\d+)x(\d+)$/);
const W = SIZE ? Number(SIZE[1]) : 600;
const H = SIZE ? Number(SIZE[2]) : 800;
const BASE_W = 600;
const BASE_H = 800;

interface FakeApi {
  turn(): Promise<void>;
  shake(ms?: number): Promise<void>;
  setBlur(on: boolean): void;
  page(): number;
}
declare global {
  interface Window { __fake?: FakeApi }
}

function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

function drawPaper(ctx: CanvasRenderingContext2D, page: number, ox: number, oy: number, blur: boolean) {
  const W = BASE_W;
  const H = BASE_H;
  ctx.save();
  ctx.scale(ctx.canvas.width / W, ctx.canvas.height / H);
  ctx.fillStyle = '#3a3630';
  ctx.fillRect(0, 0, W, H);
  ctx.translate(ox, oy);
  if (blur) ctx.filter = 'blur(6px)';
  ctx.fillStyle = '#f6f2e8';
  ctx.fillRect(30, 30, W - 60, H - 60);
  ctx.fillStyle = '#1b1b1b';
  ctx.font = 'bold 120px sans-serif';
  ctx.fillText(String(page), 60, 160);
  const r = rng(page * 7919);
  ctx.font = '16px sans-serif';
  for (let y = 200; y < H - 60; y += 24) {
    let x = 60;
    while (x < W - 90) {
      const w = 20 + Math.floor(r() * 60);
      ctx.fillRect(x, y - 10, w, 8);
      x += w + 10;
    }
  }
  ctx.restore();
}

// 紙の状態は撮影画面を出入りしても続く（「つづけて撮る」で入り直した時、同じ紙が写っているのを再現する）
let page = 1;
let ox = 0;
let oy = 0;
let blur = false;
let busy = false;
let timer: ReturnType<typeof setInterval> | null = null;

export function createFakeStream(): MediaStream {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const draw = () => drawPaper(ctx, page, ox, oy, blur);
  draw();
  if (timer) clearInterval(timer);
  timer = setInterval(draw, 33);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  window.__fake = {
    page: () => page,
    setBlur: (on) => { blur = on; },
    async turn() {
      if (busy) return;
      busy = true;
      const t0 = performance.now();
      const dur = 700;
      while (performance.now() - t0 < dur) {
        const k = (performance.now() - t0) / dur;
        ox = Math.sin(k * Math.PI) * 220 * (k < 0.5 ? 1 : -0.4);
        oy = Math.sin(k * Math.PI * 2) * 30;
        await sleep(16);
      }
      page++;
      ox = 0;
      oy = 0;
      busy = false;
    },
    async shake(ms = 1500) {
      if (busy) return;
      busy = true;
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        ox = (Math.random() - 0.5) * 30;
        oy = (Math.random() - 0.5) * 30;
        await sleep(33);
      }
      ox = 0;
      oy = 0;
      busy = false;
    },
  };
  return c.captureStream(30);
}
