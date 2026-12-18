import { useEffect, useState } from 'preact/hooks';
import { persistOnce } from './storage';

/** Blob を読んで object URL にし、消えるとき revoke する */
export function useBlobUrl(load: () => Promise<Blob>, deps: unknown[]): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let u: string | null = null;
    setUrl(null);
    load().then((b) => {
      if (!alive) return;
      u = URL.createObjectURL(b);
      setUrl(u);
    }).catch(() => undefined);
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return url;
}

export const PERSIST_NOTE = 'この端末では、空き容量が少なくなると撮ったデータが消えることがあります。撮り終えたら早めに書き出してください';

/** 端末が「消さないで」の要求を許可していなければ true（容量が逼迫すると OS に消され得る） */
export function usePersistRisk(): boolean {
  const [risk, setRisk] = useState(false);
  useEffect(() => { persistOnce().then((r) => setRisk(r !== 'granted')); }, []);
  return risk;
}
