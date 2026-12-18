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
}

export interface Book {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  settings: BookSettings;
  pages: PageRec[]; // 並び順。ごみ箱のページも位置を保ったまま入る
}
