import { describe, it, expect } from 'vitest';
import { AutoShutter } from './autoShutter';

const DT = 40; // 25fps

/** 一定の差分値を ms 分だけ流し、撮れの合図が出た時刻の一覧を返す */
function run(s: AutoShutter, t0: number, ms: number, diff: (i: number) => number, opts: { rot?: number; novelty?: number | null } = {}) {
  const shots: number[] = [];
  let t = t0;
  let last;
  for (let i = 0; t < t0 + ms; i++, t += DT) {
    last = s.update({ t, diff: diff(i), rot: opts.rot ?? 0, novelty: opts.novelty === undefined ? 100 : opts.novelty });
    if (last.shoot) shots.push(t);
  }
  return { shots, t, last: last! };
}
const still = () => 0.4;
const moving = () => 30;

describe('自動撮影の状態機械', () => {
  it('静止して待ち時間がたつと、最初の1枚を撮る（novelty なし）', () => {
    const s = new AutoShutter({ handheld: false });
    const r = run(s, 0, 2000, still, { novelty: null });
    expect(r.shots.length).toBe(1);
    expect(r.shots[0]).toBeGreaterThanOrEqual(500);
    expect(r.shots[0]).toBeLessThan(700);
  });

  it('待ち時間より短い静止では撮らない', () => {
    const s = new AutoShutter({ handheld: false, waitMs: 500 });
    let t = 0;
    let n = 0;
    for (let k = 0; k < 5; k++) {
      n += run(s, t, 300, still, { novelty: null }).shots.length;
      t += 300;
      n += run(s, t, 200, moving, { novelty: null }).shots.length;
      t += 200;
    }
    expect(n).toBe(0);
  });

  it('撮ったあと、同じページが止まっていても二度撮らない', () => {
    const s = new AutoShutter({ handheld: false });
    const a = run(s, 0, 1500, still, { novelty: null });
    expect(a.shots.length).toBe(1);
    const b = run(s, a.t, 5000, still, { novelty: 0 });
    expect(b.shots.length).toBe(0);
  });

  it('めくり（大きな動き）のあと、別のページで止まれば撮る', () => {
    const s = new AutoShutter({ handheld: false });
    let r = run(s, 0, 1500, still, { novelty: null });
    let t = r.t;
    const total: number[] = [...r.shots];
    for (let k = 0; k < 4; k++) {
      r = run(s, t, 600, moving, { novelty: 40 });
      t = r.t;
      r = run(s, t, 1500, still, { novelty: 40 });
      t = r.t;
      total.push(...r.shots);
    }
    expect(total.length).toBe(5);
  });

  it('めくっても同じページ（手ぶれ）なら撮らない', () => {
    const s = new AutoShutter({ handheld: false });
    let r = run(s, 0, 1500, still, { novelty: null });
    let t = r.t;
    let n = 0;
    for (let k = 0; k < 3; k++) {
      r = run(s, t, 500, moving, { novelty: 1 });
      t = r.t;
      r = run(s, t, 1500, still, { novelty: 1 });
      t = r.t;
      n += r.shots.length;
    }
    expect(n).toBe(0);
    // その後、本当に別のページになれば撮る
    r = run(s, t, 1500, still, { novelty: 30 });
    expect(r.shots.length).toBe(1);
  });

  it('手持ちで回転が大きい間は撮らない。収まれば撮る', () => {
    const s = new AutoShutter({ handheld: true });
    const a = run(s, 0, 3000, still, { novelty: null, rot: 20 });
    expect(a.shots.length).toBe(0);
    const b = run(s, a.t, 1500, still, { novelty: null, rot: 1 });
    expect(b.shots.length).toBe(1);
  });

  it('固定台モードでは回転を見ない', () => {
    const s = new AutoShutter({ handheld: false });
    const a = run(s, 0, 1500, still, { novelty: null, rot: 50 });
    expect(a.shots.length).toBe(1);
  });

  it('ノイズ床が上がっても、しきい値が追従して撮れる', () => {
    const s = new AutoShutter({ handheld: false });
    // 床が 3 前後（固定の小さいしきい値だと永遠に静止にならない）
    let seed = 1;
    const noisy = () => { seed = (seed * 16807) % 2147483647; return 2.5 + (seed % 100) / 100; };
    const r = run(s, 0, 8000, noisy, { novelty: null });
    expect(r.shots.length).toBe(1);
    expect(r.last.threshold).toBeGreaterThan(5);
  });

  it('ノイズ床が下がれば、しきい値も下がる', () => {
    const s = new AutoShutter({ handheld: false });
    run(s, 0, 8000, () => 3.5, { novelty: 0 });
    const hi = run(s, 8000, 40, () => 3.5, { novelty: 0 }).last.threshold;
    const lo = run(s, 8040, 8000, () => 0.3, { novelty: 0 }).last.threshold;
    expect(hi).toBeGreaterThan(6);
    expect(lo).toBeLessThan(2);
  });

  it('感度「するどい」は「にぶい」よりしきい値が低い', () => {
    const a = new AutoShutter({ sensitivity: 'sharp', handheld: false });
    const b = new AutoShutter({ sensitivity: 'dull', handheld: false });
    const ta = run(a, 0, 2000, () => 2, { novelty: 0 }).last.threshold;
    const tb = run(b, 0, 2000, () => 2, { novelty: 0 }).last.threshold;
    expect(ta).toBeLessThan(tb);
  });

  it('手動で撮ったあとも、めくるまで自動では撮らない', () => {
    const s = new AutoShutter({ handheld: false });
    run(s, 0, 300, moving, { novelty: 40 });
    s.notifyShot(300);
    const a = run(s, 340, 3000, still, { novelty: 40 });
    expect(a.shots.length).toBe(0);
    run(s, a.t, 400, moving, { novelty: 40 });
    const b = run(s, a.t + 400, 1500, still, { novelty: 40 });
    expect(b.shots.length).toBe(1);
  });
});
