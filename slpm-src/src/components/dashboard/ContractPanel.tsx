import React, { useState } from 'react';
import { Banknote, CircleCheck, CircleAlert, CircleDashed, Plus, Trash2, Wallet } from 'lucide-react';
import { GlassCard } from '@/components/ui/GlassCard';
import { LiquidModal } from '@/components/ui/LiquidModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { apiError } from '@/lib/api';
import {
  useContract,
  useSetContractAmount,
  useCreatePaymentNode,
  useMarkPaymentPaid,
  useDeletePaymentNode,
  useProjectCost,
} from '@/lib/queries';
import type { PaymentNode } from '@/types';

/**
 * R3.2：合同与回款面板（项目总览页）。
 *
 * - 只读展示：合同额、回款节点列表（paid/overdue/pending 三态徽标）、回款进度条、人力成本合计。
 * - PM/Admin 可编辑：设置合同额、增删节点、到账登记/撤销。
 * - 成本与节点数据仅 PM/Admin 可见（后端 403 兜底）；普通成员不渲染编辑入口，也不展示成本卡。
 */

const fmtMoney = (v: number) => v.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('zh-CN') : '—');

const StatusBadge: React.FC<{ status: PaymentNode['status'] }> = ({ status }) => {
  if (status === 'paid') {
    return (
      <span className="text-[10px] px-2 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/25 text-emerald-300 flex items-center gap-1 shrink-0">
        <CircleCheck className="w-3 h-3" /> 已到账
      </span>
    );
  }
  if (status === 'overdue') {
    return (
      <span className="text-[10px] px-2 py-0.5 rounded-md bg-rose-400/15 border border-rose-400/25 text-rose-300 flex items-center gap-1 shrink-0">
        <CircleAlert className="w-3 h-3" /> 逾期
      </span>
    );
  }
  return (
    <span className="text-[10px] px-2 py-0.5 rounded-md bg-white/[0.07] border border-white/10 text-white/45 flex items-center gap-1 shrink-0">
      <CircleDashed className="w-3 h-3" /> 待回款
    </span>
  );
};

