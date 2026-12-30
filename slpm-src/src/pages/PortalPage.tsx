import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Globe2, Link2, Copy, Ban, RotateCcw, Trash2, Plus, Loader2,
  ClipboardCheck, Eye, EyeOff, X, FileText, Check, ShieldCheck,
} from 'lucide-react';
import { GlassCard } from '@/components/ui/GlassCard';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { QueryError } from '@/components/QueryError';
import { LiquidSelect } from '@/components/ui/LiquidSelect';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/Toast';
import { formatFileSize } from '@/lib/api';
import { WORKSPACE_STAGE } from '@/types';
import {
  usePortalAdmin, usePortalFiles, useCreateShare, useUpdateShare, useDeleteShare,
  useCreateAcceptance, useUpdateAcceptance, useDeleteAcceptance, useSetFileVisible,
  PortalFileRow, PortalShare, PortalAcceptance,
} from '@/lib/portalQueries';

/**
 * R3.4：客户门户管理台（admin/pm）。
 *
 * 三个分区：分享链接（生成/吊销/删除，只读视图 token）→ 验收单（创建/作废/重开）→
 * 交付物可见性（逐份开放 + 阶段归属）。客户侧页面为免登录亮色布局 /p/:token。
 * 授权由后端强制（该项目 admin|pm），页面按「我管理的项目」提供选择器。
 */

type Section = 'shares' | 'acceptances' | 'files';

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'shares', label: '分享链接' },
  { id: 'acceptances', label: '验收单' },
  { id: 'files', label: '交付物开放' },
];

const pad2 = (n: number) => String(n).padStart(2, '0');
const fmtDateTime = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const EXPIRY_OPTIONS = [
  { value: '', label: '永久有效' },
  { value: '7', label: '7 天' },
  { value: '30', label: '30 天' },
  { value: '90', label: '90 天' },
  { value: '365', label: '365 天' },
];

const shareStatus = (s: PortalShare): 'revoked' | 'expired' | 'active' => {
  if (s.revokedAt) return 'revoked';
  if (s.expiresAt && new Date(s.expiresAt).getTime() < Date.now()) return 'expired';
  return 'active';
};

