// OpenCV.js 本体（13MB）を ../spike/vendor から public/vendor/ に置く（git には入れない）
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, '..', '..', 'spike', 'vendor', 'opencv.js');
const dir = join(here, '..', 'public', 'vendor');
const to = join(dir, 'opencv.js');
if (!existsSync(from)) {
  if (existsSync(to)) process.exit(0);
  console.error('opencv.js が見つかりません: ' + from);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
if (!existsSync(to) || statSync(to).size !== statSync(from).size) copyFileSync(from, to);
