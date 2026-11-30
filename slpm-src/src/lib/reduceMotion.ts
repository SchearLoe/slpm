import { useSyncExternalStore } from 'react';

/**
 * Bug#2 修复（R3.1 回归发现）：「减弱动效」此前只写 dataset.reduceMotion、无任何消费者，
 * 开关形同虚设。现在统一管理：localStorage 持久化 + <html data-reduce-motion>（CSS 过渡降级）
 * + 自定义事件广播（App 根部 MotionConfig reducedMotion 弹簧/布局动画即时生效）。
 */

const KEY = 'slpm.reduceMotion';
export const REDUCE_MOTION_EVENT = 'slpm:reduce-motion';

export function getReduceMotion(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setReduceMotion(v: boolean): void {
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* 存储不可用时仅本次会话生效 */
  }
  if (v) document.documentElement.dataset.reduceMotion = '1';
  else delete document.documentElement.dataset.reduceMotion;
  window.dispatchEvent(new CustomEvent(REDUCE_MOTION_EVENT));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener(REDUCE_MOTION_EVENT, cb);
  return () => window.removeEventListener(REDUCE_MOTION_EVENT, cb);
}

/** React 侧订阅（App 根部 MotionConfig 使用） */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(subscribe, getReduceMotion, () => false);
}