export const PortalPage: React.FC = () => {
  const { workspaces, currentWorkspace } = useApp();
  const { show, ToastEl } = useToast();

  // 我管理（admin/pm）的项目 —— 与报表中心同口径
  const managedWs = useMemo(() => workspaces.filter((w) => w.role === 'admin' || w.role === 'pm'), [workspaces]);
  const [wsId, setWsId] = useState('');
  useEffect(() => {
    // SLPM-12：默认跟随当前工作区，避免误把旧项目的分享链接发给客户
    if (!wsId && managedWs.length > 0) {
      const preferred = managedWs.find((w) => w.id === currentWorkspace?.id);
      setWsId((preferred ?? managedWs[0]).id);
    }
  }, [managedWs, wsId, currentWorkspace?.id]);

  const [section, setSection] = useState<Section>('shares');

  const portalQ = usePortalAdmin(wsId || undefined);
  // R3.4：交付物列表跟随「门户所属项目」选择器（而非当前工作区），避免选择器与文件列表错位
  const filesQ = usePortalFiles(wsId || undefined);
  const files = useMemo<PortalFileRow[]>(() => ((filesQ.data ?? []) as PortalFileRow[]).filter((f) => !f.archivedAt), [filesQ.data]);

  // ---- 分享链接 ----
  const [newLabel, setNewLabel] = useState('');
  const [newExpiry, setNewExpiry] = useState('');
  const createShare = useCreateShare(wsId || undefined);
  const updateShare = useUpdateShare(wsId || undefined);
  const deleteShare = useDeleteShare(wsId || undefined);

  const shares = portalQ.data?.shares ?? [];
  const acceptances = portalQ.data?.acceptances ?? [];

  const portalUrl = (token: string) => `${window.location.origin}/p/${token}`;

  const handleCreateShare = async () => {
    try {
      const share = await createShare.mutateAsync({
        label: newLabel.trim() || undefined,
        expiresDays: newExpiry ? Number(newExpiry) : null,
      });
      setNewLabel('');
      setNewExpiry('');
      try {
        await navigator.clipboard.writeText(portalUrl(share.token));
        show('分享链接已生成，并已复制链接地址', 'success');
      } catch {
        show('分享链接已生成（剪贴板不可用，请手动复制）', 'success');
      }
    } catch (e) {
      show((e as { message?: string })?.message || '生成失败，请重试', 'error');
    }
  };

  const handleCopy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(portalUrl(token));
      show('链接已复制', 'success');
    } catch {
      show('复制失败，请手动选择复制', 'warning');
    }
  };

  // ---- 验收单 ----
  const [accForm, setAccForm] = useState<{ title: string; stage: string; description: string; fileIds: string[] } | null>(null);
  const createAcc = useCreateAcceptance(wsId || undefined);
  const updateAcc = useUpdateAcceptance(wsId || undefined);
  const deleteAcc = useDeleteAcceptance(wsId || undefined);

  const toggleAccFile = (id: string) =>
    setAccForm((prev) => {
      if (!prev) return prev;
      const has = prev.fileIds.includes(id);
      const fileIds = has ? prev.fileIds.filter((x) => x !== id) : [...prev.fileIds, id];
      return { ...prev, fileIds: fileIds.slice(0, 20) };
    });

  const handleCreateAcc = async () => {
    if (!accForm?.title.trim()) return;
    try {
      await createAcc.mutateAsync({
        title: accForm.title.trim(),
        stage: accForm.stage || undefined,
        description: accForm.description.trim() || undefined,
        fileIds: accForm.fileIds.length > 0 ? accForm.fileIds : undefined,
      });
      setAccForm(null);
      show('验收单已创建', 'success');
    } catch (e) {
      show((e as { message?: string })?.message || '创建失败，请重试', 'error');
    }
  };

  const fileTitle = (id: string) => files.find((f) => f.id === id)?.title ?? '（文件已删除）';

  // ---- 交付物开放 ----
  const setFileVisible = useSetFileVisible(wsId || undefined);
  const [busyFileId, setBusyFileId] = useState('');
  const stageOptions = useMemo(
    () => [{ value: '', label: '未标阶段' }, ...WORKSPACE_STAGE.map((s) => ({ value: s, label: s }))],
    [],
  );

  const toggleVisible = async (f: PortalFileRow) => {
    setBusyFileId(f.id);
    try {
      await setFileVisible.mutateAsync({ fileId: f.id, portalVisible: !f.portalVisible, stage: f.stage || undefined });
      show(f.portalVisible ? `「${f.title}」已对客户隐藏` : `「${f.title}」已对客户开放`, 'success');
    } catch (e) {
      show((e as { message?: string })?.message || '操作失败，请重试', 'error');
    } finally {
      setBusyFileId('');
    }
  };

  const changeStage = async (f: PortalFileRow, stage: string) => {
    try {
      await setFileVisible.mutateAsync({ fileId: f.id, stage });
    } catch (e) {
      show((e as { message?: string })?.message || '阶段更新失败', 'error');
    }
  };

  // ---- 空态 / 加载 / 错误 ----
  if (managedWs.length === 0) {
    return (
      <div className="p-4 sm:p-6">
        <GlassCard className="p-10">
          <EmptyState
            icon={<Globe2 className="w-9 h-9" />}
            title="暂无可管理的客户门户"
            description="客户门户按项目管理，面向项目的 PM / 管理员。您当前不是任何项目的 PM/管理员，如需配置请联系管理员分配角色。"
          />
        </GlassCard>
        {ToastEl}
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* 工具条：分区切换 + 项目选择 */}
      <GlassCard className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center rounded-xl bg-white/[0.04] border border-white/[0.06] p-1 gap-1">
            {SECTIONS.map((t) => (
              <button
                key={t.id}
                onClick={() => setSection(t.id)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-colors ${section === t.id ? 'bg-emerald-400/20 text-emerald-200' : 'text-white/45 hover:text-white/70'}`}
                data-section-tab={t.id}
              >
                {t.label}
              </button>
            ))}
          </div>
          {managedWs.length > 1 && (
            <LiquidSelect
              variant="pill"
              value={wsId}
              onChange={setWsId}
              aria-label="门户所属项目"
              options={managedWs.map((w) => ({ value: w.id, label: w.name }))}
            />
          )}
          <div className="ml-auto flex items-center gap-2 text-[11px] text-white/35">
            <ShieldCheck className="w-3.5 h-3.5" />
            客户门户 · 只读分享 + 在线验收
          </div>
        </div>
      </GlassCard>
      {ToastEl}

      {portalQ.isLoading ? (
        <SkeletonCards cards={3} />
      ) : portalQ.isError ? (
        <QueryError onRetry={() => portalQ.refetch()} />
      ) : (
        <>
          {/* ---- 分享链接 ---- */}
          {section === 'shares' && (
            <GlassCard className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  maxLength={40}
                  placeholder="链接备注（如：发给客户 A）"
                  aria-label="分享链接备注"
                  className="liquid-input px-3 py-2 rounded-xl text-[12px] text-white flex-1 min-w-[180px]"
                />
                <LiquidSelect
                  variant="pill"
                  value={newExpiry}
                  onChange={setNewExpiry}
                  aria-label="链接有效期"
                  options={EXPIRY_OPTIONS}
                />
                <motion.button
                  whileTap={{ scale: 0.95 }}
                  onClick={handleCreateShare}
                  disabled={createShare.isPending}
                  className="liquid-pill px-3.5 py-2 text-[12px] text-emerald-300 flex items-center gap-1.5 disabled:opacity-50"
                  data-testid="create-share"
                >
                  {createShare.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  生成链接
                </motion.button>
              </div>

              {shares.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Link2 className="w-8 h-8" />}
                  title="暂无分享链接"
                  description="生成一条链接发给客户，即可查看项目进度、下载阶段交付物并在线确认验收。"
                />
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {shares.map((s) => {
                    const st = shareStatus(s);
                    return (
                      <li key={s.id} className="py-3 flex flex-wrap items-center gap-2.5">
                        <div className="min-w-[200px] flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-bold text-white/85">{s.label || '未命名链接'}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                st === 'active'
                                  ? 'bg-emerald-400/10 text-emerald-300 border-emerald-400/20'
                                  : st === 'expired'
                                    ? 'bg-amber-400/10 text-amber-300 border-amber-400/20'
                                    : 'bg-white/[0.05] text-white/35 border-white/[0.08]'
                              }`}
                            >
                              {st === 'active' ? '有效' : st === 'expired' ? '已过期' : '已吊销'}
                            </span>
                          </div>
                          <div className="text-[11px] text-white/35 mt-0.5">
                            /p/{s.token.slice(0, 8)}… · 访问 {s.viewCount ?? 0} 次
                            {s.lastViewedAt && ` · 最近 ${fmtDateTime(s.lastViewedAt)}`}
                            {s.expiresAt && ` · 有效期至 ${fmtDateTime(s.expiresAt)}`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleCopy(s.token)}
                            title="复制链接"
                            className="liquid-pill px-2.5 py-1.5 text-[11px] text-cyan-300 flex items-center gap-1"
                          >
                            <Copy className="w-3 h-3" /> 复制
                          </button>
                          {st !== 'revoked' ? (
                            <button
                              onClick={() => updateShare.mutate({ shareId: s.id, revoked: true })}
                              title="吊销链接"
                              className="liquid-pill px-2.5 py-1.5 text-[11px] text-amber-300 flex items-center gap-1"
                            >
                              <Ban className="w-3 h-3" /> 吊销
                            </button>
                          ) : (
                            <button
                              onClick={() => updateShare.mutate({ shareId: s.id, revoked: false })}
                              title="恢复链接"
                              className="liquid-pill px-2.5 py-1.5 text-[11px] text-emerald-300 flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" /> 恢复
                            </button>
                          )}
                          <button
                            onClick={() => deleteShare.mutate(s.id)}
                            title="删除链接"
                            className="liquid-pill px-2.5 py-1.5 text-[11px] text-rose-300 flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </GlassCard>
          )}

          {/* ---- 验收单 ---- */}
          {section === 'acceptances' && (
            <GlassCard className="p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] text-white/45">
                  验收单创建后随门户展示，客户可在线「确认验收」（姓名回传）。当前开放交付物 {portalQ.data?.visibleFileCount ?? 0} 份。
                </div>
                {!accForm && (
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setAccForm({ title: '', stage: '', description: '', fileIds: [] })}
                    className="liquid-pill px-3.5 py-2 text-[12px] text-emerald-300 flex items-center gap-1.5 whitespace-nowrap"
                    data-testid="create-acceptance"
                  >
                    <Plus className="w-3.5 h-3.5" /> 新建验收单
                  </motion.button>
                )}
              </div>

              {/* 新建表单 */}
              {accForm && (
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-bold text-white/70">新建验收单</span>
                    <button onClick={() => setAccForm(null)} className="text-white/35 hover:text-white/70" aria-label="收起表单">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    <input
                      value={accForm.title}
                      onChange={(e) => setAccForm({ ...accForm, title: e.target.value })}
                      maxLength={80}
                      placeholder="验收单标题（如：需求评审确认）"
                      aria-label="验收单标题"
                      className="liquid-input px-3 py-2 rounded-xl text-[12px] text-white flex-1 min-w-[220px]"
                      autoFocus
                    />
                    <LiquidSelect
                      variant="pill"
                      value={accForm.stage}
                      onChange={(v) => setAccForm({ ...accForm, stage: v })}
                      aria-label="所属阶段"
                      options={stageOptions}
                    />
                  </div>
                  <textarea
                    value={accForm.description}
                    onChange={(e) => setAccForm({ ...accForm, description: e.target.value })}
                    maxLength={2000}
                    rows={2}
                    placeholder="验收说明（交付范围、遗留问题等，可选）"
                    aria-label="验收说明"
                    className="liquid-input w-full px-3 py-2 rounded-xl text-[12px] text-white resize-none"
                  />
                  {/* 关联交付物（≤20） */}
                  <div>
                    <div className="text-[11px] text-white/40 mb-1.5">关联交付物（已选 {accForm.fileIds.length}/20）</div>
                    {files.length === 0 ? (
                      <div className="text-[11px] text-white/30">工作区暂无文件</div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                        {files.map((f) => {
                          const on = accForm.fileIds.includes(f.id);
                          return (
                            <button
                              key={f.id}
                              onClick={() => toggleAccFile(f.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                                on ? 'bg-emerald-400/15 text-emerald-200 border-emerald-400/30' : 'bg-white/[0.03] text-white/45 border-white/[0.08] hover:text-white/70'
                              }`}
                            >
                              {on && <Check className="w-3 h-3 inline mr-1" />}
                              {f.title}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div className="flex justify-end">
                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      onClick={handleCreateAcc}
                      disabled={!accForm.title.trim() || createAcc.isPending}
                      className="liquid-pill px-3.5 py-2 text-[12px] text-emerald-300 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {createAcc.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ClipboardCheck className="w-3.5 h-3.5" />}
                      创建
                    </motion.button>
                  </div>
                </div>
              )}

              {acceptances.length === 0 && !accForm ? (
                <EmptyState
                  compact
                  icon={<ClipboardCheck className="w-8 h-8" />}
                  title="暂无验收单"
                  description="按阶段创建验收单（如需求评审、初验、终验），客户在门户中确认后可回传签署人姓名。"
                />
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {acceptances.map((a: PortalAcceptance) => (
                    <li key={a.id} className="py-3 flex flex-wrap items-start gap-2.5">
                      <div className="min-w-[220px] flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              a.status === 'confirmed'
                                ? 'bg-emerald-400/10 text-emerald-300 border-emerald-400/20'
                                : a.status === 'void'
                                  ? 'bg-white/[0.05] text-white/35 border-white/[0.08]'
                                  : 'bg-amber-400/10 text-amber-300 border-amber-400/20'
                            }`}
                          >
                            {a.status === 'confirmed' ? '已确认' : a.status === 'void' ? '已作废' : '待确认'}
                          </span>
                          <span className="text-[13px] font-bold text-white/85">{a.title}</span>
                          {a.stage && <span className="text-[11px] text-white/35">（{a.stage}）</span>}
                        </div>
                        {a.description && <p className="text-[11px] text-white/40 mt-1 line-clamp-2 whitespace-pre-wrap">{a.description}</p>}
                        <div className="text-[11px] text-white/35 mt-1">
                          {a.files && a.files.length > 0 ? `关联交付物：${a.files.map((f) => f.title).join('、')}` : '未关联交付物'}
                          {a.status === 'confirmed' && a.signerName && ` · 签署人：${a.signerName} · ${fmtDateTime(a.confirmedAt)}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {a.status !== 'void' ? (
                          <>
                            {a.status === 'pending' && (
                              <button
                                onClick={() => updateAcc.mutate({ accId: a.id, status: 'void' })}
                                className="liquid-pill px-2.5 py-1.5 text-[11px] text-amber-300 flex items-center gap-1"
                                title="作废（客户端隐藏确认入口）"
                              >
                                <Ban className="w-3 h-3" /> 作废
                              </button>
                            )}
                            {a.status === 'confirmed' && (
                              <button
                                onClick={() => updateAcc.mutate({ accId: a.id, status: 'pending' })}
                                className="liquid-pill px-2.5 py-1.5 text-[11px] text-cyan-300 flex items-center gap-1"
                                title="重开（清除签署信息，回到待确认）"
                              >
                                <RotateCcw className="w-3 h-3" /> 重开
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            onClick={() => updateAcc.mutate({ accId: a.id, status: 'pending' })}
                            className="liquid-pill px-2.5 py-1.5 text-[11px] text-emerald-300 flex items-center gap-1"
                            title="恢复为待确认"
                          >
                            <RotateCcw className="w-3 h-3" /> 恢复
                          </button>
                        )}
                        <button
                          onClick={() => deleteAcc.mutate(a.id)}
                          title="删除验收单"
                          className="liquid-pill px-2.5 py-1.5 text-[11px] text-rose-300 flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </GlassCard>
          )}

          {/* ---- 交付物开放 ---- */}
          {section === 'files' && (
            <GlassCard className="p-4 sm:p-5 space-y-3">
              <div className="text-[12px] text-white/45">
                逐份控制交付物对客户是否可见，并标注所属阶段（客户门户按阶段分组展示）。
              </div>
              {filesQ.isLoading ? (
                <SkeletonCards cards={3} />
              ) : filesQ.isError ? (
                <QueryError onRetry={() => filesQ.refetch()} />
              ) : files.length === 0 ? (
                <EmptyState
                  compact
                  icon={<FileText className="w-8 h-8" />}
                  title="工作区暂无文件"
                  description="先在「文件归档」中上传交付物，再回到这里对客户开放。"
                />
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {files.map((f) => (
                    <li key={f.id} className="py-2.5 flex flex-wrap items-center gap-2.5">
                      <FileText className="w-4 h-4 text-white/30 shrink-0" />
                      <div className="min-w-[180px] flex-1">
                        <div className="text-[13px] font-medium text-white/80 truncate">{f.title}</div>
                        <div className="text-[11px] text-white/35">
                          {formatFileSize(f.size)} · {f.category || '未分类'}
                          {f.portalVisible && <span className="text-emerald-300/80"> · 客户可见</span>}
                        </div>
                      </div>
                      <LiquidSelect
                        variant="pill"
                        value={f.stage ?? ''}
                        onChange={(v) => changeStage(f, v)}
                        aria-label={`「${f.title}」所属阶段`}
                        options={stageOptions}
                      />
                      <motion.button
                        whileTap={{ scale: 0.95 }}
                        onClick={() => toggleVisible(f)}
                        disabled={busyFileId === f.id}
                        className={`liquid-pill px-2.5 py-1.5 text-[11px] flex items-center gap-1 disabled:opacity-50 ${f.portalVisible ? 'text-emerald-300' : 'text-white/40'}`}
                        title={f.portalVisible ? '点击对客户隐藏' : '点击对客户开放'}
                      >
                        {busyFileId === f.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : f.portalVisible ? (
                          <Eye className="w-3 h-3" />
                        ) : (
                          <EyeOff className="w-3 h-3" />
                        )}
                        {f.portalVisible ? '已开放' : '未开放'}
                      </motion.button>
                    </li>
                  ))}
                </ul>
              )}
            </GlassCard>
          )}
        </>
      )}
    </div>
  );
};

export default PortalPage;