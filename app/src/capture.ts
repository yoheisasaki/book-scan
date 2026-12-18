import { AutoShutter, type Phase, type Sensitivity } from './core/autoShutter';
import { assessQuality, meanAbsDiff } from './core/quality';
import { openCamera, takePhoto, type CameraHandle } from './camera';
import { analyzeBlob, frameGray, makeThumb } from './imgutil';
import { rotationMagnitude } from './motion';
import * as store from './storage';
import { unlockSound } from './sound';
import type { Book, BookSettings } from './types';
import type { QualityMark } from './core/quality';

export type ViewPhase = Phase | 'shot' | 'busy';

export interface CaptureStatus {
  phase: ViewPhase;
  count: number;
  lastId: string | null;
  lastThumbUrl: string | null;
  lowSpace: boolean;
  error: string | null;
  saveFailed: boolean; // 保存に失敗して自動撮影を止めている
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
  private host: HTMLElement | null = null;
  private loop = 0; // 映像コマの監視ループの世代。カメラを取り直した時、古いループを止める
  private resuming = false;
  private primed = false; // 直前の1枚の比較用画像を用意できるまで、自動では撮らない
  private halted = false; // 保存に失敗した。手動で撮れるまで自動撮影を止める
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
      phase: 'hold', count: active.length, lastId: null, lastThumbUrl: null, lowSpace: false, error: null, saveFailed: false,
      debug: { diff: 0, threshold: 0, floor: 0, rot: 0, novelty: null, stillMs: 0, armed: true, w: 0, h: 0, via: '-' },
    };
  }

  setParams(p: { handheld?: boolean; sensitivity?: Sensitivity; waitMs?: number }) {
    this.shutter.setParams(p);
  }

  private emit(force = false) {
    if (this.stopped) return;
    const now = performance.now();
    if (!force && now - this.lastEmit < 100 && this.status.phase === this.lastPhase) return;
    this.lastEmit = now;
    this.lastPhase = this.status.phase;
    this.o.onStatus({ ...this.status, debug: { ...this.status.debug } });
  }

  async start(host: HTMLElement) {
    this.host = host;
    try {
      if (!(await this.attach())) return;
    } catch (e) {
      this.cameraError(e);
      return;
    }
    void this.requestWake();
    document.addEventListener('visibilitychange', this.onVis);
    void this.checkSpace();
    void this.primePrev();
    this.emit(true);
  }

  private cameraError(e: unknown) {
    const n = (e as DOMException).name;
    this.status.error = n === 'NotAllowedError' ? 'カメラの使用が許可されていません。設定アプリでカメラを許可してください。' : 'カメラを開けません（' + ((e as Error).message || n) + '）';
    this.emit(true);
  }

  /** カメラを開いて映像を出し、監視ループを（取り直して）始める */
  private async attach(): Promise<boolean> {
    const cam = await openCamera();
    if (this.stopped) { cam.stop(); return false; }
    this.cam = cam;
    cam.video.className = 'cam-video';
    this.host!.appendChild(cam.video);
    this.prevGray = null;
    this.frameSmall = null;
    this.lastVideoTime = -1;
    this.loop++;
    this.schedule();
    return true;
  }

  /** 画面が隠れた：カメラを止める（iOS は隠れている間に止めるため、戻った時に取り直す） */
  private suspend() {
    this.loop++;
    this.shutter.restartStill();
    void this.wake?.release().catch(() => undefined);
    this.wake = null;
    if (!this.cam) return;
    this.cam.stop();
    this.cam.video.remove();
    this.cam = null;
    this.frameSmall = null;
    this.prevGray = null;
  }

  private async resume() {
    if (this.stopped || this.cam || this.resuming) return;
    this.resuming = true;
    try {
      if (await this.attach()) {
        this.status.error = null;
        void this.requestWake();
        unlockSound();
        this.emit(true);
      }
    } catch (e) {
      this.cameraError(e);
    } finally {
      this.resuming = false;
    }
  }

  private onVis = () => {
    if (document.visibilityState === 'hidden') this.suspend();
    else void this.resume();
  };
  private async requestWake() {
    try { this.wake = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* 無くても撮れる */ }
  }

  /** 入り直した時：直前の1枚を比較用に戻す（同じページをもう一度撮らない） */
  private async primePrev() {
    try {
      const active = store.activePages(this.o.book);
      const base = this.afterId ? active.find((p) => p.id === this.afterId) : active[active.length - 1];
      if (!base) return;
      const thumb = await store.readThumb(this.o.book.id, base.id);
      this.prevPhotoSmall = (await analyzeBlob(thumb)).small;
      if (!this.o.replaceId && !this.refSmall) this.refSmall = await this.frameLikeSmall(thumb);
    } catch { /* 比べる相手が無いだけ */ } finally {
      this.primed = true;
    }
  }

  /** 写真（サムネ）を、映像コマと同じ手順で縮小する。映像コマとの差を正しく測るため、解析用の縮め方に合わせる */
  private async frameLikeSmall(blob: Blob): Promise<Uint8Array> {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = ANALYSIS_W;
    c.height = Math.round((ANALYSIS_W * bmp.height) / bmp.width);
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return frameGray(x, c.width, c.height).small;
  }

  setPaused(p: boolean) {
    if (!p && this.paused) this.shutter.restartStill(); // 一時停止中に進んだ静止時間は数えない
    this.paused = p;
  }

  setAuto(a: boolean) {
    if (a && !this.auto) this.shutter.restartStill();
    this.auto = a;
  }

  private async checkSpace() {
    const e = await store.estimate();
    this.status.lowSpace = !!e && e.quota > 0 && e.quota - e.usage < 500 * 1024 * 1024;
  }

  stop() {
    this.stopped = true;
    this.loop++;
    document.removeEventListener('visibilitychange', this.onVis);
    void this.wake?.release().catch(() => undefined);
    this.cam?.stop();
    this.cam?.video.remove();
    if (this.status.lastThumbUrl) URL.revokeObjectURL(this.status.lastThumbUrl);
  }

  private schedule() {
    if (this.stopped || !this.cam) return;
    const v = this.cam.video as HTMLVideoElement;
    const gen = this.loop;
    if (typeof v.requestVideoFrameCallback === 'function') {
      v.requestVideoFrameCallback(() => { if (gen !== this.loop) return; this.onFrame(); this.schedule(); });
    } else {
      requestAnimationFrame(() => {
        if (gen !== this.loop) return;
        if (v.currentTime !== this.lastVideoTime) { this.lastVideoTime = v.currentTime; this.onFrame(); }
        this.schedule();
      });
    }
  }

  private onFrame() {
    if (!this.cam) return;
    const v = this.cam.video;
    if (!v.videoWidth) return;
    const w = ANALYSIS_W;
    const h = Math.round((w * v.videoHeight) / v.videoWidth);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.prevGray = null; }
    this.ctx.drawImage(v, 0, 0, w, h);
    const { gray, small } = frameGray(this.ctx, w, h);
    const diff = this.prevGray ? meanAbsDiff(gray, this.prevGray) : 0;
    this.prevGray = gray;
    this.frameSmall = small;

    // 保存中も、めくり（大きな動き）と静止の測定は続ける。撮るのは保存が終わってから
    const t = performance.now();
    const novelty = this.refSmall ? meanAbsDiff(small, this.refSmall) : null;
    const rot = this.o.handheld ? rotationMagnitude() : 0;
    const canShoot = this.auto && !this.paused && !this.busy && !this.halted && this.primed;
    const out = this.shutter.update({ t, diff, rot, novelty, frame: small }, canShoot);
    if (out.shoot) void this.doShoot();
    this.status.phase = t < this.shotUntil ? 'shot' : this.busy ? 'busy' : out.phase;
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
    const cam = this.cam;
    if (this.busy || !cam) return;
    // 撮る直前にカメラが生きているか確かめる。止まっていたら黒コマを撮らないよう、この1枚は撮らない
    // （エラーにはしない。再装着もしないので、復帰後はめくり待ちから再開する）
    if (document.visibilityState !== 'visible' || cam.track.readyState !== 'live') {
      this.shutter.restartStill();
      return;
    }
    this.busy = true;
    const ref = this.frameSmall;
    const book = this.o.book;
    this.shutter.notifyShot(performance.now());
    try {
      let photo;
      try {
        photo = await takePhoto(cam);
      } catch (e) {
        this.shutter.rearm();
        if (document.visibilityState === 'visible') this.status.error = '撮影に失敗しました（' + ((e as Error).message || String(e)) + '）';
        this.emit(true);
        return;
      }
      // 1) 原本を保存し、台帳に載せる。ここまで済んでから「撮りました」を出す
      let rec;
      const base = { orig: photo.blob, thumb: null, width: photo.width, height: photo.height, layout: book.settings.layout, binding: book.settings.binding, mark: store.UNKNOWN_MARK as QualityMark | null, sharp: null };
      try {
        rec = await store.addPage(book.id, base, this.afterId, this.o.replaceId);
      } catch (e) {
        this.halted = true;
        this.shutter.rearm();
        this.status.saveFailed = true;
        const detail = '（' + ((e as Error).message || String(e)) + '）';
        this.status.error = e instanceof store.LedgerOnlyError
          ? '保存の記録だけ失敗しました。自動撮影を止めました。この1枚は次に開いたとき末尾に回収されます。撮り直さないでください。' + detail
          : '保存できませんでした。自動撮影を止めました。この1枚は残っていません。' + detail;
        this.emit(true);
        return;
      }
      this.halted = false;
      this.status.saveFailed = false;
      this.status.error = null;
      if (!this.o.replaceId) this.status.count++;
      if (this.afterId) this.afterId = rec.id;
      this.refSmall = ref;
      this.status.lastId = rec.id;
      this.status.debug.via = photo.via;
      this.shotUntil = performance.now() + 1000;
      this.status.phase = 'shot';
      if (!this.stopped) this.o.onShutter();
      this.emit(true);

      // 2) 品質の解析とサムネ。失敗しても原本は残す（印は「未判定」のまま）
      let sharp: number | null = null;
      let small: Uint8Array | null = null;
      let mark: QualityMark | null = store.UNKNOWN_MARK;
      try {
        const a = await analyzeBlob(photo.blob);
        sharp = a.sharp;
        small = a.small;
        mark = assessQuality({ sharp, history: this.history, dupDiff: this.prevPhotoSmall ? meanAbsDiff(small, this.prevPhotoSmall) : null });
      } catch { /* 未判定のまま */ }
      let thumb: Blob | null = null;
      try { thumb = await makeThumb(photo.blob); } catch { /* 一覧で原本から作り直す */ }
      try { await store.finishPage(book.id, rec.id, { thumb, mark, sharp }); } catch { /* 原本は台帳に載っている */ }
      if (sharp !== null) this.history.push(sharp);
      if (small) this.prevPhotoSmall = small;
      if (!this.stopped) {
        if (this.status.lastThumbUrl) URL.revokeObjectURL(this.status.lastThumbUrl);
        this.status.lastThumbUrl = thumb ? URL.createObjectURL(thumb) : null;
        void this.checkSpace();
        this.emit(true);
        if (this.o.replaceId) this.o.onReplaced?.();
      }
    } finally {
      this.busy = false;
      this.shutter.restartStill(); // 保存中に進んだ静止時間は捨てて、測り直す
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
