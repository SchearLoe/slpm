import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  FileBarChart2,
  CalendarDays,
  Download,
  RefreshCw,
  Info,
  ListTodo,
  Timer,
  AlertTriangle,
  Users,
  Wallet,
  Building2,
  Crown,
  Loader2,
} from 'lucide-react';
import { GlassCard } from '@/components/ui/GlassCard';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { QueryError } from '@/components/QueryError';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { LiquidSelect } from '@/components/ui/LiquidSelect';
import { springSoft } from '@/lib/motion';
import { useWeeklyReport, useMonthlyReport, useHoursMatrix, downloadReportExport } from '@/lib/queries';
import { useAuth } from '@/context/AuthContext';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/Toast';
import { PeriodReport, HoursMatrix } from '@/types';

/**
 * R3.3：报表中心 —— 周报 / 月报自动生成 +「项目 × 部门 × 人」三维工时透视。
 *
 * 授权（后端强制）：全局报表 executive/system_admin；项目报表该项目 admin/pm。
 * 页面仅做入口级显隐：高管/超管默认全局；PM/Admin 默认定位到自己管理的项目。
 * 数据全部来自后端实时聚合，页面标注统计时点（generatedAt）与口径说明。
 */

type ViewKind = 'week' | 'month' | 'hours';

const pad2 = (n: number) => String(n).padStart(2, '0');
const localDateStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const localMonthStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;

const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const money = (v: number) => v.toLocaleString('zh-CN');

// 偏差环色：≤100% 健康，≤120% 关注，>120% 超支（与驾驶舱同口径）
const deviationTone = (v: number | null) => {
  if (v === null) return 'text-white/30';
  if (v > 120) return 'text-rose-300';
  if (v > 100) return 'text-amber-300';
  return 'text-emerald-300';
};

const VIEW_TABS: { id: ViewKind; label: string }[] = [
  { id: 'week', label: '周报' },
  { id: 'month', label: '月报' },
  { id: 'hours', label: '工时透视' },
];

