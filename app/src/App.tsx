import { useEffect, useState } from 'preact/hooks';
import { clearHash, parseConnect, setBoard } from './connect';
import type { BoardConn } from './connect';
import { Home } from './views/Home';
import { Setup } from './views/Setup';
import { Capture } from './views/Capture';
import { List } from './views/List';
import { Viewer } from './views/Viewer';
import { Adjust } from './views/Adjust';
import { Settings } from './views/Settings';
import { Confirm } from './views/common';

export type Route =
  | { v: 'home' }
  | { v: 'setup' }
  | { v: 'capture'; bookId: string; afterId?: string | null; replaceId?: string | null }
  | { v: 'list'; bookId: string; tab?: 'pages' | 'trash' }
  | { v: 'viewer'; bookId: string; pageId: string; tab: 'pages' | 'trash' }
  | { v: 'adjust'; bookId: string; pageId: string; tab: 'pages' | 'trash' };

export interface Nav { go(r: Route): void; openSettings(): void }

export function App() {
  const [route, setRoute] = useState<Route>({ v: 'home' });
  const [showSettings, setShowSettings] = useState(false);
  const [offer, setOffer] = useState<BoardConn | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const check = () => {
      if (!location.hash.startsWith('#connect=')) return;
      const c = parseConnect(location.hash);
      if (c) setOffer(c); else { setBad(true); clearHash(); }
    };
    check();
    addEventListener('hashchange', check);
    return () => removeEventListener('hashchange', check);
  }, []);
  const nav: Nav = { go: setRoute, openSettings: () => setShowSettings(true) };
  return (
    <>
      {route.v === 'home' && <Home nav={nav} />}
      {route.v === 'setup' && <Setup nav={nav} />}
      {route.v === 'capture' && <Capture key={route.bookId + (route.replaceId ?? '') + (route.afterId ?? '')} nav={nav} r={route} />}
      {route.v === 'list' && <List nav={nav} r={route} />}
      {route.v === 'viewer' && <Viewer nav={nav} r={route} />}
      {route.v === 'adjust' && <Adjust nav={nav} r={route} />}
      {offer && (
        <Confirm title="学習ボードにつなぎますか？" body="この端末に、学習ボードのアドレスと合言葉を保存します。" ok="つなぐ"
          onCancel={() => { setOffer(null); clearHash(); }} onOk={() => { setBoard(offer); setOffer(null); clearHash(); }} />
      )}
      {bad && <Confirm title="つなぎ方が読めませんでした" body="リンクが途中で切れているかもしれません。送ってくれた人に、もう一度リンクを頼んでください。" ok="わかった" onCancel={() => setBad(false)} onOk={() => setBad(false)} />}
      {showSettings && <Settings onClose={() => setShowSettings(false)} />}
    </>
  );
}
