// 台帳（book.json）は a/b の2つのファイルを交互に書く。読むときは、正常に読める方のうち世代番号が新しい方。
import type { Book } from '../types';

export type Slot = 'a' | 'b';
export const slotFile = (s: Slot) => `book.${s}.json`;

export function parseLedger(text: string | null | undefined): Book | null {
  if (!text) return null;
  try {
    const b = JSON.parse(text) as Book;
    if (!b || typeof b.id !== 'string' || !Array.isArray(b.pages) || typeof b.gen !== 'number') return null;
    return b;
  } catch {
    return null;
  }
}

export function pickNewest(a: string | null, b: string | null): { book: Book; slot: Slot } | null {
  const ba = parseLedger(a);
  const bb = parseLedger(b);
  if (ba && bb) return bb.gen > ba.gen ? { book: bb, slot: 'b' } : { book: ba, slot: 'a' };
  if (ba) return { book: ba, slot: 'a' };
  if (bb) return { book: bb, slot: 'b' };
  return null;
}

/** 次に書く先：いま読めている新しい方の「反対側」。何も読めなければ a */
export const nextSlot = (cur: Slot | null): Slot => (cur === 'a' ? 'b' : 'a');
