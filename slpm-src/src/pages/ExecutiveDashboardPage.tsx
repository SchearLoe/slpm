import React from 'react';
import { motion } from 'framer-motion';
import {
  Crown,
  Building2,
  Timer,
  AlertTriangle,
  ListTodo,
  Gauge,
  Users,
  TrendingUp,
  Info,
  RefreshCw,
  Banknote,
  Wallet,
} from 'lucide-react';
import { GlassCard } from '@/components/ui/GlassCard';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { QueryError } from '@/components/QueryError';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { springSoft } from '@/lib/motion';
import { useExecutiveDashboard } from '@/lib/queries';
import { WORKSPACE_STAGE } from '@/types';

/**
 * R3.1：领导驾驶舱（Executive Dashboard）—— 全局只读聚合。
 * 三张盘：经营盘（项目阶段漏斗）/ 资源盘（部门工时 + 成员 Top10）/ 交付盘（项目健康度 + 逾期任务）。
 * 数据全部来自既有业务表实时聚合，页面顶部标注统计时点（generatedAt）。
 */

const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

// 偏差环色：≤100% 健康，≤120% 关注，>120% 超支
const deviationTone = (v: number | null) => {
  if (v === null) return 'text-white/30';
  if (v > 120) return 'text-rose-300';
  if (v > 100) return 'text-amber-300';
  return 'text-emerald-300';
};

