import type { WorkspaceMember } from '@/types';
import type { LiquidSelectOption } from '@/components/ui/LiquidSelect';

/**
 * R2.1：负责人/成员选择器选项 —— 按成员主属部门分组（无部门成员不分组，排在最前）。
 * 三处共用：NewTaskModal / EditTaskModal / 智能详情改派。
 */
export function memberSelectOptions(members: WorkspaceMember[], currentUserId?: string): LiquidSelectOption[] {
  const toOpt = (m: WorkspaceMember): LiquidSelectOption => ({
    value: m.userId,
    label: `${m.name}${m.userId === currentUserId ? '（我）' : ''}`,
    ...(m.departments?.[0] ? { group: m.departments[0].name } : {}),
  });
  const self = members.find((m) => m.userId === currentUserId);
  const rest = members.filter((m) => m.userId !== currentUserId).map(toOpt);
  return self ? [toOpt(self), ...rest] : rest;
}
