import React, { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  FileText, FolderOpen, CheckCircle2, Clock3, XCircle, Download,
  Link2Off, Loader2, CalendarDays, ClipboardCheck, PenLine,
} from 'lucide-react';
import { apiError, formatFileSize } from '@/lib/api';
import { usePortalPublic, usePortalConfirm, PortalAcceptance, PortalPublicData } from '@/lib/portalQueries';

/**
 * R3.4：客户门户（免登录只读视图，亮色独立布局）。
 *
 * 路由 /p/:token —— 不在 RequireAuth/MainLayout 壳内（App.tsx 顶层注册）。
 * 三个区块：项目概况（阶段 + 进度）→ 阶段交付物（下载）→ 验收中心（在线确认，姓名回传）。
 * token 无效/过期/吊销 → 整页友好降级（后端 message 直出）。
 */

const fmtDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—');
const fmtDateTime = (iso: string | null | undefined) => (iso ? iso.slice(0, 16).replace('T', ' ') : '—');

export function CustomerPortalPage() {
  const { token } = useParams<{ token: string }>();
  const { data, isLoading, error } = usePortalPublic(token);
  const confirm = usePortalConfirm(token);

  // 确认弹窗状态
  const [confirming, setConfirming] = useState<PortalAcceptance | null>(null);
  const [signerName, setSignerName] = useState('');
  const [comment, setComment] = useState('');
  const [confirmError, setConfirmError] = useState('');

  // 交付物按阶段分组（空阶段归「未标阶段」）
  const groupedFiles = useMemo(() => {
    const map = new Map<string, PortalPublicData['files']>();
    if (!data) return map;
    for (const f of data.files) {
      const key = f.stage || '未标阶段';
      map.set(key, [...(map.get(key) ?? []), f]);
    }
    return map;
  }, [data]);

  // ---- 降级态 ----
  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
      </div>
    );
  }
  if (error || !data) {
    const msg = apiError(error, '门户加载失败');
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center max-w-md">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
            <Link2Off className="w-7 h-7 text-slate-400" />
          </div>
          <h1 className="text-lg font-semibold text-slate-800 mb-1">门户链接不可用</h1>
          <p className="text-sm text-slate-500 mb-4">{msg}</p>
          <p className="text-xs text-slate-400">如需访问，请联系项目方重新获取分享链接。</p>
        </div>
      </div>
    );
  }

  const { project, stats, acceptances } = data;
  const pendingCount = acceptances.filter((a) => a.status === 'pending').length;

  const openConfirm = (acc: PortalAcceptance) => {
    setConfirming(acc);
    setSignerName('');
    setComment('');
    setConfirmError('');
  };
  const submitConfirm = async () => {
    if (!confirming) return;
    if (!signerName.trim()) {
      setConfirmError('请填写签署人姓名');
      return;
    }
    try {
      await confirm.mutateAsync({ accId: confirming.id, signerName: signerName.trim(), comment: comment.trim() || undefined });
      setConfirming(null);
    } catch (e) {
      setConfirmError(apiError(e, '确认失败，请重试'));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      {/* 顶栏（项目名 + 客户名） */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-4xl mx-auto px-6 py-5">
          <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
            <FolderOpen className="w-3.5 h-3.5" />
            <span>客户门户 · 项目进度与验收</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold text-slate-900">{project.name}</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-600 border border-emerald-200">
              {project.stage}
            </span>
            {data.share.label && (
              <span className="px-2.5 py-0.5 rounded-full text-xs bg-slate-100 text-slate-500">{data.share.label}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-xs text-slate-500">
            {project.clientName && <span>客户：{project.clientName}</span>}
            {project.contractNo && <span>合同编号:{project.contractNo}</span>}
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="w-3.5 h-3.5" />
              计划：{fmtDate(project.planStart)} ~ {fmtDate(project.planEnd)}
            </span>
            {data.share.expiresAt && <span>链接有效期至 {fmtDate(data.share.expiresAt)}</span>}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-6 space-y-6">
        {/* 概况统计 */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-400 mb-1">整体进度</div>
            <div className="text-2xl font-bold text-emerald-600">{stats.progress}%</div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${stats.progress}%` }} />
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-400 mb-1">任务完成</div>
            <div className="text-2xl font-bold text-slate-800">
              {stats.tasks.done}
              <span className="text-sm font-normal text-slate-400"> / {stats.tasks.total}</span>
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-400 mb-1">里程碑完成</div>
            <div className="text-2xl font-bold text-slate-800">
              {stats.milestones.done}
              <span className="text-sm font-normal text-slate-400"> / {stats.milestones.total}</span>
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-400 mb-1">待验收单</div>
            <div className="text-2xl font-bold text-slate-800">{pendingCount}</div>
          </div>
        </section>

        {/* 阶段交付物 */}
        <section className="bg-white rounded-xl border border-slate-200">
          <div className="flex items-center gap-2 px-5 py-3.5 border-b border-slate-100">
            <FileText className="w-4 h-4 text-slate-400" />
            <h2 className="text-sm font-semibold">阶段交付物</h2>
            <span className="text-xs text-slate-400">（{data.files.length} 份对客户开放）</span>
          </div>
          {data.files.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-400">暂无开放交付物</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {[...groupedFiles.entries()].map(([stage, files]) => (
                <div key={stage} className="px-5 py-3">
                  <div className="text-xs font-medium text-slate-400 mb-2">{stage}</div>
                  <ul className="space-y-1.5">
                    {files.map((f) => (
                      <li key={f.id} className="flex items-center gap-3">
                        <FileText className="w-4 h-4 text-slate-300 shrink-0" />
                        <span className="text-sm text-slate-700 flex-1 truncate">{f.title}</span>
                        <span className="text-xs text-slate-400 shrink-0">{formatFileSize(f.size)}</span>
                        <a
                          href={`/api/portal/${token}/files/${f.id}/download`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-emerald-600 bg-emerald-50 hover:bg-emerald-100 transition-colors shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          下载
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 验收中心 */}
        <section className="bg-white rounded-xl border border-slate-200">
          <div className="flex items-center gap-2 px-5 py-3.5 border-b border-slate-100">
            <ClipboardCheck className="w-4 h-4 text-slate-400" />
            <h2 className="text-sm font-semibold">验收中心</h2>
            {pendingCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-600 border border-amber-200">
                {pendingCount} 份待确认
              </span>
            )}
          </div>
          {acceptances.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-400">暂无验收单</div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {acceptances.map((acc) => (
                <li key={acc.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                        acc.status === 'confirmed'
                          ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                          : acc.status === 'void'
                            ? 'bg-slate-100 text-slate-400 border border-slate-200'
                            : 'bg-amber-50 text-amber-600 border border-amber-200'
                      }`}
                    >
                      {acc.status === 'confirmed' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : acc.status === 'void' ? (
                        <XCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Clock3 className="w-3.5 h-3.5" />
                      )}
                      {acc.status === 'confirmed' ? '已确认' : acc.status === 'void' ? '已作废' : '待确认'}
                    </span>
                    <span className="text-sm font-medium text-slate-800">{acc.title}</span>
                    {acc.stage && <span className="text-xs text-slate-400">（{acc.stage}）</span>}
                    <span className="flex-1" />
                    {acc.status === 'pending' && (
                      <button
                        onClick={() => openConfirm(acc)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500 text-white hover:bg-emerald-600 transition-colors"
                      >
                        <PenLine className="w-3.5 h-3.5" />
                        确认验收
                      </button>
                    )}
                  </div>
                  {acc.description && <p className="mt-1.5 text-xs text-slate-500 whitespace-pre-wrap">{acc.description}</p>}
                  {acc.files && acc.files.length > 0 && (
                    <p className="mt-1 text-xs text-slate-400">关联交付物：{acc.files.map((f) => f.title).join('、')}</p>
                  )}
                  {acc.status === 'confirmed' && (
                    <p className="mt-1.5 text-xs text-slate-500">
                      签署人：<span className="font-medium text-slate-700">{acc.signerName}</span> · {fmtDateTime(acc.confirmedAt)}
                      {acc.comment && <span className="text-slate-400"> · 备注:{acc.comment}</span>}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="pb-6 text-center text-xs text-slate-300">
          本门户由 SLPM 生成 · 只读视图（验收确认除外）
        </footer>
      </main>

      {/* 确认弹窗（姓名回传） */}
      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => setConfirming(null)}>
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-800 mb-0.5">确认验收 · {confirming.title}</h3>
            {confirming.description && (
              <p className="text-xs text-slate-400 mb-3 whitespace-pre-wrap line-clamp-3">{confirming.description}</p>
            )}
            <label className="block text-xs font-medium text-slate-500 mb-1 mt-3">
              签署人姓名 <span className="text-rose-500">*</span>
            </label>
            <input
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              maxLength={40}
              placeholder="请输入客户方签署人姓名"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
              autoFocus
            />
            <label className="block text-xs font-medium text-slate-500 mb-1 mt-3">备注（可选）</label>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={200}
              rows={2}
              placeholder="验收意见 / 遗留问题说明"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 resize-none"
            />
            {confirmError && <p className="mt-2 text-xs text-rose-500">{confirmError}</p>}
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={() => setConfirming(null)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-50 border border-slate-200"
              >
                取消
              </button>
              <button
                onClick={submitConfirm}
                disabled={confirm.isPending || !signerName.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                {confirm.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                提交确认
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CustomerPortalPage;