import { render } from 'preact';
import { App } from './App';
import * as store from './storage';
import { persistOnce } from './storage';
import './styles.css';

void persistOnce();
// e2e 用：偽カメラのときだけ、保存まわりの関数を外から呼べるようにする
if (new URLSearchParams(location.search).get('fake') === '1') {
  (window as unknown as { __store: typeof store }).__store = store;
  void import('./export/pdf').then((m) => { (window as unknown as { __buildPdf: typeof m.buildPdf }).__buildPdf = m.buildPdf; });
  void import('./fakeImages').then((m) => { (window as unknown as { __fakeImages: typeof m.fakeImages }).__fakeImages = m.fakeImages; });
}
render(<App />, document.getElementById('app')!);
