/**
 * R2.0：工作日历计算（跳过周末与节假日）。
 *
 * 节假日数据来自 useHolidays()（全局 + 当前工作区，"YYYY-MM-DD" 字符串）。
 * 所有函数以本地日历日为口径——与 TimeLog/R2 节假日存储一致，规避时区漂移。
 *
 * 用法：组件内 useHolidays() 后 useMemo 建 Set 传入，避免每次渲染重建。
 */

const DAY_MS = 86400000;

/** "YYYY-MM-DD" 本地日历日字符串（不吃时区亏） */
export function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isWeekend(d: Date): boolean {
  const w = d.getDay();
  return w === 0 || w === 6;
}

export function isWorkday(d: Date, holidays: Set<string>): boolean {
  return !isWeekend(d) && !holidays.has(toLocalDateStr(d));
}

/**
 * 从 dateStr 起平移 n 个工作日（n 可为负），返回 ISO 字符串。
 * 起始日本身是否工作日不影响：先标准化到同日，再逐日推进至累计 n 个工作日。
 * 上限保护 400 次步进（约一年多的纯节假日极端情况）。
 */
export function shiftWorkdays(dateStr: string, n: number, holidays: Set<string>): string {
  const d = new Date(dateStr);
  let remaining = Math.abs(Math.round(n));
  const step = n >= 0 ? 1 : -1;
  let guard = 0;
  while (remaining > 0 && guard < 400) {
    d.setDate(d.getDate() + step);
    if (isWorkday(d, holidays)) remaining--;
    guard++;
  }
  // 极端保护触发时退回自然日平移，保证不丢语义
  if (remaining > 0) return new Date(d.getTime() + remaining * step * DAY_MS).toISOString();
  return d.toISOString();
}

/** 闭区间内的自然日数（甘特条宽沿用自然日列，展示口径另算） */
export function calendarDaysBetween(startStr: string, endStr: string): number {
  const ms = new Date(endStr).getTime() - new Date(startStr).getTime();
  return Math.max(1, Math.round(ms / DAY_MS) + 1);
}

/** 闭区间内的工作日数（工期展示口径：跳过周末与节假日） */
export function workdaysBetween(startStr: string, endStr: string, holidays: Set<string>): number {
  const start = new Date(new Date(startStr).toDateString()); // 本地零点
  const end = new Date(new Date(endStr).toDateString());
  if (end.getTime() < start.getTime()) return 0;
  let count = 0;
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    if (isWorkday(d, holidays)) count++;
    if (count > 2000) break; // 保护
  }
  return count;
}
