import type { QualityMark } from './core/quality';

export type Method = 'handheld' | 'tripod';
export type Layout = 'spread' | 'single';
export type Binding = 'right' | 'left';
export type ColorMode = 'color' | 'gray' | 'bw';

export interface BookSettings {
  method: Method;
  layout: Layout;
  binding: Binding;
  mode: ColorMode; // 本の既定の色（ページごとに変えられる）。古い本には無いので ?? 'gray' で読む
}

export interface PageProcOut {
  key: 'L' | 'R' | 'S';
  w: number;
  h: number;
  bytes: number;
  file: string; // proc/ の中のファイル名。縮小版は同じ名前の .t.jpg
}

export interface PageProc {
  v: number; // 処理の版（やり直すたびに +1。ファイル名に入る。古いファイルを上書きしないため）
  status: 'pending' | 'done' | 'failed';
  quad: [number, number][] | null; // 原本座標の4隅 左上→右上→右下→左下
  quadAuto: boolean; // 自動で見つけたもの=true、手で直した=false
  quad0?: [number, number][] | null; // 自動で見つけた4隅（「自動に戻す」用）
  split: number | null; // 見開きのみ。補正後の画像の幅に対する割合 0..1
  splitAuto: boolean;
  split0?: number | null; // 自動で見つけた分割位置
  mode: ColorMode;
  outs: PageProcOut[];
  warn: ('noquad' | 'nosplit')[];
  error?: string;
  req?: number; // 整え直しの依頼の通し番号。処理中に依頼が変わったら、古い結果は捨てる
  ms?: Record<string, number>; // 工程ごとの時間（デバッグ表示用）
}

/** 学習ボードへ送るときの入力（本ごとに覚える） */
export interface SendInfo {
  grade: string;
  term: string;
  subject: string;
  kind: string;
  title: string;
  lesson: string;
  startPage: string;
  qpages: string;
}

/** 送り済みの記録（出力ページ L/R/S ごと）。v は送った時点の補正の版。版が変わったら送り直しになる */
export interface SentRec { id: string; at: number; v: number; before?: boolean }

export interface PageRec {
  id: string;
  takenAt: number;
  width: number;
  height: number;
  bytes: number;
  layout: Layout;
  binding: Binding;
  mark: QualityMark | null;
  sharp: number | null;
  trashed: boolean;
  trashedAt?: number;
  proc?: PageProc;
  sent?: Record<string, SentRec>;
  sendErr?: Record<string, string>;
  recovered?: boolean; // 台帳に無かった原本を、起動時・本を開く時に見つけて末尾に入れたもの
}

export interface Book {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  settings: BookSettings;
  gen: number; // 台帳の世代番号。a/b 2つのファイルのうち新しい方が正
  exportedAt?: number; // 最後に書き出した日時
  send?: SendInfo;
  pendingDelete?: string[]; // 「ごみ箱を空にする」で消す予定のページID（中断したら次回続きから）
  pages: PageRec[]; // 並び順。ごみ箱のページも位置を保ったまま入る
}
