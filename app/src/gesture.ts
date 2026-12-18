import { unlockSound } from './sound';
import { startMotion } from './motion';

/** 撮影を始める各ボタンのタップの中で呼ぶ（iOS は音と傾きセンサーの許可がタップの中でないと通らない）。await しない */
export function prepareCapture(handheld: boolean) {
  unlockSound();
  if (handheld) void startMotion();
}