export const ExecutiveDashboardPage: React.FC = () => {
  const dashQ = useExecutiveDashboard();
  const dash = dashQ.data;

  if (dashQ.isLoading) {
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <SkeletonCards cards={4} />
      </div>
    );
  }
  if (dashQ.isError) {
    return (
      <div className="p-4 sm:p-6">
        <QueryError onRetry={() => dashQ.refetch()} />
      </div>
    );
  }
  if (!dash) return null;

  const stageMap = new Map(dash.business.byStage.map((s) => [s.stage, s.count]));
  const maxStageCount = Math.max(1, ...dash.business.byStage.map((s) => s.count));
  const maxDeptHours = Math.max(1, ...dash.resource.departments.map((d) => d.hours));
  const overdueCount = dash.delivery.overdueTasks.length;

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {dashQ.isFetching && (
        <div className="flex justify-end">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-white/35">
            <RefreshCw className="w-3 h-3 animate-spin" /> 刷新中…
          </span>
        </div>
      )}

      {/* KPI 头 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard className="p-4">
          <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
            <Building2 className="w-3.5 h-3.5 text-emerald-300/80" /> 在建项目
          </div>
          <div className="text-[28px] font-extrabold text-white leading-none">
            <AnimatedNumber value={dash.business.activeProjects} />
            <span className="text-[12px] font-medium text-white/35 ml-2">共 {dash.business.totalProjects} 个</span>
          </div>
        </GlassCard>
        <GlassCard className="p-4">
          <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
            <Timer className="w-3.5 h-3.5 text-cyan-300/80" /> 本月总工时（{dash.month}）
          </div>
          <div className="text-[28px] font-extrabold text-white leading-none">
            <AnimatedNumber value={dash.resource.monthTotalHours} />
            <span className="text-[12px] font-medium text-white/35 ml-2">h</span>
          </div>
        </GlassCard>
        <GlassCard className="p-4">
          <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-300/80" /> 风险项目
          </div>
          <div className={`text-[28px] font-extrabold leading-none ${dash.delivery.atRiskCount > 0 ? 'text-amber-300' : 'text-white'}`}>
            <AnimatedNumber value={dash.delivery.atRiskCount} />
            <span className="text-[12px] font-medium text-white/35 ml-2">/{dash.delivery.projectCount} 在营</span>
          </div>
        </GlassCard>
        <GlassCard className="p-4">
          <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
            <ListTodo className="w-3.5 h-3.5 text-rose-300/80" /> 逾期任务 Top10
          </div>
          <div className={`text-[28px] font-extrabold leading-none ${overdueCount > 0 ? 'text-rose-300' : 'text-white'}`}>
            <AnimatedNumber value={overdueCount} />
            <span className="text-[12px] font-medium text-white/35 ml-2">条</span>
          </div>
        </GlassCard>
      </div>

      {/* 口径说明 */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-white/30 px-1">
        <span className="inline-flex items-center gap-1.5">
          <Info className="w-3 h-3" /> 数据为实时聚合，统计时点 {fmtDateTime(dash.generatedAt)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Crown className="w-3 h-3 text-amber-300/60" /> 领导驾驶舱 · 只读
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* 经营盘：阶段漏斗 */}
        <GlassCard className="p-5 xl:col-span-1">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="w-4 h-4 text-emerald-300" />
            <span className="text-[14px] font-bold text-white">经营盘 · 项目阶段分布</span>
          </div>
          <div className="space-y-2.5">
            {WORKSPACE_STAGE.map((stage) => {
              const count = stageMap.get(stage) ?? 0;
              const closed = stage === '关闭';
              return (
                <div key={stage} className="flex items-center gap-2.5">
                  <span className={`w-14 shrink-0 text-[11px] text-right ${closed ? 'text-white/30' : 'text-white/55'}`}>{stage}</span>
                  <div className="flex-1 h-5 rounded-lg bg-white/[0.04] overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${(count / maxStageCount) * 100}%` }}
                      transition={springSoft}
                      className={`h-full rounded-lg ${closed ? 'bg-slate-400/25' : 'bg-gradient-to-r from-emerald-400/60 to-teal-400/40'}`}
                    />
                  </div>
                  <span className="w-7 text-[12px] font-bold text-white/80 tabular-nums">{count}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-white/40">
            <span>已关闭 {dash.business.closedProjects} 个</span>
            <span>在营 {dash.business.activeProjects} 个</span>
          </div>

          {/* R3.2：合同额 / 回款进度 */}
          <div className="mt-4 pt-3 border-t border-white/[0.06] space-y-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="flex items-center gap-1.5 text-white/55">
                <Banknote className="w-3.5 h-3.5 text-emerald-300/80" /> 在营合同总额
              </span>
              <span className="font-bold text-white">{dash.business.contractTotal.toLocaleString('zh-CN')} 元</span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-white/45">
              <span>已录入合同 {dash.business.contractCount} 个项目</span>
              <span>逾期回款 {dash.business.overduePaymentCount} 个节点</span>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-white/55">回款进度（节点口径）</span>
                <span className={`font-bold ${dash.business.paymentProgress != null && dash.business.paymentProgress >= 100 ? 'text-emerald-300' : 'text-cyan-300'}`}>
                  {dash.business.paymentProgress == null ? '未排期' : `${dash.business.paymentProgress}%`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100, dash.business.paymentProgress ?? 0)}%` }}
                  transition={springSoft}
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400/70 to-emerald-400/60"
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-white/35">
                <span>已到账 {dash.business.paymentReceived.toLocaleString('zh-CN')} 元</span>
                <span>计划 {dash.business.paymentPlanned.toLocaleString('zh-CN')} 元</span>
              </div>
            </div>
          </div>
        </GlassCard>

        {/* 资源盘 */}
        <GlassCard className="p-5 xl:col-span-1">
          <div className="flex items-center gap-2 mb-4">
            <Users className="w-4 h-4 text-cyan-300" />
            <span className="text-[14px] font-bold text-white">资源盘 · 部门工时（{dash.month}）</span>
          </div>
          {dash.resource.departments.length === 0 ? (
            <EmptyState icon={<Users className="w-7 h-7" />} title="本月暂无部门工时" description="成员登记工时后按部门归集展示" />
          ) : (
            <div className="space-y-2.5">
              {dash.resource.departments.map((d) => (
                <div key={d.id} className="flex items-center gap-2.5">
                  <span className="w-20 shrink-0 truncate text-[11px] text-white/55" title={d.name}>{d.name}</span>
                  <div className="flex-1 h-5 rounded-lg bg-white/[0.04] overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${(d.hours / maxDeptHours) * 100}%` }}
                      transition={springSoft}
                      className="h-full rounded-lg bg-gradient-to-r from-cyan-400/60 to-sky-400/40"
                    />
                  </div>
                  <span className="w-14 text-[11px] text-white/60 tabular-nums text-right">{d.hours} h</span>
                  <span className="w-9 text-[10px] text-white/30 text-right">{d.members}人</span>
                </div>
              ))}
            </div>
          )}
          {dash.resource.unassignedHours > 0 && (
            <div className="mt-3 text-[11px] text-amber-300/70">
              另有 {dash.resource.unassignedHours} h 未归属部门（成员未分配部门）
            </div>
          )}
          <div className="mt-4 pt-3 border-t border-white/[0.06]">
            <div className="text-[11px] text-white/40 mb-2">成员工时 Top 10</div>
            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
              {dash.resource.topMembers.length === 0 && (
                <div className="text-[11px] text-white/30">暂无数据</div>
              )}
              {dash.resource.topMembers.map((m, i) => (
                <div key={m.userId} className="flex items-center gap-2 text-[12px]">
                  <span className={`w-4 text-[10px] font-bold ${i < 3 ? 'text-amber-300' : 'text-white/25'}`}>{i + 1}</span>
                  <span className="flex-1 truncate text-white/75">
                    {m.name}
                    <span className="ml-1.5 text-[10px] text-white/30">{m.department}</span>
                  </span>
                  <span className="text-white/55 tabular-nums">{m.hours} h</span>
                </div>
              ))}
            </div>
          </div>
        </GlassCard>

        {/* 交付盘 */}
        <GlassCard className="p-5 xl:col-span-1">
          <div className="flex items-center gap-2 mb-4">
            <Gauge className="w-4 h-4 text-violet-300" />
            <span className="text-[14px] font-bold text-white">交付盘 · 项目健康度</span>
          </div>
          <div className="mb-3 flex items-center justify-between text-[11px] text-white/45 -mt-1">
            <span className="flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-violet-300/70" /> 全局人力成本
              <span className="text-white/80 font-bold">{dash.delivery.totalLaborCost.toLocaleString('zh-CN')} 元</span>
            </span>
            <span className="text-white/30">工时 × 部门单价</span>
          </div>
          {dash.delivery.projects.length === 0 ? (
            <EmptyState icon={<Gauge className="w-7 h-7" />} title="暂无项目" description="创建项目并分配任务后可见健康度" />
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {dash.delivery.projects.map((p) => (
                <div key={p.workspaceId} className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12px] font-bold text-white truncate">{p.name}</span>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded ${p.stage === '关闭' ? 'bg-slate-400/15 text-slate-300' : 'bg-white/[0.07] text-white/45'}`}>
                      {p.stage}
                    </span>
                    {p.overdue > 0 && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-400/15 text-rose-300">逾期 {p.overdue}</span>
                    )}
                    {p.milestonesOverdue > 0 && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300">里程碑延期 {p.milestonesOverdue}</span>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[10px] text-white/40">
                    <span className="flex items-center gap-1.5">
                      <span className="w-16 h-1.5 rounded-full bg-white/[0.08] overflow-hidden inline-block align-middle">
                        <span className="block h-full bg-emerald-400/70 rounded-full" style={{ width: `${p.completionRate}%` }} />
                      </span>
                      完成 {p.completionRate}%（{p.completed}/{p.total}）
                    </span>
                    <span className={deviationTone(p.effortDeviation)} title="实际工时 / 预估工时">
                      工时偏差 {p.effortDeviation === null ? '—' : `${p.effortDeviation}%`}
                    </span>
                    <span>{p.spentHours}/{p.estimatedHours} h</span>
                    {p.laborCost > 0 && <span>成本 {p.laborCost.toLocaleString('zh-CN')} 元</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* 逾期任务清单 */}
      <GlassCard className="p-5">
        <div className="flex items-center gap-2 mb-4">
          <AlertTriangle className="w-4 h-4 text-rose-300" />
          <span className="text-[14px] font-bold text-white">逾期任务 Top 10</span>
        </div>
        {dash.delivery.overdueTasks.length === 0 ? (
          <EmptyState icon={<ListTodo className="w-7 h-7" />} title="没有逾期任务" description="全部任务都在计划期内，保持节奏" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left text-[10px] text-white/30 border-b border-white/[0.06]">
                  <th className="py-2 pr-3 font-medium">编号</th>
                  <th className="py-2 pr-3 font-medium">任务</th>
                  <th className="py-2 pr-3 font-medium">项目</th>
                  <th className="py-2 pr-3 font-medium">负责人</th>
                  <th className="py-2 pr-3 font-medium">截止</th>
                  <th className="py-2 font-medium">状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {dash.delivery.overdueTasks.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="py-2 pr-3 font-mono text-[11px] text-white/40">{t.label}</td>
                    <td className="py-2 pr-3 text-white/85 max-w-[240px] truncate" title={t.title}>{t.title}</td>
                    <td className="py-2 pr-3 text-white/50">{t.workspace}</td>
                    <td className="py-2 pr-3 text-white/50">{t.assignee}</td>
                    <td className="py-2 pr-3 text-rose-300/80">{fmtDate(t.deadline)}</td>
                    <td className="py-2 text-white/50">{t.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  );
};
