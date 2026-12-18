// e2e 専用（?fake=1 のときだけ読み込む）：合成画像を JPEG にして返す。台帳に直接足して、処理を通しで確かめる
import { renderFlat } from './proc/synth';

const toBlob = (w: number, h: number, rgba: Uint8ClampedArray, q = 0.95) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', q));
};

export const fakeImages = {
  /** 平らな見開き1枚（細線・余白つき）。台形補正が要らない。戻り値には線の位置も入れる */
  async flat(page = 3) {
    const f = renderFlat(page);
    return { blob: await toBlob(f.W, f.H, f.rgba), width: f.W, height: f.H, hlines: f.paper.hlines, blank: f.paper.blank, figure: f.paper.figure };
  },
  async solid(v: number, w = 600, h = 800) {
    const rgba = new Uint8ClampedArray(w * h * 4).fill(v);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    return { blob: await toBlob(w, h, rgba), width: w, height: h };
  },
};
