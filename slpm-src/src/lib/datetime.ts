/**
 * ISO 时间 ↔ datetime-local 输入值转换。
 *
 * datetime-local 输入框的值是「无时区的本地时间字符串」；
 * 若直接对 ISO（UTC）字符串 slice(0,16)，回显的是 UTC 时刻，
 * 保存时再按本地时区解析会产生时区漂移（UTC+8 下每次编辑偏移 8 小时）。
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO（UTC）→ datetime-local 输入值（本地时间） */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
