import React, { useState } from 'react';
import { Clock, Plus, Lock, Unlock, Trash2, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { TaskItem } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useApp } from '@/context/AppContext';
import { useTaskTimeLogs, useCreateTimeLog, useDeleteTimeLog, useTimeLock } from '@/lib/queries';
import { apiError } from '@/lib/api';
import { Avatar } from '@/components/ui/Avatar';

// 本地日历日 "YYYY-MM-DD"（不经 UTC 换算，与后端口径一致）
function fmtLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface TimeLogPanelProps {
  task: TaskItem;
  onFlash?: (msg: string) => void;
}

/** R1.1：任务详情面板的工时登记区块（列表 + 上报 + 锁定管理） */
export const TimeLogPanel: React.FC<TimeLogPanelProps> = ({ task, onFlash }) => {
  const { user } = useAuth();
  const { currentRole, setSelectedTask } = useApp();
  const logsQ = useTaskTimeLogs(task.id);
  const createLog = useCreateTimeLog(task.id);
  const deleteLog = useDeleteTimeLog();
  const timeLock = useTimeLock();

  const [date, setDate] = useState(fmtLocalDate(new Date()));
  const [hours, setHours] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const isManager = currentRole === 'admin' || currentRole === 'pm';
  // 锁定以 timeLocked 为唯一口径：完成自动上锁；解锁后已完成任务也可补录
  const locked = !!task.timeLocked;

  const total = (logsQ.data ?? []).reduce((s, l) => s + l.hours, 0);
  const est = task.estimatedHours ?? null;
  const pct = est && est > 0 ? Math.min(100, Math.round((total / est) * 100)) : null;

  const submit = async () => {
    const h = Number(hours);
    if (!h || h <= 0) {
      setError('请填写有效工时');
      return;
    }
    setError('');
    try {
      await createLog.mutateAsync({ taskId: task.id, date, hours: h, note: note.trim() || undefined });
      setHours('');
      setNote('');
      onFlash?.(`已登记 ${h}h 工时`);
    } catch (err) {
      setError(apiError(err, '登记失败'));
    }
  };

  return (
    <div className="mt-3 p-3.5 rounded-2xl bg-black/25 border border-white/[0.07] space-y-2.5">
      <div className="flex items-center gap-1.5 text-[12px] font-bold text-white">
        <Clock className="w-3.5 h-3.5 text-emerald-300" />
        工时登记
        <span className="text-[10px] text-white/35 font-normal font-mono">
          {Math.round(total * 10) / 10}h{est != null ? ` / 预估 ${est}h` : ''}
        </span>
        {locked && (
          <span className="ml-auto flex items-center gap-1 text-[10px] font-normal text-amber-300/80">
            <Lock className="w-3 h-3" /> 已锁定
          </span>
        )}
        {isManager && locked && (
          <button
            onClick={async () => {
              try {
                await timeLock.mutateAsync({ id: task.id, locked: false });
                // SLPM-04：详情面板读 selectedTask 快照，须同步，否则解锁后表单仍不出现
                setSelectedTask({ ...task, timeLocked: false });
                onFlash?.('已解锁工时，成员可补录');
              } catch (err) {
                onFlash?.(apiError(err, '解锁失败'));
              }
            }}
            disabled={timeLock.isPending}
            className="ml-1 text-[10px] text-emerald-300/80 hover:text-emerald-300 disabled:opacity-40 flex items-center gap-0.5"
            title="解锁后成员可对已完成任务补录工时"
          >
            <Unlock className="w-3 h-3" /> 解锁
          </button>
        )}
        {isManager && !locked && task.status === '已完成' && (
          <button
            onClick={async () => {
              try {
                await timeLock.mutateAsync({ id: task.id, locked: true });
                setSelectedTask({ ...task, timeLocked: true });
                onFlash?.('工时已重新锁定');
              } catch (err) {
                onFlash?.(apiError(err, '操作失败'));
              }
            }}
            disabled={timeLock.isPending}
            className="ml-auto text-[10px] text-white/40 hover:text-white disabled:opacity-40 flex items-center gap-0.5"
            title="补录完成后重新锁定"
          >
            <Lock className="w-3 h-3" /> 重新锁定
          </button>
        )}
      </div>

      {/* 预估消耗进度条 */}
      {pct != null && (
        <div className="h-1.5 rounded-full bg-black/40 overflow-hidden border border-white/[0.05]">
          <motion.div
            className={`h-full rounded-full ${pct >= 100 ? 'bg-amber-400/80' : 'bg-emerald-400/80'}`}
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.5 }}
          />
        </div>
      )}

      {/* 登记列表 */}
      {logsQ.isLoading ? (
        <div className="text-[11px] text-white/35 py-1">加载中…</div>
      ) : (logsQ.data ?? []).length === 0 ? (
        <div className="text-[11px] text-white/30 py-1">暂无工时记录</div>
      ) : (
        <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
          {(logsQ.data ?? []).map((l) => {
            const isMine = l.userId === user?.id;
            return (
              <li key={l.id} className="flex items-center gap-2 text-[11px] group">
                <span className="font-mono text-white/45 w-[52px] shrink-0">{l.date.slice(5)}</span>
                <span className="font-mono text-emerald-300 font-semibold w-11 shrink-0 text-right">{Math.round(l.hours * 100) / 100}h</span>
                <Avatar avatar={l.user.avatar} name={l.user.name} size="xs" />
                <span className="text-white/50 truncate flex-1 min-w-0">
                  {isMine ? '我' : l.user.name}
                  {l.note && <span className="text-white/35"> · {l.note}</span>}
                </span>
                {l.approvedBy ? (
                  <span className="text-[9px] text-emerald-300/70 shrink-0">已确认</span>
                ) : (
                  <span className="text-[9px] text-amber-300/60 shrink-0">待确认</span>
                )}
                {isMine && !l.approvedBy && (
                  <button
                    onClick={async () => {
                      try {
                        await deleteLog.mutateAsync(l.id);
                        onFlash?.('已删除该条工时');
                      } catch (err) {
                        onFlash?.(apiError(err, '删除失败'));
                      }
                    }}
                    className="opacity-0 group-hover:opacity-100 text-rose-300/50 hover:text-rose-300 shrink-0 transition-opacity"
                    title="删除这条工时"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* 上报表单（锁定时禁用并说明原因） */}
      {locked ? (
        <p className="text-[10px] text-white/30 pt-1 border-t border-white/[0.05]">
          任务完成后工时自动锁定{isManager ? '，可点上方「解锁」补录' : '，如需补录请联系项目经理'}
        </p>
      ) : (
        <div className="pt-1.5 border-t border-white/[0.05] space-y-1.5">
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={date}
              max={fmtLocalDate(new Date())}
              onChange={(e) => setDate(e.target.value)}
              className="liquid-input flex-1 min-w-0 px-2 py-1.5 rounded-lg text-[11px] text-white [color-scheme:dark]"
            />
            <button
              onClick={() => {
                const y = new Date();
                y.setDate(y.getDate() - 1);
                setDate(fmtLocalDate(y));
              }}
              className="shrink-0 h-7 px-2 rounded-lg liquid-btn-ghost text-[10px] text-white/50 hover:text-white"
              title="快捷切到昨天（补录）"
            >
              昨天
            </button>
            <input
              type="number"
              min={0.25}
              step={0.5}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              placeholder="小时"
              className="liquid-input w-16 shrink-0 px-2 py-1.5 rounded-lg text-[11px] text-white placeholder:text-white/25"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="备注（可选），Enter 登记"
              className="liquid-input flex-1 min-w-0 px-2 py-1.5 rounded-lg text-[11px] text-white placeholder:text-white/25"
            />
            <button
              onClick={submit}
              disabled={createLog.isPending || !hours}
              className="shrink-0 h-7 w-7 rounded-lg liquid-btn-primary flex items-center justify-center disabled:opacity-40"
              title="登记工时"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          {error && (
            <div className="text-[10px] text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-lg px-2 py-1 flex items-center gap-1">
              {error}
              <button onClick={() => setError('')} className="ml-auto"><X className="w-3 h-3" /></button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
