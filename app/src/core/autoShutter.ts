// 自動撮影の状態機械。DOM に依存しない純粋なロジック。
export type Sensitivity = 'dull' | 'normal' | 'sharp';
export type Phase = 'flip' | 'hold' | 'steady'; // めくってください／止めてください／そのまま

export interface ShutterParams {
  sensitivity: Sensitivity;
  waitMs: number;
  handheld: boolean;
  noveltyThreshold: number; // 直前の1枚との違い（平均絶対差）がこれ以上で「別のページ」
  minGapMs: number;
}

export interface ShutterInput {
  t: number; // ms
  diff: number; // 前コマとの平均絶対差
  rot: number; // 回転の大きさ deg/s（無ければ 0）
  novelty: number | null; // 直前に撮った1枚との差。まだ撮っていなければ null
}

export interface ShutterOutput {
  phase: Phase;
  shoot: boolean;
  threshold: number;
  bigThreshold: number;
  floor: number;
  stillMs: number;
  armed: boolean;
}

export const DEFAULT_PARAMS: ShutterParams = {
  sensitivity: 'normal',
  waitMs: 500,
  handheld: true,
  noveltyThreshold: 6,
  minGapMs: 400,
};

const K: Record<Sensitivity, number> = { dull: 2.6, normal: 2.0, sharp: 1.5 };
const MIN_THR: Record<Sensitivity, number> = { dull: 1.5, normal: 1.2, sharp: 1.0 };
const ROT_THR: Record<Sensitivity, number> = { dull: 8, normal: 5, sharp: 3.5 };
const WINDOW = 150;
const MAX_THR = 10;

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))));
  return s[i];
}

export class AutoShutter {
  params: ShutterParams;
  private diffs: number[] = [];
  private armed = true;
  private stillSince: number | null = null;
  private bigCount = 0;
  private lastShotT = -Infinity;

  constructor(params: Partial<ShutterParams> = {}) {
    this.params = { ...DEFAULT_PARAMS, ...params };
  }

  setParams(p: Partial<ShutterParams>) {
    this.params = { ...this.params, ...p };
  }

  /** 手動で撮った時など、撮影済みとして扱う（次のめくりまで撮らない） */
  notifyShot(t: number) {
    this.armed = false;
    this.lastShotT = t;
    this.bigCount = 0;
  }

  /** 撮影に失敗した時、もう一度撮れる状態に戻す */
  rearm() {
    this.armed = true;
  }

  reset() {
    this.diffs = [];
    this.armed = true;
    this.stillSince = null;
    this.bigCount = 0;
    this.lastShotT = -Infinity;
  }

  update(inp: ShutterInput): ShutterOutput {
    const p = this.params;
    this.diffs.push(inp.diff);
    if (this.diffs.length > WINDOW) this.diffs.shift();
    const floor = this.diffs.length >= 10 ? percentile(this.diffs, 0.2) : 1.5;
    const threshold = Math.min(MAX_THR, Math.max(MIN_THR[p.sensitivity], floor * K[p.sensitivity] + 0.6));
    const bigThreshold = Math.max(threshold * 2.5, 5);

    const rotOk = !p.handheld || inp.rot < ROT_THR[p.sensitivity];
    const still = inp.diff < threshold && rotOk;
    if (still) {
      if (this.stillSince === null) this.stillSince = inp.t;
    } else {
      this.stillSince = null;
    }
    const stillMs = this.stillSince === null ? 0 : inp.t - this.stillSince;

    if (inp.diff >= bigThreshold) this.bigCount++;
    else this.bigCount = 0;
    if (!this.armed && this.bigCount >= 2) this.armed = true;

    const different = inp.novelty === null || inp.novelty >= p.noveltyThreshold;
    let shoot = false;
    if (this.armed && stillMs >= p.waitMs && different && inp.t - this.lastShotT >= p.minGapMs) {
      shoot = true;
      this.notifyShot(inp.t);
    }

    let phase: Phase;
    if (!this.armed) phase = 'flip';
    else if (still && stillMs >= p.waitMs && !different) phase = 'flip'; // 止まっているが同じページ
    else phase = still ? 'steady' : 'hold';
    return { phase, shoot, threshold, bigThreshold, floor, stillMs, armed: this.armed };
  }
}
