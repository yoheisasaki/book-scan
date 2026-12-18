import { AutoShutter, type Phase, type Sensitivity } from './core/autoShutter';
import { assessQuality, meanAbsDiff } from './core/quality';
import { openCamera, takePhoto, type CameraHandle } from './camera';
import { analyzeBlob, frameGray, makeThumb } from './imgutil';
import { rotationMagnitude } from './motion';
import * as store from './storage';
import type { Book, BookSettings } from './types';

export type ViewPhase = Phase | 'shot' | 'busy';

export interface CaptureStatus {
  phase: ViewPhase;
  count: number;
  lastId: string | null;
  lastThumbUrl: string | null;
  lowSpace: boolean;
  error: string | null;
  debug: { diff: number; threshold: number; floor: number; rot: number; novelty: number | null; stillMs: number; armed: boolean; w: number; h: number; via: string };
}

export interface CaptureOptions {
  book: Book;
  afterId?: string | null;
  replaceId?: string | null;
  handheld: boolean;
  sensitivity: Sensitivity;
  waitMs: number;
  onStatus(s: CaptureStatus): void;
  onShutter(): void; // フラッシュと音
  onReplaced?(): void;
}

const ANALYSIS_W = 320;

export class CaptureController {
  private cam: CameraHandle | null = null;
  private shutter: AutoShutter;
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  private prevGray: Uint8Array | null = null;
  private frameSmall: Uint8Array | null = null;
  private refSmall: Uint8Array | null = null; // 直前に撮った1枚（映像コマ）の縮小画像
  private prevPhotoSmall: Uint8Array | null = null;
  private history: number[] = [];
  private afterId: string | null;
  private busy = false;
  private stopped = false;
  private lastVideoTime = -1;
  private wake: WakeLockSentinel | null = null;
  private shotUntil = 0;
  private lastEmit = 0;
  private lastPhase: ViewPhase | null = null;
  paused = false;
  auto = true;
  status: CaptureStatus;

  constructor(private o: CaptureOptions) {
    this.shutter = new AutoShutter({ handheld: o.handheld, sensitivity: o.sensitivity, waitMs: o.waitMs });
    this.afterId = o.afterId ?? null;
    const active = store.activePages(o.book);
    this.history = active.map((p) => p.sharp).filter((v): v is number => typeof v === 'number');
    this.status = {
      phase: 'hold', count: active.length, lastId: null, lastThumbUrl: null, lowSpace: false, error: null,
      debug: { diff: 0, threshold: 0, floor: 0, rot: 0, novelty: null, stillMs: 0, armed: true, w: 0, h: 0, via: '-' },
    };
  }

  setParams(p: { handheld?: boolean; sensitivity?: Sensitivity; waitMs?: number }) {
    this.shutter.setParams(p);
  }

  private emit(force = false) {
    const now = performance.now();
    if (!force && now - this.lastEmit < 100 && this.status.phase === this.lastPhase) return;
    this.lastEmit = now;
    this.lastPhase = this.status.phase;
    this.o.onStatus({ ...this.status, debug: { ...this.status.debug } });
  }

  async start(host: HTMLElement) {
    try {
      this.cam = await openCamera();
    } catch (e) {
      const n = (e as DOMException).name;
      this.status.error = n === 'NotAllowedError' ? 'カメラの使用が許可されていません。設定アプリでカメラを許可してください。' : 'カメラを開けません（' + ((e as Error).message || n) + '）';
      this.emit(true);
      return;
    }
    const v = this.cam.video;
    v.className = 'cam-video';
    host.appendChild(v);
    void this.requestWake();
    document.addEventListener('visibilitychange', this.onVis);
    void this.checkSpace();
    void this.primePrev();
    this.emit(true);
    this.schedule();
  }

  private onVis = () => { if (document.visibilityState === 'visible') void this.requestWake(); };
  private async requestWake() {
    try { this.wake = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* 無くても撮れる */ }
  }

  private async primePrev() {
    const active = store.activePages(this.o.book);
    const base = this.afterId ? active.find((p) => p.id === this.afterId) : active[active.length - 1];
    if (!base) return;
    try {
      this.prevPhotoSmall = (await analyzeBlob(await store.readThumb(this.o.book.id, base.id))).small;
    } catch { /* 比べる相手が無いだけ */ }
  }

  private async checkSpace() {
    const e = await store.estimate();
    this.status.lowSpace = !!e && e.quota > 0 && e.quota - e.usage < 500 * 1024 * 1024;
  }

