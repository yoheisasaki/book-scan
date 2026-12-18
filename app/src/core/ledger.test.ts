import { describe, it, expect } from 'vitest';
import { nextSlot, pickNewest } from './ledger';

const L = (gen: number) => JSON.stringify({ id: 'x', gen, pages: [] });

describe('台帳の a/b 選び', () => {
  it('世代の新しい方を読む', () => {
    expect(pickNewest(L(3), L(4))?.slot).toBe('b');
    expect(pickNewest(L(5), L(4))?.slot).toBe('a');
  });
  it('新しい方が壊れていたら、古くても正常な方を読む', () => {
    expect(pickNewest(L(3), '{"id":"x","gen":4,"pag')?.slot).toBe('a');
    expect(pickNewest('', L(2))?.slot).toBe('b');
  });
  it('どちらも読めなければ null', () => {
    expect(pickNewest(null, '{')).toBeNull();
  });
  it('書き込み先は読めている方の反対側（唯一正常な方を上書きしない）', () => {
    expect(nextSlot('a')).toBe('b');
    expect(nextSlot('b')).toBe('a');
    expect(nextSlot(null)).toBe('a');
  });
});
