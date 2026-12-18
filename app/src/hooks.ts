import { useEffect, useState } from 'preact/hooks';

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