export const ReportsPage: React.FC = () => {
  const { user } = useAuth();
  const { workspaces } = useApp();
  const { show, ToastEl } = useToast();

  const [view, setView] = useState<ViewKind>('week');
  const [weekDate, setWeekDate] = useState(localDateStr());
  const [monthSel, setMonthSel] = useState(localMonthStr());
  const [hoursFrom, setHoursFrom] = useState(`${localMonthStr()}-01`);
  const [hoursTo, setHoursTo] = useState(localDateStr());
  const [wsId, setWsId] = useState(''); // ''=全部项目（仅高管可用）
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  const isExec = user?.role === 'executive' || user?.role === 'system_admin';
  // 非高管：只有「我管理（admin/pm）的项目」可选；高管：全局 + 全部项目
  const managedWs = useMemo(() => workspaces.filter((w) => w.role === 'admin' || w.role === 'pm'), [workspaces]);
  const enabled = isExec || managedWs.length > 0;

  // 非高管默认定位到自己管理的第一个项目（全局报表对其 403，不发起该请求）
  React.useEffect(() => {
    if (!isExec && !wsId && managedWs.length > 0) setWsId(managedWs[0].id);
  }, [isExec, managedWs, wsId]);

  const wsParam = wsId || undefined;
  const canQuery = isExec || !!wsId; // 非高管必须已选定项目
  const weeklyQ = useWeeklyReport({ date: weekDate, workspaceId: wsParam }, view === 'week' && canQuery);
  const monthlyQ = useMonthlyReport({ month: monthSel, workspaceId: wsParam }, view === 'month' && canQuery);
  const matrixQ = useHoursMatrix({ from: hoursFrom, to: hoursTo, workspaceId: wsParam }, view === 'hours' && canQuery);

  const report: PeriodReport | undefined = view === 'week' ? weeklyQ.data : view === 'month' ? monthlyQ.data : undefined;
  const matrix: HoursMatrix | undefined = view === 'hours' ? matrixQ.data : undefined;
  const activeQ = view === 'week' ? weeklyQ : view === 'month' ? monthlyQ : matrixQ;

  // 项目筛选下拉：高管取全局报表项目清单；PM/Admin 取自己管理的项目
  const wsOptions = useMemo(() => {
    if (!isExec) return managedWs.map((w) => ({ value: w.id, label: w.name }));
    const source = matrix?.columns ?? report?.projects ?? [];
    const list = source.length > 0
      ? source.map((p) => ({ value: p.id, label: p.name }))
      : managedWs.map((w) => ({ value: w.id, label: w.name }));
    return [{ value: '', label: '全部项目' }, ...list];
  }, [isExec, managedWs, report, matrix]);

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    if (exporting) return;
    setExporting(format);
    try {
      if (view === 'week') await downloadReportExport({ type: 'weekly', format, date: weekDate, workspaceId: wsParam });
      else if (view === 'month') await downloadReportExport({ type: 'monthly', format, month: monthSel, workspaceId: wsParam });
      else await downloadReportExport({ type: 'hours', format, from: hoursFrom, to: hoursTo, workspaceId: wsParam });
      show('报表已导出，请在浏览器下载中查看');
    } catch {
      show('导出失败，请稍后重试');
    } finally {
      setExporting(null);
    }
  };

  // ---- 权限与空态 ----
  if (!enabled) {
    return (
      <div className="p-4 sm:p-6">
        <GlassCard className="p-10">
          <EmptyState
            icon={<FileBarChart2 className="w-9 h-9" />}
            title="暂无可查看的报表"
            description="报表中心面向高管（全局）与项目 PM/管理员（本项目）。您当前不是任何项目的 PM/管理员，如需查看请联系管理员分配角色。"
          />
        </GlassCard>
        {ToastEl}
      </div>
    );
  }

  const periodBar = (
    <div className="flex flex-wrap items-center gap-2.5">
      {/* 视图切换 */}
      <div className="flex items-center rounded-xl bg-white/[0.04] border border-white/[0.06] p-1 gap-1">
        {VIEW_TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setView(t.id)}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-colors ${view === t.id ? 'bg-emerald-400/20 text-emerald-200' : 'text-white/45 hover:text-white/70'}`}
            data-view-tab={t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 周期选择 */}
      {view === 'week' && (
        <label className="flex items-center gap-1.5 text-[11px] text-white/40">
          <CalendarDays className="w-3.5 h-3.5" />
          <input
            type="date"
            value={weekDate}
            onChange={(e) => e.target.value && setWeekDate(e.target.value)}
            aria-label="周报锚点日期"
            className="liquid-input px-2.5 py-1.5 rounded-xl text-[12px] text-white w-[140px]"
          />
        </label>
      )}
      {view === 'month' && (
        <label className="flex items-center gap-1.5 text-[11px] text-white/40">
          <CalendarDays className="w-3.5 h-3.5" />
          <input
            type="month"
            value={monthSel}
            onChange={(e) => e.target.value && setMonthSel(e.target.value)}
            aria-label="月报月份"
            className="liquid-input px-2.5 py-1.5 rounded-xl text-[12px] text-white w-[130px]"
          />
        </label>
      )}
      {view === 'hours' && (
        <label className="flex items-center gap-1.5 text-[11px] text-white/40">
          <CalendarDays className="w-3.5 h-3.5" />
          <input
            type="date"
            value={hoursFrom}
            onChange={(e) => e.target.value && setHoursFrom(e.target.value)}
            aria-label="透视起始日"
            className="liquid-input px-2.5 py-1.5 rounded-xl text-[12px] text-white w-[136px]"
          />
          <span className="text-white/30">~</span>
          <input
            type="date"
            value={hoursTo}
            onChange={(e) => e.target.value && setHoursTo(e.target.value)}
            aria-label="透视截止日"
            className="liquid-input px-2.5 py-1.5 rounded-xl text-[12px] text-white w-[136px]"
          />
        </label>
      )}

      {/* 项目筛选 */}
      <LiquidSelect variant="pill" value={wsId} onChange={setWsId} aria-label="报表统计范围" options={wsOptions} />

      {/* 导出 */}
      <div className="ml-auto flex items-center gap-2">
        {activeQ?.isFetching && (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-white/35">
            <RefreshCw className="w-3 h-3 animate-spin" /> 刷新中…
          </span>
        )}
        <motion.button
          whileTap={{ scale: 0.95 }}
          disabled={!!exporting}
          onClick={() => handleExport('xlsx')}
          className="liquid-pill px-3 py-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          title="导出当前报表（xlsx）"
          data-testid="export-xlsx"
        >
          {exporting === 'xlsx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          导出 xlsx
        </motion.button>
        <motion.button
          whileTap={{ scale: 0.95 }}
          disabled={!!exporting}
          onClick={() => handleExport('pdf')}
          className="liquid-pill px-3 py-1.5 text-[11px] text-rose-300 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          title="导出当前报表（pdf）"
          data-testid="export-pdf"
        >
          {exporting === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          导出 pdf
        </motion.button>
      </div>
    </div>
  );

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <GlassCard className="px-4 py-3">{periodBar}</GlassCard>
      {ToastEl}

      {/* ---- 周报 / 月报 ---- */}
      {view !== 'hours' && (
        <>
          {weeklyQ.isLoading || monthlyQ.isLoading ? (
            <SkeletonCards cards={4} />
          ) : activeQ?.isError ? (
            <QueryError onRetry={() => activeQ.refetch()} />
          ) : !report ? null : (
            <>
              {/* KPI 头 */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <GlassCard className="p-4">
                  <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
                    <ListTodo className="w-3.5 h-3.5 text-cyan-300/80" /> 新增任务
                  </div>
                  <div className="text-[28px] font-extrabold text-white leading-none">
                    <AnimatedNumber value={report.summary.tasksCreated} />
                    <span className="text-[12px] font-medium text-white/35 ml-2">项</span>
                  </div>
                </GlassCard>
                <GlassCard className="p-4">
                  <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
                    <Timer className="w-3.5 h-3.5 text-emerald-300/80" /> 完成任务
                  </div>
                  <div className="text-[28px] font-extrabold text-white leading-none">
                    <AnimatedNumber value={report.summary.tasksCompleted} />
                    <span className="text-[12px] font-medium text-white/35 ml-2">项</span>
                  </div>
                </GlassCard>
                <GlassCard className="p-4">
                  <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
                    <Users className="w-3.5 h-3.5 text-violet-300/80" /> 周期工时
                  </div>
                  <div className="text-[28px] font-extrabold text-white leading-none">
                    <AnimatedNumber value={report.summary.totalHours} />
                    <span className="text-[12px] font-medium text-white/35 ml-2">h</span>
                  </div>
                </GlassCard>
                <GlassCard className="p-4">
                  <div className="flex items-center gap-2 text-[11px] text-white/40 mb-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300/80" /> 风险项目
                  </div>
                  <div className={`text-[28px] font-extrabold leading-none ${report.summary.atRiskCount > 0 ? 'text-amber-300' : 'text-white'}`}>
                    <AnimatedNumber value={report.summary.atRiskCount} />
                    <span className="text-[12px] font-medium text-white/35 ml-2">/{report.summary.projectCount} 项目</span>
                  </div>
                </GlassCard>
              </div>

              {/* 口径说明 + 月报经营条 */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/30 px-1">
                <span className="inline-flex items-center gap-1.5">
                  <Info className="w-3 h-3" /> 统计周期 {report.period.label} · {report.scope ? `项目「${report.scope.name}」` : '全部项目'} · 统计时点 {fmtDateTime(report.generatedAt)}
                </span>
                <span>周期内完成 = 当前已完成且周期内有更新</span>
                <span className="inline-flex items-center gap-1.5">
                  <Crown className="w-3 h-3 text-amber-300/60" /> 报表中心 · 只读
                </span>
                {view === 'month' && (
                  <span className="ml-auto inline-flex items-center gap-3 text-white/45">
                    <span className="inline-flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5 text-violet-300/70" /> 人力成本 <b className="text-white/85">{money(report.summary.laborCost)}</b> 元
                      {report.summary.unCostedHours > 0 && <span className="text-amber-300/70">（{report.summary.unCostedHours} h 未计费）</span>}
                    </span>
                    <span>本期回款到账 <b className="text-emerald-300">{money(report.summary.paymentReceivedInPeriod)}</b> 元</span>
                    {report.summary.paymentDueInPeriod > 0 && <span className="text-rose-300/80">到期未回 {money(report.summary.paymentDueInPeriod)} 元</span>}
                  </span>
                )}
              </div>

              {/* 项目卡 */}
              {report.projects.length === 0 ? (
                <GlassCard className="p-10">
                  <EmptyState icon={<Building2 className="w-8 h-8" />} title="统计范围内没有项目" description="调整统计范围或先创建项目" />
                </GlassCard>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {report.projects.map((p) => (
                    <GlassCard key={p.id} className="p-5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-bold text-white">{p.name}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${p.stage === '关闭' ? 'bg-slate-400/15 text-slate-300' : 'bg-emerald-400/15 text-emerald-200'}`}>
                          {p.stage}
                        </span>
                        {p.stageChanges.length > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-400/15 text-cyan-200">
                            本期推进 → {p.stageChanges[p.stageChanges.length - 1]}
                          </span>
                        )}
                        {p.clientName && <span className="text-[11px] text-white/35">客户 {p.clientName}</span>}
                        {p.contractAmount != null && <span className="text-[11px] text-white/35">合同 {money(p.contractAmount)} 元</span>}
                      </div>

                      <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div className="rounded-lg bg-white/[0.03] px-2.5 py-2">
                          <div className="text-white/35">任务 新增/完成/逾期</div>
                          <div className="mt-0.5 text-white/80 font-bold">
                            {p.tasks.created} / <span className="text-emerald-300">{p.tasks.completed}</span> / <span className={p.tasks.overdue > 0 ? 'text-rose-300' : ''}>{p.tasks.overdue}</span>
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/[0.03] px-2.5 py-2">
                          <div className="text-white/35">里程碑 到期/达成/逾期</div>
                          <div className="mt-0.5 text-white/80 font-bold">
                            {p.milestones.due} / <span className="text-emerald-300">{p.milestones.dueDone}</span> / <span className={p.milestones.overdue > 0 ? 'text-amber-300' : ''}>{p.milestones.overdue}</span>
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/[0.03] px-2.5 py-2">
                          <div className="text-white/35">周期工时 / 工时偏差</div>
                          <div className="mt-0.5 font-bold text-white/80">
                            {p.hours.total} h · <span className={deviationTone(p.effort.deviation)}>{p.effort.deviation === null ? '—' : `${p.effort.deviation}%`}</span>
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/[0.03] px-2.5 py-2">
                          <div className="text-white/35">回款 本期到账 / 到期未回</div>
                          <div className="mt-0.5 text-white/80 font-bold">
                            <span className="text-emerald-300">{money(p.payment.receivedInPeriod)}</span> / <span className={p.payment.dueInPeriod > 0 ? 'text-rose-300' : ''}>{money(p.payment.dueInPeriod)}</span>
                          </div>
                        </div>
                      </div>

                      {p.hours.members.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {p.hours.members.slice(0, 5).map((m) => (
                            <span key={m.userId} className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full bg-white/[0.05] text-white/55">
                              {m.name} <b className="text-cyan-300">{m.hours}h</b>
                            </span>
                          ))}
                          {p.hours.members.length > 5 && (
                            <span className="text-[10px] text-white/30 self-center">+{p.hours.members.length - 5} 人</span>
                          )}
                        </div>
                      )}
                    </GlassCard>
                  ))}
                </div>
              )}

              {/* 成员工时 Top 10 + 逾期任务 */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <GlassCard className="p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <Users className="w-4 h-4 text-cyan-300" />
                    <span className="text-[14px] font-bold text-white">成员工时 Top 10</span>
                    <span className="ml-auto text-[10px] text-white/30">周期 {report.period.label}</span>
                  </div>
                  {report.summary.topMembers.length === 0 ? (
                    <EmptyState icon={<Users className="w-7 h-7" />} title="周期内暂无工时记录" description="成员登记工时后按项目/部门归集" />
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {report.summary.topMembers.map((m, i) => (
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
                  )}
                </GlassCard>

                <GlassCard className="p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <AlertTriangle className="w-4 h-4 text-rose-300" />
                    <span className="text-[14px] font-bold text-white">逾期任务</span>
                    <span className="ml-auto text-[10px] text-white/30">每项目最多列 5 条</span>
                  </div>
                  {report.projects.every((p) => p.risks.overdueTasks.length === 0) ? (
                    <EmptyState icon={<ListTodo className="w-7 h-7" />} title="没有逾期任务" description="全部任务都在计划期内，保持节奏" />
                  ) : (
                    <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                      {report.projects
                        .filter((p) => p.risks.overdueTasks.length > 0)
                        .map((p) => (
                          <div key={p.id}>
                            <div className="text-[10px] text-white/35 mb-1">{p.name}</div>
                            <div className="space-y-1">
                              {p.risks.overdueTasks.map((t) => (
                                <div key={`${p.id}-${t.label}-${t.title}`} className="flex items-center gap-2 text-[12px]">
                                  <span className="font-mono text-[10px] text-white/35 w-12 shrink-0">{t.label || '—'}</span>
                                  <span className="flex-1 truncate text-white/75" title={t.title}>{t.title}</span>
                                  <span className="text-[10px] text-white/35">{t.assignee}</span>
                                  <span className="text-[10px] text-rose-300/80">{t.deadline.slice(5, 10)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </GlassCard>
              </div>
            </>
          )}
        </>
      )}

      {/* ---- 工时三维透视 ---- */}
      {view === 'hours' && (
        <>
          {matrixQ.isLoading ? (
            <SkeletonCards cards={3} />
          ) : matrixQ.isError ? (
            <QueryError onRetry={() => matrixQ.refetch()} />
          ) : !matrix ? null : (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/30 px-1">
                <span className="inline-flex items-center gap-1.5">
                  <Info className="w-3 h-3" /> 统计周期 {matrix.from} ~ {matrix.to} · 合计 <b className="text-white/60">{matrix.totalHours} h</b> · 统计时点 {fmtDateTime(matrix.generatedAt)}
                </span>
                <span>口径：按成员主属部门归集（一人一行，合计可加总）；空白 = 周期内无工时</span>
              </div>

              {matrix.rows.length === 0 ? (
                <GlassCard className="p-10">
                  <EmptyState icon={<Users className="w-8 h-8" />} title="统计周期内暂无工时记录" description="调整周期范围，或先在任务详情登记工时" />
                </GlassCard>
              ) : (
                <GlassCard className="p-5">
                  <div className="flex items-center gap-2 mb-4">
                    <Users className="w-4 h-4 text-cyan-300" />
                    <span className="text-[14px] font-bold text-white">项目 × 部门 × 人 工时透视表</span>
                    <span className="ml-auto text-[10px] text-white/30">{matrix.columns.length} 个项目 · {matrix.rows.length} 个部门</span>
                  </div>
                  <div className="overflow-x-auto">
                    {/* min-w-max：项目列再多也不压缩部门/成员固定列（横向滚动查看） */}
                    <table className="w-full min-w-max text-[12px]" data-testid="hours-matrix-table">
                      <thead>
                        <tr className="text-left text-[10px] text-white/35 border-b border-white/[0.08]">
                          <th className="py-2 pr-3 font-medium w-28 min-w-28 whitespace-nowrap">部门</th>
                          <th className="py-2 pr-3 font-medium w-24 min-w-24 whitespace-nowrap">成员</th>
                          {matrix.columns.map((c) => (
                            <th key={c.id} className="py-2 pr-3 font-medium whitespace-nowrap" title={c.name}>{c.name}</th>
                          ))}
                          <th className="py-2 font-medium text-right whitespace-nowrap">合计(h)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04]">
                        {matrix.rows.map((d) => (
                          <React.Fragment key={d.name}>
                            {d.members.map((m) => (
                              <tr key={`${d.name}-${m.userId}`} className="hover:bg-white/[0.02]">
                                <td className="py-2 pr-3 text-white/50 whitespace-nowrap">{d.name}</td>
                                <td className="py-2 pr-3 text-white/80 whitespace-nowrap">{m.name}</td>
                                {matrix.columns.map((c) => (
                                  <td key={c.id} className={`py-2 pr-3 tabular-nums ${m.cells[c.id] ? 'text-cyan-300/90' : 'text-white/15'}`}>
                                    {m.cells[c.id] ?? '·'}
                                  </td>
                                ))}
                                <td className="py-2 text-right font-bold text-white/80 tabular-nums">{m.total}</td>
                              </tr>
                            ))}
                            <tr key={`${d.name}-subtotal`} className="bg-white/[0.03]">
                              <td className="py-2 pr-3 text-[11px] font-bold text-white/60 whitespace-nowrap" colSpan={2}>{d.name} 小计</td>
                              {matrix.columns.map((c) => {
                                const s = d.members.reduce((acc, m) => acc + (m.cells[c.id] ?? 0), 0);
                                return (
                                  <td key={c.id} className="py-2 pr-3 tabular-nums text-white/60">
                                    {s ? s.toFixed(1) : ''}
                                  </td>
                                );
                              })}
                              <td className="py-2 text-right font-bold text-white/70 tabular-nums">{d.subtotal}</td>
                            </tr>
                          </React.Fragment>
                        ))}
                        <tr className="border-t border-white/[0.1] bg-white/[0.05]">
                          <td className="py-2.5 pr-3 font-bold text-white/80" colSpan={2}>合计</td>
                          {matrix.columns.map((c) => (
                            <td key={c.id} className="py-2.5 pr-3 font-bold text-white/75 tabular-nums">{c.total || ''}</td>
                          ))}
                          <td className="py-2.5 text-right font-extrabold text-emerald-300 tabular-nums">{matrix.totalHours}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </GlassCard>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};
