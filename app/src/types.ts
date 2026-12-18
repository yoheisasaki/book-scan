import type { QualityMark } from './core/quality';

export type Method = 'handheld' | 'tripod';
export type Layout = 'spread' | 'single';
export type Binding = 'right' | 'left';

export interface BookSettings {
  method: Method;
  layout: Layout;
  binding: Binding;
}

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
  recovered?: boolean; // 台帳に無かった原本を、起動時・本を開く時に見つけて末尾に入れたもの
}

export interface Book {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  settings: BookSettings;
  gen: number; // 台帳の世代番号。a/b 2つのファイルのうち新しい方が正
  pendingDelete?: string[]; // 「ごみ箱を空にする」で消す予定のページID（中断したら次回続きから）
  pages: PageRec[]; // 並び順。ごみ箱のページも位置を保ったまま入る
}
