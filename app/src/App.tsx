import { useState } from 'preact/hooks';
import { Home } from './views/Home';
import { Setup } from './views/Setup';
import { Capture } from './views/Capture';
import { List } from './views/List';
import { Viewer } from './views/Viewer';
import { Adjust } from './views/Adjust';
import { Settings } from './views/Settings';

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
  const nav: Nav = { go: setRoute, openSettings: () => setShowSettings(true) };
  return (
    <>
      {route.v === 'home' && <Home nav={nav} />}
      {route.v === 'setup' && <Setup nav={nav} />}
      {route.v === 'capture' && <Capture key={route.bookId + (route.replaceId ?? '') + (route.afterId ?? '')} nav={nav} r={route} />}
      {route.v === 'list' && <List nav={nav} r={route} />}
      {route.v === 'viewer' && <Viewer nav={nav} r={route} />}
      {route.v === 'adjust' && <Adjust nav={nav} r={route} />}
      {showSettings && <Settings onClose={() => setShowSettings(false)} />}
    </>
  );
}
