import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Timer,
  Download,
  CalendarDays,
  CheckCircle2,
  Undo2,
  Users,
  ListTodo,
  Info,
  Clock,
} from 'lucide-react';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidSelect } from '@/components/ui/LiquidSelect';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { QueryError } from '@/components/QueryError';
import { useToast } from '@/components/ui/Toast';
import { springSoft } from '@/lib/motion';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { useAuth } from '@/context/AuthContext';
import { useTimeLogSummary, useApproveTimeLogs, exportTimeLogs } from '@/lib/queries';
import { apiError } from '@/lib/api';
import { getRoleConfig } from '@/lib/roleConfig';

// 本地日历日 "YYYY-MM-DD"（与后端 TimeLog.date 口径一致，不经过 UTC 换算）
function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const TimeLogsPage: React.FC = () => {
  const { user } = useAuth();
  const { show, ToastEl } = useToast();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const today = fmtDate(now);

  const summaryQ = useTimeLogSummary(month, today);
  const summary = summaryQ.data;
  const approve = useApproveTimeLogs();

  // 最近 6 个月选项（含未来 1 个月，便于提前建账）
  const monthOptions = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    for (let i = 5; i >= -1; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      list.push({ value: v, label: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` });
    }
    return list.reverse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 管理角色判定以工作区成员角色为准（summary.members 里有 role）
  const myRole = summary?.members.find((m) => m.userId === user?.id)?.role;
  const canApprove = myRole === 'admin' || myRole === 'pm';

  const handleApprove = async (userId: string, name: string, action: 'approve' | 'reject') => {
    try {
      const r = await approve.mutateAsync({ userId, month, action });
      show(
        action === 'approve'
          ? `已确认 ${name} ${month} 月 ${r.affected} 条工时`
          : `已驳回 ${name} ${month} 月 ${r.affected} 条工时，对方可修改`,
      );
    } catch (err) {
      show(apiError(err, '操作失败'));
    }
  };

  const handleExport = async () => {
    try {
      await exportTimeLogs(month);
      show(`${month} 月工时表已导出`);
    } catch (err) {
      show(apiError(err, '导出失败'));
    }
  };

  // 我的日工时柱图峰值
  const maxDayHours = Math.max(1, ...(summary?.mine.byDay.map((d) => d.hours) ?? [1]));

  if (summaryQ.isError) {
    return (
      <div className="w-full min-h-full flex items-center justify-center">
        <QueryError onRetry={() => summaryQ.refetch()} message="工时数据加载失败" />
      </div>
    );
  }

  return (
    <div className="w-full min-h-full space-y-4 pb-4">
      {ToastEl}

      <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06] text-[11px] text-white/50">
        <Info className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
        <span>
          在任务详情面板「登记工时」即可报工；项目经理按月确认后计入已确认工时。
          数据口径：{month}
          {summary?.scope === 'department' && ' · 部门主管视角（您本人 + 本部门成员）'}
          {summary?.scope === 'self' && ' · 仅本人（部门主管可看本部门，项目经理及以上可看全员）'}
          {(!summary || summary.scope === 'all') && ' · 全员'}。
        </span>
        <div className="ml-auto flex items-center gap-2">
          <LiquidSelect
            variant="pill"
            value={month}
            onChange={setMonth}
            aria-label="统计月份"
            options={monthOptions}
          />
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={handleExport}
            className="liquid-pill px-3 py-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5 whitespace-nowrap"
            title="导出月度工时表（xlsx）"
          >
            <Download className="w-3.5 h-3.5" />
            导出月报
          </motion.button>
        </div>
      </div>

      {summaryQ.isLoading ? (
        <SkeletonCards cards={4} />
      ) : !summary ? (
        <EmptyState
          icon={<Timer className="w-7 h-7" />}
          title="暂无工时数据"
          description="打开一个进行中的任务，在详情面板登记工时后即可查看统计"
        />
      ) : (
        <>
          {/* KPI 行 */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {[
              { title: '本月总工时', num: summary.totals.hours, unit: 'h', tip: `${summary.totals.logCount} 条记录 · ${summary.totals.memberCount} 人报工`, icon: Timer, color: 'text-emerald-300' },
              { title: '我的本月', num: summary.mine.monthHours, unit: 'h', tip: '全部登记合计', icon: CalendarDays, color: 'text-cyan-300' },
              { title: '我的本周', num: summary.mine.weekHours, unit: 'h', tip: `${summary.week.start} ~ ${summary.week.end}`, icon: Clock, color: 'text-violet-300' },
              { title: '已确认', num: summary.totals.approvedHours, unit: 'h', tip: `待确认 ${Math.round((summary.totals.hours - summary.totals.approvedHours) * 10) / 10}h`, icon: CheckCircle2, color: 'text-amber-300' },
            ].map((c, i) => (
              <motion.div
                key={c.title}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05, ...springSoft }}
                className="liquid-glass p-4 space-y-2"
              >
                <div className="flex items-center justify-between text-[11px] text-white/40">
                  <span>{c.title}</span>
                  <c.icon className={`w-4 h-4 ${c.color}`} />
                </div>
                <div className="text-[22px] font-extrabold text-white">
                  <AnimatedNumber value={Math.round(c.num * 10) / 10} />
                  <span className="text-[15px] font-bold text-white/50"> {c.unit}</span>
                </div>
                <div className={`text-[11px] font-medium ${c.color}`}>{c.tip}</div>
              </motion.div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 我的日工时分布 */}
            <GlassCard className="p-5 space-y-3">
              <h3 className="text-[13px] font-bold text-white flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-cyan-300" />
                我的 {month.slice(5)} 月每日工时
              </h3>
              {summary.mine.byDay.length === 0 ? (
                <p className="text-[12px] text-white/35 py-3">本月还没有登记记录，去任务详情面板报工吧</p>
              ) : (
                <div className="flex items-end gap-[3px] h-24">
                  {summary.mine.byDay.map((d) => (
                    <div key={d.date} className="flex-1 min-w-[6px] group relative flex flex-col justify-end h-full">
                      <div
                        className="w-full rounded-t bg-gradient-to-t from-emerald-500/50 to-emerald-300/90 group-hover:from-emerald-400 group-hover:to-emerald-200 transition-colors"
                        style={{ height: `${(d.hours / maxDayHours) * 100}%` }}
                      />
                      <span className="absolute -top-5 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 whitespace-nowrap px-1.5 py-0.5 rounded bg-black/70 text-[9px] text-white transition-opacity pointer-events-none">
                        {d.date.slice(5)} · {Math.round(d.hours * 10) / 10}h
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {/* 我的任务工时 Top */}
              {summary.mine.byTask.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                  {summary.mine.byTask.slice(0, 4).map((t) => (
                    <div key={t.taskId} className="flex items-center justify-between text-[11px]">
                      <span className="text-white/60 truncate flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-white/30">T-{t.number ?? '?'}</span>
                        <span className="truncate">{t.title}</span>
                      </span>
                      <span className="font-mono text-cyan-300 shrink-0 ml-2">{Math.round(t.hours * 10) / 10}h</span>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            {/* 成员工时排行 + 月度确认 */}
            <GlassCard className="p-5 space-y-3">
              <h3 className="text-[13px] font-bold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-violet-300" />
                成员工时排行
                {canApprove && <span className="text-[10px] font-normal text-white/35">（可按月确认/驳回）</span>}
              </h3>
              {summary.members.length === 0 ? (
                <p className="text-[12px] text-white/35 py-3">本月暂无成员报工</p>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-0.5">
                  {summary.members.map((m) => {
                    const pct = summary.totals.hours > 0 ? Math.round((m.hours / summary.totals.hours) * 100) : 0;
                    const approvedPct = m.hours > 0 ? Math.round((m.approvedHours / m.hours) * 100) : 0;
                    const isSelf = m.userId === user?.id;
                    return (
                      <div key={m.userId} className="flex items-center gap-2.5">
                        <span className="w-6 h-6 rounded-full bg-violet-500/20 text-violet-200 flex items-center justify-center text-[10px] font-bold shrink-0">
                          {m.avatar ?? m.name.slice(0, 1)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex justify-between text-[11px] mb-0.5">
                            <span className="text-white/70 truncate">
                              {m.name}
                              {isSelf && <span className="text-white/30 ml-1">（我）</span>}
                              <span className="text-white/30 ml-1.5">{getRoleConfig(m.role).label}</span>
                            </span>
                            <span className="text-white/40 font-mono">
                              {Math.round(m.hours * 10) / 10}h
                              {m.pendingHours > 0 && <span className="text-amber-300/80"> · 待确认 {Math.round(m.pendingHours * 10) / 10}h</span>}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-black/30 overflow-hidden flex">
                            <div className="h-full bg-emerald-400/70" style={{ width: `${approvedPct}%` }} />
                            <div className="h-full bg-amber-400/60" style={{ width: `${Math.max(0, pct - approvedPct)}%` }} />
                            <div className="h-full flex-1" />
                          </div>
                        </div>
                        {canApprove && !isSelf && m.logCount > 0 && (
                          <div className="flex items-center gap-1 shrink-0">
                            {m.pendingHours > 0 ? (
                              <button
                                onClick={() => handleApprove(m.userId, m.name, 'approve')}
                                disabled={approve.isPending}
                                className="h-6 px-2 rounded-md liquid-btn-primary text-[10px] font-bold disabled:opacity-40"
                                title="确认本月全部工时"
                              >
                                确认
                              </button>
                            ) : (
                              <button
                                onClick={() => handleApprove(m.userId, m.name, 'reject')}
                                disabled={approve.isPending}
                                className="h-6 px-2 rounded-md liquid-btn-ghost text-[10px] text-white/50 hover:text-rose-300 disabled:opacity-40 flex items-center gap-0.5"
                                title="驳回本月全部工时（成员可修改后重新提交）"
                              >
                                <Undo2 className="w-2.5 h-2.5" /> 驳回
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </div>

          {/* 任务工时分布（实际 vs 预估） */}
          <GlassCard className="p-5 space-y-3">
            <h3 className="text-[13px] font-bold text-white flex items-center gap-2">
              <ListTodo className="w-4 h-4 text-emerald-300" />
              任务工时分布 · 实际 vs 预估
            </h3>
            {summary.byTask.length === 0 ? (
              <p className="text-[12px] text-white/35 py-3">本月暂无任务报工</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                {summary.byTask.map((t) => {
                  const est = t.estimatedHours ?? null;
                  const over = est != null && t.hours > est;
                  const barMax = Math.max(t.hours, est ?? 0, 1);
                  return (
                    <div key={t.taskId} className="flex items-center gap-3">
                      <div className="w-52 shrink-0 min-w-0">
                        <div className="text-[11px] text-white/70 truncate flex items-center gap-1.5">
                          <span className="font-mono text-[10px] text-white/30">T-{t.number ?? '?'}</span>
                          <span className="truncate">{t.title}</span>
                        </div>
                        <div className="text-[10px] text-white/30">{t.phase}{t.status === '已完成' ? ' · 已完成' : ''}</div>
                      </div>
                      <div className="flex-1 h-4 rounded-full bg-black/30 overflow-hidden relative border border-white/[0.05]">
                        {/* 预估工时参考线（灰） */}
                        {est != null && (
                          <div className="absolute inset-y-0 left-0 bg-white/[0.07]" style={{ width: `${(est / barMax) * 100}%` }} />
                        )}
                        {/* 实际工时（绿；超预估转琥珀） */}
                        <div
                          className={`absolute inset-y-0 left-0 rounded-full ${over ? 'bg-amber-400/70' : 'bg-emerald-400/70'}`}
                          style={{ width: `${(t.hours / barMax) * 100}%` }}
                        />
                      </div>
                      <span className={`text-[11px] font-mono shrink-0 w-24 text-right ${over ? 'text-amber-300' : 'text-emerald-300'}`}>
                        {Math.round(t.hours * 10) / 10}h
                        {est != null && <span className="text-white/30"> / {est}h</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex items-center gap-3 text-[10px] text-white/35 pt-1">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400" />实际（未超预估）</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400" />实际（超预估）</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-white/15" />预估参考</span>
              <span className="ml-auto">绿色=已确认 · 琥珀=待确认（排行条）</span>
            </div>
          </GlassCard>
        </>
      )}
    </div>
  );
};
