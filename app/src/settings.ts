import { useEffect, useState } from 'preact/hooks';
import type { BookSettings } from './types';
import type { Sensitivity } from './core/autoShutter';

export interface AppSettings {
  sound: boolean;
  debug: boolean;
  sensitivity: Sensitivity;
  waitMs: number;
  last: BookSettings;
  autoMode: boolean;
}

const KEY = 'bookscan.settings.v1';
const DEFAULTS: AppSettings = {
  sound: true,
  debug: false,
  sensitivity: 'normal',
  waitMs: 500,
  autoMode: true,
  last: { method: 'handheld', layout: 'spread', binding: 'right', mode: 'gray' },
};

let cur: AppSettings = (() => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
})();
const subs = new Set<() => void>();

export const getSettings = () => cur;
export function updateSettings(p: Partial<AppSettings>) {
  cur = { ...cur, ...p };
  try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* 保存できなくても動かす */ }
  subs.forEach((f) => f());
}
export function useSettings(): AppSettings {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  return cur;
}