  stop() {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onVis);
    void this.wake?.release().catch(() => undefined);
    this.cam?.stop();
    this.cam?.video.remove();
    if (this.status.lastThumbUrl) URL.revokeObjectURL(this.status.lastThumbUrl);
  }

  private schedule() {
    if (this.stopped || !this.cam) return;
    const v = this.cam.video as HTMLVideoElement;
    if (typeof v.requestVideoFrameCallback === 'function') {
      v.requestVideoFrameCallback(() => { this.onFrame(); this.schedule(); });
    } else {
      requestAnimationFrame(() => {
        if (v.currentTime !== this.lastVideoTime) { this.lastVideoTime = v.currentTime; this.onFrame(); }
        this.schedule();
      });
    }
  }

  private onFrame() {
    const v = this.cam!.video;
    if (!v.videoWidth) return;
    const w = ANALYSIS_W;
    const h = Math.round((w * v.videoHeight) / v.videoWidth);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.prevGray = null; }
    this.ctx.drawImage(v, 0, 0, w, h);
    const { gray, small } = frameGray(this.ctx, w, h);
    const diff = this.prevGray ? meanAbsDiff(gray, this.prevGray) : 0;
    this.prevGray = gray;
    this.frameSmall = small;
    if (this.busy) return;

    const t = performance.now();
    const novelty = this.refSmall ? meanAbsDiff(small, this.refSmall) : null;
    const rot = this.o.handheld ? rotationMagnitude() : 0;
    const out = this.shutter.update({ t, diff, rot, novelty });
    const active = this.auto && !this.paused;
    if (out.shoot) {
      if (active) void this.doShoot();
      else this.shutter.rearm();
    }
    this.status.phase = t < this.shotUntil ? 'shot' : out.phase;
    this.status.debug = { diff, threshold: out.threshold, floor: out.floor, rot, novelty, stillMs: out.stillMs, armed: out.armed, w: v.videoWidth, h: v.videoHeight, via: this.status.debug.via };
    this.emit();
  }

  /** 手動シャッター */
  async manualShot() {
    if (this.busy || !this.cam) return;
    this.shutter.notifyShot(performance.now());
    await this.doShoot();
  }

  private async doShoot() {
    if (this.busy || !this.cam) return;
    this.busy = true;
    const ref = this.frameSmall;
    this.shutter.notifyShot(performance.now());
    try {
      const photo = await takePhoto(this.cam);
      this.o.onShutter();
      const { sharp, small } = await analyzeBlob(photo.blob);
      const mark = assessQuality({
        sharp,
        history: this.history,
        dupDiff: this.prevPhotoSmall ? meanAbsDiff(small, this.prevPhotoSmall) : null,
      });
      const thumb = await makeThumb(photo.blob);
      const book = this.o.book;
      const np = { orig: photo.blob, thumb, width: photo.width, height: photo.height, layout: book.settings.layout, binding: book.settings.binding, mark, sharp };
      let rec;
      if (this.o.replaceId) rec = await store.replacePage(book.id, this.o.replaceId, np);
      else {
        rec = await store.addPage(book.id, np, this.afterId);
        this.status.count++;
      }
      if (this.afterId) this.afterId = rec.id;
      this.history.push(sharp);
      this.prevPhotoSmall = small;
      this.refSmall = ref;
      if (this.status.lastThumbUrl) URL.revokeObjectURL(this.status.lastThumbUrl);
      this.status.lastId = rec.id;
      this.status.lastThumbUrl = URL.createObjectURL(thumb);
      this.status.debug.via = photo.via;
      this.shotUntil = performance.now() + 1000;
      this.status.phase = 'shot';
      void this.checkSpace();
      this.emit(true);
      if (this.o.replaceId) this.o.onReplaced?.();
    } catch (e) {
      this.shutter.rearm();
      this.status.error = '撮影に失敗しました（' + ((e as Error).message || String(e)) + '）';
      this.emit(true);
    } finally {
      this.busy = false;
    }
  }

  /** 直前の1枚を取り消す（ごみ箱へ） */
  async undoLast() {
    const id = this.status.lastId;
    if (!id) return;
    await store.trashPage(this.o.book.id, id);
    if (!this.o.replaceId) this.status.count = Math.max(0, this.status.count - 1);
    if (this.afterId === id) {
      const b = await store.getBook(this.o.book.id);
      const i = b.pages.findIndex((p) => p.id === id);
      const prev = b.pages.slice(0, i).reverse().find((p) => !p.trashed);
      this.afterId = prev?.id ?? null;
    }
    this.status.lastId = null;
    if (this.status.lastThumbUrl) URL.revokeObjectURL(this.status.lastThumbUrl);
    this.status.lastThumbUrl = null;
    this.refSmall = null;
    this.emit(true);
  }
}

export type { BookSettings };