export const ContractPanel: React.FC<{ workspaceId: string; canEdit: boolean; closed: boolean }> = ({ workspaceId, canEdit, closed }) => {
  const { show, ToastEl } = useToast();
  const contractQ = useContract(workspaceId);
  const costQ = useProjectCost(canEdit ? workspaceId : undefined);
  const setAmount = useSetContractAmount(workspaceId);
  const createNode = useCreatePaymentNode(workspaceId);
  const markPaid = useMarkPaymentPaid(workspaceId);
  const deleteNode = useDeletePaymentNode(workspaceId);

  const [amountOpen, setAmountOpen] = useState(false);
  const [amountInput, setAmountInput] = useState('');
  const [nodeOpen, setNodeOpen] = useState(false);
  const [nodeForm, setNodeForm] = useState({ name: '', amount: '', dueDate: '', note: '' });
  const [pendingDelete, setPendingDelete] = useState<PaymentNode | null>(null);

  const contract = contractQ.data;
  if (contractQ.isLoading) {
    return (
      <>
        {ToastEl}
        <GlassCard className="p-4 text-[12px] text-white/35">加载合同信息…</GlassCard>
      </>
    );
  }
  if (contractQ.isError || !contract) {
    // 非高管的高管只读（403）或加载失败 → 不占版面
    return null;
  }

  const noData = contract.contractAmount == null && contract.nodes.length === 0;
  if (noData && !canEdit) return null;

  const openAmountEditor = () => {
    setAmountInput(contract.contractAmount != null ? String(contract.contractAmount) : '');
    setAmountOpen(true);
  };

  const saveAmount = async () => {
    const v = amountInput.trim();
    if (v === '') {
      await setAmount.mutateAsync(null);
    } else {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) {
        show('合同额必须是 ≥ 0 的数字');
        return;
      }
      await setAmount.mutateAsync(n);
    }
    setAmountOpen(false);
    show('合同额已保存');
  };

  const saveNode = async () => {
    const n = Number(nodeForm.amount);
    if (!nodeForm.name.trim() || !Number.isFinite(n) || n <= 0) {
      show('节点名称与大于 0 的金额为必填');
      return;
    }
    try {
      await createNode.mutateAsync({
        name: nodeForm.name.trim(),
        amount: n,
        dueDate: nodeForm.dueDate ? new Date(`${nodeForm.dueDate}T00:00:00`).toISOString() : null,
        note: nodeForm.note.trim() || undefined,
        order: contract.nodes.length,
      });
      setNodeOpen(false);
      setNodeForm({ name: '', amount: '', dueDate: '', note: '' });
      show(`回款节点「${nodeForm.name.trim()}」已创建`);
    } catch (err) {
      show(apiError(err, '创建回款节点失败'));
    }
  };

  const togglePaid = async (node: PaymentNode) => {
    try {
      await markPaid.mutateAsync({ id: node.id, paidAt: node.paidAt ? null : new Date().toISOString() });
      show(node.paidAt ? `已撤销「${node.name}」到账登记` : `「${node.name}」已登记到账`);
    } catch (err) {
      show(apiError(err, '操作失败'));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteNode.mutateAsync(pendingDelete.id);
      show(`回款节点「${pendingDelete.name}」已删除`);
    } catch (err) {
      show(apiError(err, '删除失败'));
    } finally {
      setPendingDelete(null);
    }
  };

  const progress = contract.summary.progress;
  const cost = costQ.data;

  return (
    <>
      {ToastEl}
      <GlassCard className="p-4 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[12px] font-bold text-white flex items-center gap-1.5 shrink-0">
            <Banknote className="w-3.5 h-3.5 text-emerald-300" />
            合同与回款
          </span>
          {contract.contractAmount != null && (
            <span className="text-[13px] font-bold text-emerald-300">{fmtMoney(contract.contractAmount)} 元</span>
          )}
          {contract.contractNo && (
            <span className="text-[11px] text-white/45">合同号 {contract.contractNo}</span>
          )}
          {contract.clientName && (
            <span className="text-[11px] text-white/45">客户 {contract.clientName}</span>
          )}
          {canEdit && !closed && (
            <button onClick={openAmountEditor} className="ml-auto h-8 px-3 rounded-full liquid-btn-ghost text-[11px] text-white/60 hover:text-white shrink-0">
              {contract.contractAmount == null ? '录入合同额' : '调整合同额'}
            </button>
          )}
        </div>

        {noData ? (
          <p className="text-[11px] text-white/35">尚未录入合同额与回款节点。录入后可按节点登记到账，进度实时汇入领导驾驶舱经营盘。</p>
        ) : (
          <>
            {/* 回款进度条 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-white/50">
                <span className="flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-cyan-300" /> 回款进度
                  <span className="text-white/80 font-medium">
                    {fmtMoney(contract.summary.received)} / {fmtMoney(contract.summary.planned)} 元
                  </span>
                </span>
                <span className={progress != null && progress >= 100 ? 'text-emerald-300 font-bold' : 'text-white/70 font-bold'}>
                  {progress == null ? '未排期' : `${progress}%`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400/80 to-teal-400/60 transition-all"
                  style={{ width: `${Math.min(100, progress ?? 0)}%` }}
                />
              </div>
            </div>

            {/* 节点列表 */}
            <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.06] overflow-hidden">
              {contract.nodes.map((n) => (
                <div key={n.id} className="flex items-center gap-2.5 px-3 py-2.5 flex-wrap">
                  <span className="text-[12px] font-medium text-white/85 min-w-[72px]">{n.name}</span>
                  <span className="text-[12px] text-white/70 tabular-nums">{fmtMoney(n.amount)} 元</span>
                  <span className="text-[10px] text-white/35">
                    {n.dueDate ? `约定 ${fmtDate(n.dueDate)}` : '未设约定日'}
                    {n.paidAt ? ` · 到账 ${fmtDate(n.paidAt)}` : ''}
                  </span>
                  <StatusBadge status={n.status} />
                  {canEdit && !closed && (
                    <span className="flex items-center gap-1 ml-auto shrink-0">
                      <button
                        onClick={() => togglePaid(n)}
                        disabled={markPaid.isPending}
                        className={`px-2.5 py-1 rounded-full text-[10px] liquid-btn-ghost disabled:opacity-50 ${
                          n.paidAt ? 'text-white/45 hover:text-white/70' : 'text-emerald-300 hover:text-emerald-200'
                        }`}
                      >
                        {n.paidAt ? '撤销到账' : '登记到账'}
                      </button>
                      <button
                        onClick={() => setPendingDelete(n)}
                        disabled={deleteNode.isPending}
                        title="删除节点"
                        className="p-1.5 rounded-md text-white/30 hover:text-rose-300 transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  )}
                </div>
              ))}
              {contract.nodes.length === 0 && (
                <div className="px-3 py-3 text-[11px] text-white/35">已录入合同额，还没有回款节点{canEdit ? '，点下方「添加回款节点」' : ''}。</div>
              )}
            </div>

            {canEdit && !closed && (
              <button
                onClick={() => setNodeOpen(true)}
                className="h-8 px-3 rounded-full liquid-btn-ghost text-[11px] text-emerald-300 hover:text-emerald-200 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 添加回款节点
              </button>
            )}
          </>
        )}

        {/* 人力成本（仅 PM/Admin；costQ 未启用时为 undefined 不渲染） */}
        {cost && (
          <div className="pt-2 border-t border-white/[0.06] flex items-center gap-3 flex-wrap text-[11px]">
            <span className="flex items-center gap-1.5 text-white/50">
              人力成本
              <span className="text-white/85 font-bold">{fmtMoney(cost.totalCost)} 元</span>
              <span className="text-white/35">（{cost.totalHours} h 工时 × 部门单价）</span>
            </span>
            {cost.unpricedHours > 0 && (
              <span className="text-amber-300/70">
                另有 {cost.unpricedHours} h 未计价（成员无主属部门或部门未设单价）
                <a href="/settings" className="ml-1 underline underline-offset-2 hover:text-amber-200">去设置部门单价</a>
              </span>
            )}
            {cost.byMonth.length > 0 && (
              <span className="text-white/35">
                近月：{cost.byMonth.slice(-3).map((m) => `${m.month} ${fmtMoney(m.cost)}元`).join(' · ')}
              </span>
            )}
          </div>
        )}
      </GlassCard>

      {/* 合同额编辑弹窗 */}
      <LiquidModal
        open={amountOpen}
        onClose={() => setAmountOpen(false)}
        title="合同金额"
        subtitle="录入后汇入领导驾驶舱经营盘"
        icon={<Banknote className="w-5 h-5" />}
        footer={
          <div className="flex justify-end gap-2">
            <button onClick={() => setAmountOpen(false)} className="h-10 px-4 rounded-full liquid-btn-ghost text-[12px] text-white/60">取消</button>
            <button onClick={saveAmount} disabled={setAmount.isPending} className="h-10 px-4 rounded-full liquid-btn-primary text-[12px] font-bold disabled:opacity-50">
              {setAmount.isPending ? '保存中…' : '保存'}
            </button>
          </div>
        }
      >
        <input
          autoFocus
          type="number"
          min={0}
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          placeholder="合同金额（元），清空保存即清除"
          className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
        />
        <p className="text-[10px] text-white/30 mt-1.5">清空并保存 = 移除合同额；回款进度按节点合计口径独立计算。</p>
      </LiquidModal>

      {/* 新建回款节点弹窗 */}
      <LiquidModal
        open={nodeOpen}
        onClose={() => setNodeOpen(false)}
        title="添加回款节点"
        subtitle="如 签约款 / 上线款 / 初验款 / 终验款 / 维保款"
        icon={<Plus className="w-5 h-5" />}
        footer={
          <div className="flex justify-end gap-2">
            <button onClick={() => setNodeOpen(false)} className="h-10 px-4 rounded-full liquid-btn-ghost text-[12px] text-white/60">取消</button>
            <button onClick={saveNode} disabled={createNode.isPending} className="h-10 px-4 rounded-full liquid-btn-primary text-[12px] font-bold disabled:opacity-50">
              {createNode.isPending ? '创建中…' : '创建'}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <input
            autoFocus
            value={nodeForm.name}
            onChange={(e) => setNodeForm({ ...nodeForm, name: e.target.value })}
            placeholder="节点名称（必填）"
            maxLength={60}
            className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              type="number"
              min={0}
              value={nodeForm.amount}
              onChange={(e) => setNodeForm({ ...nodeForm, amount: e.target.value })}
              placeholder="金额（元）"
              className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
            />
            <input
              type="date"
              value={nodeForm.dueDate}
              onChange={(e) => setNodeForm({ ...nodeForm, dueDate: e.target.value })}
              className="liquid-input w-full px-3 py-2.5 rounded-xl text-[12px] text-white [color-scheme:dark]"
            />
          </div>
          <input
            value={nodeForm.note}
            onChange={(e) => setNodeForm({ ...nodeForm, note: e.target.value })}
            placeholder="备注（可选）"
            maxLength={200}
            className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
          />
        </div>
      </LiquidModal>

      {/* 删除节点二次确认 */}
      <ConfirmDialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
        title="删除回款节点"
        description={pendingDelete ? `「${pendingDelete.name}」${fmtMoney(pendingDelete.amount)} 元将从回款计划中移除${pendingDelete.paidAt ? '（含到账记录）' : ''}，该操作不可恢复。` : ''}
        confirmText="删除"
        variant="danger"
      />
    </>
  );
};
