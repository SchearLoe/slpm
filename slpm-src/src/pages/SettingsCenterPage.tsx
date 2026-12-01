import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Settings,
  Palette,
  Sparkles,
  CheckCircle2,
  Bell,
  Shield,
  User,
  Monitor,
  Keyboard,
  Database,
  Lock,
  Mail,
  RefreshCw,
  Download,
  Trash2,
  Cpu,
  Camera,
  Sun,
  Moon,
  Crown,
} from 'lucide-react';
import { GlassCard } from '@/components/ui/GlassCard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { LiquidModal } from '@/components/ui/LiquidModal';
import { useApp } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { useAiConfig, useSaveAiConfig, useTestAi, useAiUsage, useTasks, useHolidays, useCreateHoliday, useDeleteHoliday, useDepartments, useCreateDepartment, useUpdateDepartment, useDeleteDepartment, useDirectoryUsers, useSetUserRole } from '@/lib/queries';
import { api, apiError } from '@/lib/api';
import type { Department } from '@/types';
import { springSoft } from '@/lib/motion';
import { ViewTransition } from '@/components/ui/PageTransition';
import { LiquidSelect } from '@/components/ui/LiquidSelect';
import { AuditLogPanel } from '@/components/dashboard/AuditLogPanel';
import { getReduceMotion, setReduceMotion as persistReduceMotion } from '@/lib/reduceMotion';
import { ScrollText, CalendarDays, Network } from 'lucide-react';

type SettingsTab = 'appearance' | 'calendar' | 'org' | 'ai' | 'notify' | 'account' | 'privacy' | 'audit' | 'system';

const tabs: { id: SettingsTab; label: string; icon: React.ElementType }[] = [
  { id: 'appearance', label: '外观主题', icon: Palette },
  { id: 'calendar', label: '工作日历', icon: CalendarDays }, // R2.0：节假日（甘特工作日口径）
  { id: 'org', label: '组织架构', icon: Network }, // R2.1：部门/分组
  { id: 'ai', label: 'AI 协同', icon: Sparkles },
  { id: 'notify', label: '通知提醒', icon: Bell },
  { id: 'account', label: '账号资料', icon: User },
  { id: 'privacy', label: '安全隐私', icon: Shield },
  { id: 'audit', label: '审计日志', icon: ScrollText },
  { id: 'system', label: '系统与数据', icon: Monitor },
];

function Toggle({
  checked,
  onChange,
  label,
  desc,
  soon = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  desc: string;
  /** P9-UX4：标记该选项尚未真正生效（禁用开关 + 显示"即将推出"），避免用户误以为按钮坏了 */
  soon?: boolean;
}) {
  return (
    <label className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-black/25 border border-white/[0.05] transition-colors ${soon ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:border-white/10'}`}>
      <div className="min-w-0">
        <div className="text-[12px] font-bold text-white flex items-center gap-1.5">
          {label}
          {soon && <SoonTag />}
        </div>
        <div className="text-[11px] text-white/40 mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={soon}
        onClick={() => !soon && onChange(!checked)}
        className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${
          checked ? 'bg-emerald-500/80' : 'bg-white/10'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </label>
  );
}

export const SettingsCenterPage: React.FC = () => {
  const {
    glassBlur,
    setGlassBlur,
    accentColor,
    setAccentColor,
    colorMode,
    setColorMode,
    enableConfetti,
    setEnableConfetti,
    updateSettings,
    currentRole,
    currentWorkspace,
  } = useApp();
  const { show, ToastEl } = useToast();
  const { user, refreshUser, logout } = useAuth();
  const isSystemAdmin = user?.role === 'system_admin';
  const qc = useQueryClient(); // P4-1：真实缓存清理 / 强制同步
  const { data: allTasks = [] } = useTasks(); // P4-1：系统页真实 CSV 导出
  // P1-4：AI 配置（仅 system_admin 可读写）
  const aiConfigQ = useAiConfig();
  const aiUsageQ = useAiUsage(); // P1-5 真实用量
  const saveAiConfig = useSaveAiConfig();
  const testAi = useTestAi();
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiApiKey, setAiApiKey] = useState(''); // 留空表示不改
  const [aiCfgModel, setAiCfgModel] = useState('gpt-4o-mini');
  const [aiCfgTemp, setAiCfgTemp] = useState(0.4);
  // 配置加载后同步到本地 state（用于表单编辑）
  React.useEffect(() => {
    if (aiConfigQ.data) {
      setAiBaseUrl(aiConfigQ.data.aiBaseUrl);
      setAiCfgModel(aiConfigQ.data.aiModel);
      setAiCfgTemp(aiConfigQ.data.aiTemperature);
      setAiApiKey(''); // 编辑时 key 留空（保留旧的，除非用户重填）
    }
  }, [aiConfigQ.data]);
  const [tab, setTab] = useState<SettingsTab>('appearance');
  // P9-UX2：清除本地数据二次确认（替代原生 confirm）
  const [pendingClearCache, setPendingClearCache] = useState(false);

  // appearance
  const [density, setDensity] = useState<'comfortable' | 'compact' | 'spacious'>('comfortable');
  // Bug#2 修复：减弱动效真实生效（localStorage + dataset + 事件广播 → App 根部 MotionConfig）
  const [reduceMotion, setReduceMotionState] = useState(() => getReduceMotion());
  const setReduceMotion = (v: boolean) => {
    setReduceMotionState(v);
    persistReduceMotion(v);
  };
  const [showAmbient, setShowAmbient] = useState(true);
  const [sidebarCompact, setSidebarCompact] = useState(false);
  const [fontScale, setFontScale] = useState(100);

  // ai
  const [aiAutoSuggest, setAiAutoSuggest] = useState(true);
  const [aiRisk, setAiRisk] = useState(true);
  const [aiDocLink, setAiDocLink] = useState(true);
  const [aiVoice, setAiVoice] = useState(false);

  // notify（P4-2：@提及 / 指派 / 截止 三个偏好真实持久化到后端 UserSettings；R2.0 +关注动态）
  const [mailNotify, setMailNotify] = useState(true);
  const [desktopNotify, setDesktopNotify] = useState(true);
  const [taskDue, setTaskDue] = useState(user?.settings?.notifyDeadline ?? true);
  const [mention, setMention] = useState(user?.settings?.notifyMention ?? true);
  const [assignNotify, setAssignNotify] = useState(user?.settings?.notifyAssign ?? true);
  const [watchNotify, setWatchNotify] = useState(user?.settings?.notifyWatch ?? true);
  const [weeklyReport, setWeeklyReport] = useState(false);
  const [quietHours, setQuietHours] = useState(true);
  const [sound, setSound] = useState(true);

  // P4-2：通知偏好变更 → 真实落库（乐观更新，失败回滚提示）
  const persistNotify = async (patch: { notifyMention?: boolean; notifyAssign?: boolean; notifyDeadline?: boolean; notifyWatch?: boolean }) => {
    try {
      await api.put('/settings', patch);
      await refreshUser();
    } catch {
      show('通知偏好保存失败，请重试');
    }
  };

  // R2.0：工作日历（节假日维护）—— admin/pm 管工作区假期，system_admin 另可管全局
  const holidaysQ = useHolidays();
  const createHoliday = useCreateHoliday();
  const deleteHoliday = useDeleteHoliday();
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayGlobal, setHolidayGlobal] = useState(false);
  const canManageHoliday = currentRole === 'admin' || currentRole === 'pm' || isSystemAdmin;
  // R2.0 收尾：节假日批量导入（每行 `YYYY-MM-DD 名称`，同日期覆盖）
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const bulkImport = async () => {
    const items = bulkText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const m = /^(\d{4}-\d{2}-\d{2})(?:\s+(.*))?$/.exec(line);
        return m ? { date: m[1], name: (m[2] ?? '').trim() } : null;
      })
      .filter((x): x is { date: string; name: string } => !!x);
    if (items.length === 0) { show('没有可识别的行，格式：2026-10-01 国庆节'); return; }
    try {
      const r = await api.post<{ created: number; updated: number }>('/holidays/bulk', {
        scope: holidayGlobal && isSystemAdmin ? 'global' : 'workspace',
        items,
      });
      holidaysQ.refetch();
      setBulkOpen(false);
      setBulkText('');
      show(`已导入 ${r.data.created + r.data.updated} 天（新增 ${r.data.created} · 覆盖 ${r.data.updated}）`);
    } catch (err) {
      show(apiError(err, '导入失败'));
    }
  };
  const addHoliday = async () => {
    if (!holidayDate) { show('请选择日期'); return; }
    try {
      await createHoliday.mutateAsync({
        date: holidayDate,
        name: holidayName.trim(),
        scope: holidayGlobal && isSystemAdmin ? 'global' : 'workspace',
      });
      setHolidayDate('');
      setHolidayName('');
      show(holidayGlobal && isSystemAdmin ? '全局节假日已保存' : '节假日已保存（甘特将跳过该日）');
    } catch (err) {
      show(apiError(err, '保存失败'));
    }
  };

  // R2.1：组织架构（部门管理）—— system_admin 维护，全员可读
  const departmentsQ = useDepartments();
  const directoryQ = useDirectoryUsers();
  // R3.1：高管授权（授予/撤销领导驾驶舱访问权）
  const setRoleMut = useSetUserRole();
  const createDeptMut = useCreateDepartment();
  const updateDeptMut = useUpdateDepartment();
  const deleteDeptMut = useDeleteDepartment();
  const [deptFormOpen, setDeptFormOpen] = useState(false);
  // 编辑目标（null = 新建）；form 为弹窗表单状态
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [deptForm, setDeptForm] = useState<{ name: string; parentId: string; leaderId: string; memberIds: string[]; costRate: string }>({
    name: '', parentId: '', leaderId: '', memberIds: [], costRate: '',
  });
  const [deptMemberFilter, setDeptMemberFilter] = useState('');
  const [pendingArchiveDept, setPendingArchiveDept] = useState<{ id: string; name: string } | null>(null);
  const openCreateDept = (parentId: string = '') => {
    setEditingDeptId(null);
    setDeptForm({ name: '', parentId, leaderId: '', memberIds: [], costRate: '' });
    setDeptMemberFilter('');
    setDeptFormOpen(true);
  };
  const openEditDept = (id: string, name: string, parentId: string | null, leaderId: string | null, memberIds: string[], costRate: number | null) => {
    setEditingDeptId(id);
    setDeptForm({ name, parentId: parentId ?? '', leaderId: leaderId ?? '', memberIds, costRate: costRate != null ? String(costRate) : '' });
    setDeptMemberFilter('');
    setDeptFormOpen(true);
  };
  const saveDept = async () => {
    if (!deptForm.name.trim()) { show('请填写部门名称'); return; }
    // R3.2：成本单价解析（空 = 清除计价；非法值拦截）
    let costRate: number | null = null;
    if (deptForm.costRate.trim() !== '') {
      const n = Number(deptForm.costRate);
      if (!Number.isFinite(n) || n < 0) { show('成本单价必须是 ≥ 0 的数字'); return; }
      costRate = n;
    }
    const payload = {
      name: deptForm.name.trim(),
      parentId: deptForm.parentId || null,
      leaderId: deptForm.leaderId || null,
      memberIds: deptForm.memberIds,
      ...(editingDeptId ? { costRate } : {}),
    };
    try {
      if (editingDeptId) {
        await updateDeptMut.mutateAsync({ id: editingDeptId, ...payload });
        show('部门已更新');
      } else {
        await createDeptMut.mutateAsync(payload);
        show('部门已创建');
      }
      setDeptFormOpen(false);
    } catch (err) {
      show(apiError(err, '保存失败'));
    }
  };

  // account（P4-1：从真实用户初始化）
  const [displayName, setDisplayName] = useState(user?.name ?? '');
  const [title, setTitle] = useState(user?.role ?? '成员');
  const [email, setEmail] = useState(user?.email ?? '');
  const [timezone, setTimezone] = useState('Asia/Shanghai');
  const [language, setLanguage] = useState('zh-CN');
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);

  // 用户变化时同步账号资料表单
  React.useEffect(() => {
    if (user) {
      setDisplayName(user.name);
      setTitle(user.role);
      setEmail(user.email);
    }
  }, [user]);

  // P4-1：真实保存账号资料
  const saveAccount = async () => {
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      await api.patch('/auth/me', { name: displayName.trim(), role: title.trim() });
      await refreshUser();
      show('资料已更新');
    } catch (err) {
      show(apiError(err, '保存失败'));
    } finally {
      setSavingProfile(false);
    }
  };

  // P4-1：真实头像上传
  const uploadAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setAvatarPreview(URL.createObjectURL(file));
      const formData = new FormData();
      formData.append('file', file);
      await api.post('/auth/avatar', formData, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 30000 });
      setAvatarPreview(null);
      await refreshUser();
      show('头像已更新');
    } catch (err) {
      setAvatarPreview(null);
      show(apiError(err, '头像上传失败'));
    }
  };

  // P4-1：真实 CSV 导出（任务清单）
  const exportCSV = () => {
    const header = ['ID', '标题', '阶段', '状态', '优先级', '负责人', '截止时间', '标签'];
    const rows = allTasks.map((t) => [
      t.id, t.title, t.phase, t.status, t.priority,
      t.assignee?.name ?? '未指派',
      t.deadline ? new Date(t.deadline).toLocaleString('zh-CN') : '',
      t.tags.join('/'),
    ]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `任务清单_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // privacy
  const [twoFA, setTwoFA] = useState(false);
  const [sessionAlert, setSessionAlert] = useState(true);
  const [analyticsShare, setAnalyticsShare] = useState(true);
  const [publicProfile, setPublicProfile] = useState(false);

  // system（P4-1：真实本地缓存大小 = localStorage 占用字节）
  const [autoSave, setAutoSave] = useState(true);
  const realCacheSize = useMemo(() => {
    try {
      const bytes = new Blob([JSON.stringify(localStorage)]).size;
      return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
    } catch {
      return '0 KB';
    }
  }, []);

  // P12：色彩模式切换 → DOM 立即生效（AppContext useEffect）+ 乐观落库
  const changeColorMode = async (mode: 'dark' | 'light') => {
    if (mode === colorMode) return;
    setColorMode(mode);
    try {
      await api.put('/settings', { colorMode: mode });
    } catch {
      show('色彩模式保存失败，刷新后将恢复原设置');
    }
  };

  // 保存全部：主题三件套落库（accentColor/glassBlur/colorMode/enableConfetti），
  // 本地偏好（fontScale/reduceMotion，后端无字段）仍写 DOM。
  // 注：accentColor/glassBlur 的 DOM 应用已由 AppContext 的 useEffect 自动处理，
  // 用户在切换时即实时生效，这里只负责持久化与本地偏好。
  const applyTheme = async () => {
    const root = document.documentElement;
    root.style.setProperty('--font-scale', `${fontScale / 100}`);
    persistReduceMotion(reduceMotion);
    try {
      await updateSettings();
      show('设置已保存并生效');
    } catch {
      show('保存失败，请重试');
    }
  };

  const resetAll = () => {
    setAccentColor('emerald');
    setGlassBlur('ultra');
    setColorMode('dark');
    setEnableConfetti(true);
    setDensity('comfortable');
    setReduceMotion(false);
    setShowAmbient(true);
    setFontScale(100);
    setAiAutoSuggest(true);
    setAiRisk(true);
    setAiDocLink(true);
    setAiVoice(false);
    show('已恢复全部默认设置');
  };

  const field = 'liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white';

  return (
    <div className="w-full h-full min-h-0 flex flex-col gap-4 pb-2">
      {ToastEl}

      <div className="flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div>
          <h2 className="text-[20px] font-bold text-white tracking-tight flex items-center gap-2">
            <Settings className="w-5 h-5 text-emerald-300" />
            设置中心
          </h2>
          <p className="text-[12px] text-white/40">外观 · AI · 通知 · 账号 · 安全 · 系统 —— 一站式偏好配置</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={resetAll} className="h-10 px-4 rounded-full liquid-btn-ghost text-[12px] text-white/65 flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            恢复默认
          </button>
          <button onClick={applyTheme} className="h-10 px-4 rounded-full liquid-btn-primary text-[12px] font-bold flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            保存全部
          </button>
        </div>
      </div>

      <div className="settings-frame flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)] gap-3.5">
        {/* 左侧设置导航 */}
        <GlassCard className="p-2.5 h-fit lg:h-full lg:overflow-y-auto">
          <nav className="space-y-1">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[12px] font-medium transition-all relative ${
                    active ? 'text-white' : 'text-white/45 hover:text-white/80 hover:bg-white/[0.03]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-nav"
                      className="absolute inset-0 rounded-xl liquid-glass-active"
                      transition={springSoft}
                    />
                  )}
                  <Icon className={`w-4 h-4 relative z-10 ${active ? 'text-emerald-300' : ''}`} />
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </nav>
        </GlassCard>

        {/* 右侧内容区 — 填满 + 切换动效 */}
        <div className="min-h-0 overflow-y-auto pr-0.5">
          <ViewTransition viewKey={tab} className="space-y-3.5">
          {tab === 'appearance' && (
            <>
              <GlassCard className="p-5 space-y-5">
                <SectionTitle icon={Palette} title="液态玻璃主题" />
                <div className="space-y-2">
                  <label className="text-[11px] font-semibold text-white/45">色彩模式</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      ['dark', '深色 · 午夜液态玻璃', Moon],
                      ['light', '亮色 · 晨雾液态玻璃', Sun],
                    ] as const).map(([id, name, Icon]) => (
                      <button
                        key={id}
                        onClick={() => changeColorMode(id)}
                        className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                          colorMode === id
                            ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35'
                            : 'bg-black/20 text-white/40 border-white/10 hover:border-white/20'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-semibold text-white/45">主强调色</label>
                  <div className="flex flex-wrap gap-2">
                    {([
                      ['emerald', '极光翡翠', 'bg-emerald-500'],
                      ['cyan', '赛博电青', 'bg-cyan-500'],
                      ['purple', '暗夜霓紫', 'bg-violet-500'],
                    ] as const).map(([id, name, cls]) => (
                      <button
                        key={id}
                        onClick={() => setAccentColor(id)}
                        className={`flex items-center gap-2 px-3 py-2 rounded-full border text-[11px] font-medium ${
                          accentColor === id ? 'bg-white/10 text-white border-white/25' : 'bg-black/20 text-white/45 border-white/10'
                        }`}
                      >
                        <span className={`w-3 h-3 rounded-full ${cls}`} />
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-semibold text-white/45">毛玻璃模糊强度</label>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      ['standard', '标准 24px'],
                      ['ultra', '极高清 40px'],
                      ['max', '最大 56px'],
                    ] as const).map(([b, label]) => (
                      <button
                        key={b}
                        onClick={() => setGlassBlur(b)}
                        className={`p-3 rounded-xl border text-[11px] font-semibold ${
                          glassBlur === b
                            ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35'
                            : 'bg-black/20 text-white/40 border-white/10'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-semibold text-white/45 flex items-center gap-1.5">界面密度 <SoonTag /></label>
                  <div className="grid grid-cols-3 gap-2 opacity-60 pointer-events-none">
                    {([
                      ['compact', '紧凑'],
                      ['comfortable', '舒适'],
                      ['spacious', '宽松'],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        onClick={() => setDensity(id)}
                        className={`p-3 rounded-xl border text-[11px] font-semibold ${
                          density === id
                            ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35'
                            : 'bg-black/20 text-white/40 border-white/10'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white/45">字体缩放</span>
                    <span className="font-mono text-emerald-300">{fontScale}%</span>
                  </div>
                  <input
                    type="range"
                    min={90}
                    max={120}
                    step={5}
                    value={fontScale}
                    onChange={(e) => setFontScale(Number(e.target.value))}
                    className="w-full liquid-range"
                  />
                </div>
              </GlassCard>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <Toggle checked={showAmbient} onChange={setShowAmbient} label="环境光晕" desc="背景 emerald/cyan 径向光效" />
                <Toggle checked={sidebarCompact} onChange={setSidebarCompact} label="侧栏紧凑模式" desc="仅显示图标，悬停展开文字" />
                <Toggle checked={reduceMotion} onChange={setReduceMotion} label="减弱动效" desc="减少弹簧与模糊过渡，适合低性能设备" />
                <Toggle checked={enableConfetti} onChange={setEnableConfetti} label="完成礼花" desc="创建/完成任务时的 confetti 反馈" />
              </div>
            </>
          )}

          {tab === 'ai' && (
            <>
              {/* P1-4：管理员配置卡片（仅 system_admin 可见，配置真实 AI baseURL + Key） */}
              {isSystemAdmin ? (
                <GlassCard className="p-5 space-y-4">
                  <SectionTitle icon={Cpu} title="AI 服务配置（管理员）" />
                  <p className="text-[11px] text-white/45 leading-relaxed">
                    配置 OpenAI 兼容的 API。系统全局生效，所有工作区共享。API Key 加密存储，不会明文返回。
                    {aiConfigQ.data?.hasApiKey && (
                      <span className="text-emerald-300 ml-1">已配置 Key（{aiConfigQ.data.apiKeyMasked}）</span>
                    )}
                  </p>
                  <div className="space-y-3">
                    <div>
                      <label className="text-[11px] text-white/45 mb-1.5 block">API Base URL（OpenAI 兼容）</label>
                      <input
                        value={aiBaseUrl}
                        onChange={(e) => setAiBaseUrl(e.target.value)}
                        placeholder="https://api.openai.com/v1"
                        className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-white/45 mb-1.5 block">
                        API Key{aiConfigQ.data?.hasApiKey ? `（已配置 ${aiConfigQ.data.apiKeyMasked}，留空保留）` : ''}
                      </label>
                      <input
                        type="password"
                        value={aiApiKey}
                        onChange={(e) => setAiApiKey(e.target.value)}
                        placeholder={aiConfigQ.data?.hasApiKey ? '留空则保留原 Key' : 'sk-...'}
                        className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] text-white/45 mb-1.5 block">模型名</label>
                        <input
                          value={aiCfgModel}
                          onChange={(e) => setAiCfgModel(e.target.value)}
                          placeholder="gpt-4o-mini"
                          className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-white/45 mb-1.5 block flex justify-between">
                          <span>创造性温度</span>
                          <span className="font-mono text-emerald-300">{aiCfgTemp.toFixed(1)}</span>
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={2}
                          step={0.1}
                          value={aiCfgTemp}
                          onChange={(e) => setAiCfgTemp(Number(e.target.value))}
                          className="w-full liquid-range mt-2"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={async () => {
                          try {
                            await saveAiConfig.mutateAsync({
                              aiBaseUrl,
                              aiModel: aiCfgModel,
                              aiTemperature: aiCfgTemp,
                              apiKey: aiApiKey || undefined, // 空串 → undefined → 保留旧值
                            });
                            show('AI 配置已保存');
                          } catch (err) {
                            show(apiError(err, '保存失败'));
                          }
                        }}
                        disabled={saveAiConfig.isPending}
                        className="h-9 px-4 rounded-full liquid-btn-primary text-[12px] font-bold disabled:opacity-60"
                      >
                        {saveAiConfig.isPending ? '保存中…' : '保存配置'}
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            const r = await testAi.mutateAsync();
                            show(`✓ 连通成功 · ${r.latencyMs}ms${r.reply ? ' · ' + r.reply : ''}`);
                          } catch (err) {
                            show(apiError(err, '连通失败'));
                          }
                        }}
                        disabled={testAi.isPending}
                        className="h-9 px-4 rounded-full liquid-btn-ghost text-[12px] font-semibold text-white/70 disabled:opacity-60"
                      >
                        {testAi.isPending ? '测试中…' : '测试连通性'}
                      </button>
                    </div>
                  </div>
                </GlassCard>
              ) : (
                <GlassCard className="p-5">
                  <SectionTitle icon={Cpu} title="AI 服务配置" />
                  <p className="text-[12px] text-white/45 mt-3 leading-relaxed">
                    AI 由系统管理员统一配置。如需启用，请联系管理员在设置页填入 API Base URL 与 Key。
                  </p>
                </GlassCard>
              )}

              <GlassCard className="p-5 space-y-4">
                <SectionTitle icon={Cpu} title="AI 辅助偏好" />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <Toggle checked={aiAutoSuggest} onChange={setAiAutoSuggest} label="智能辅助预判" desc="任务详情实时推送风险与资源建议" />
                  <Toggle checked={aiRisk} onChange={setAiRisk} label="风险自动扫描" desc="范围蔓延、时延等风险矩阵自动更新" />
                  <Toggle checked={aiDocLink} onChange={setAiDocLink} label="历史文档关联" desc="创建任务时自动匹配相似 PRD / 规范" />
                  <Toggle checked={aiVoice} onChange={setAiVoice} label="语音播报建议" desc="关键 AI 建议支持语音朗读" />
                </div>
              </GlassCard>
              {isSystemAdmin && (
                <GlassCard className="p-5 space-y-3">
                  <SectionTitle icon={Sparkles} title="AI 使用配额" />
                  {aiUsageQ.data ? (
                    <div className="space-y-2 text-[12px]">
                      <div className="flex justify-between text-white/50">
                        <span>近 30 天总 Token</span>
                        <span className="font-mono text-emerald-300">{aiUsageQ.data.totalTokens.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-white/35">
                        <span>输入 {aiUsageQ.data.promptTokens.toLocaleString()} / 输出 {aiUsageQ.data.completionTokens.toLocaleString()}</span>
                        <span>调用 {aiUsageQ.data.count} 次</span>
                      </div>
                      {/* 按日迷你柱图 */}
                      {aiUsageQ.data.byDay.length > 0 && (
                        <div className="flex items-end gap-[2px] h-12 mt-1">
                          {aiUsageQ.data.byDay.map((d) => {
                            const max = Math.max(...aiUsageQ.data!.byDay.map((x) => x.tokens), 1);
                            const pct = Math.max(4, Math.round((d.tokens / max) * 100));
                            return (
                              <div
                                key={d.date}
                                title={`${d.date}: ${d.tokens.toLocaleString()} tokens`}
                                className="flex-1 rounded-sm bg-emerald-400/40 hover:bg-emerald-400/60 transition-colors min-w-[2px]"
                                style={{ height: `${pct}%` }}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : aiUsageQ.isLoading ? (
                    <div className="text-[12px] text-white/35">加载中…</div>
                  ) : (
                    <div className="text-[12px] text-white/40">暂无数据（需要系统管理员权限查看）</div>
                  )}
                </GlassCard>
              )}
            </>
          )}

          {tab === 'notify' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <Toggle checked={desktopNotify} onChange={setDesktopNotify} label="桌面通知" desc="浏览器/系统级推送" soon />
                <Toggle checked={mailNotify} onChange={setMailNotify} label="邮件通知" desc="重要任务与评审结论邮件" />
                <Toggle checked={mention} onChange={(v) => { setMention(v); persistNotify({ notifyMention: v }); }} label="@ 提及" desc="被协作成员提及时即时通知（保存到账号）" />
                <Toggle checked={assignNotify} onChange={(v) => { setAssignNotify(v); persistNotify({ notifyAssign: v }); }} label="任务指派" desc="新任务指派给我时通知（保存到账号）" />
                <Toggle checked={taskDue} onChange={(v) => { setTaskDue(v); persistNotify({ notifyDeadline: v }); }} label="截止前提醒" desc="任务到期前 24h / 2h 提醒（保存到账号）" />
                <Toggle checked={watchNotify} onChange={(v) => { setWatchNotify(v); persistNotify({ notifyWatch: v }); }} label="关注动态" desc="我关注的任务有状态变更/评论时通知（保存到账号）" />
                <Toggle checked={weeklyReport} onChange={setWeeklyReport} label="周报摘要" desc="每周一汇总上周吞吐与风险" />
                <Toggle checked={quietHours} onChange={setQuietHours} label="免打扰时段" desc="22:00–08:00 仅保留紧急通知" />
                <Toggle checked={sound} onChange={setSound} label="提示音" desc="新消息与完成任务轻提示音" />
              </div>
              <GlassCard className="p-5 space-y-3">
                <SectionTitle icon={Mail} title="通知渠道" />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { ch: '站内信', ok: true, desc: '当前已启用（顶栏铃铛 + WebSocket 实时推送）' },
                    { ch: '企业微信', ok: false, desc: '尚未接入' },
                    { ch: 'Slack', ok: false, desc: '尚未接入' },
                  ].map((x) => (
                    <div key={x.ch} className={`p-3 rounded-xl border text-[12px] ${x.ok ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200' : 'bg-white/[0.02] border-white/[0.06] text-white/40'}`}>
                      <div className="font-semibold flex items-center gap-1.5">
                        {x.ch}
                        {x.ok && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />}
                      </div>
                      <div className="text-[10px] mt-1 opacity-80">{x.desc}</div>
                    </div>
                  ))}
                </div>
              </GlassCard>
            </>
          )}

          {tab === 'calendar' && (
            <>
              <GlassCard className="p-5 space-y-3">
                <SectionTitle icon={CalendarDays} title={`工作日历 · ${currentWorkspace?.name ?? '当前工作区'}`} />
                <p className="text-[11px] text-white/40 leading-relaxed">
                  标记为节假日的日期不计入工期：甘特图时长统计与拖拽平移将自动跳过周末与节假日。
                  {isSystemAdmin ? '你可维护工作区假期与全局假期（如法定节假日）。' : canManageHoliday ? '你可维护当前工作区的假期。' : '仅管理员/PM 可维护节假日。'}
                </p>
                {canManageHoliday && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      type="date"
                      value={holidayDate}
                      onChange={(e) => setHolidayDate(e.target.value)}
                      className="liquid-input px-3 py-2 rounded-xl text-[12px] text-white"
                    />
                    <input
                      value={holidayName}
                      onChange={(e) => setHolidayName(e.target.value)}
                      placeholder="名称（可选，如 春节）"
                      maxLength={60}
                      className="liquid-input px-3 py-2 rounded-xl text-[12px] text-white w-44"
                    />
                    {isSystemAdmin && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-white/60 cursor-pointer select-none">
                        <input type="checkbox" checked={holidayGlobal} onChange={(e) => setHolidayGlobal(e.target.checked)} className="accent-emerald-400" />
                        设为全局假期
                      </label>
                    )}
                    <button
                      onClick={addHoliday}
                      disabled={createHoliday.isPending || !holidayDate}
                      className="h-9 px-4 rounded-full liquid-btn-primary text-[12px] font-bold disabled:opacity-40"
                    >
                      {createHoliday.isPending ? '保存中…' : '添加节假日'}
                    </button>
                    <button
                      onClick={() => { setBulkText(''); setBulkOpen(true); }}
                      className="h-9 px-4 rounded-full liquid-btn-ghost text-[12px] text-white/60 hover:text-white"
                      title="每行一条：YYYY-MM-DD 名称（可空），同日期覆盖"
                    >
                      批量导入
                    </button>
                  </div>
                )}
              </GlassCard>
              <GlassCard className="p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-white">已标记 {holidaysQ.data?.length ?? 0} 天</span>
                  <span className="text-[10px] text-white/30">全局假期对所有工作区生效</span>
                </div>
                {holidaysQ.isLoading ? (
                  <div className="py-8 text-center text-[12px] text-white/35">加载中…</div>
                ) : (holidaysQ.data ?? []).length === 0 ? (
                  <div className="py-8 text-center text-[12px] text-white/35">暂无节假日标记</div>
                ) : (
                  <div className="divide-y divide-white/[0.05] max-h-[320px] overflow-y-auto">
                    {[...(holidaysQ.data ?? [])].sort((a, b) => b.date.localeCompare(a.date)).map((h) => {
                      const canDelete = h.workspaceId === null ? isSystemAdmin : canManageHoliday;
                      const d = new Date(`${h.date}T00:00:00`);
                      const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
                      return (
                        <div key={h.id} className="py-2.5 flex items-center gap-3">
                          <span className="text-[12px] font-mono text-white/75 w-28 shrink-0">{h.date}（周{week}）</span>
                          <span className="text-[12px] text-white/60 flex-1 truncate">{h.name || '节假日'}</span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] border shrink-0 ${h.workspaceId === null ? 'bg-sky-500/10 border-sky-400/25 text-sky-300' : 'bg-white/5 border-white/10 text-white/45'}`}>
                            {h.workspaceId === null ? '全局' : '工作区'}
                          </span>
                          {canDelete && (
                            <button
                              onClick={async () => {
                                try {
                                  await deleteHoliday.mutateAsync(h.id);
                                  show('已移除节假日标记');
                                } catch (err) {
                                  show(apiError(err, '删除失败'));
                                }
                              }}
                              disabled={deleteHoliday.isPending}
                              className="text-[11px] text-rose-300/70 hover:text-rose-300 shrink-0 disabled:opacity-40"
                            >
                              删除
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </GlassCard>
            </>
          )}

          {/* R2.0 收尾：节假日批量导入弹窗 */}
          <LiquidModal
            open={bulkOpen}
            onClose={() => setBulkOpen(false)}
            title="批量导入节假日"
            subtitle={`每行一条：YYYY-MM-DD 名称（名称可空）· ${holidayGlobal && isSystemAdmin ? '全局' : '当前工作区'}口径`}
            icon={<CalendarDays className="w-5 h-5" />}
            footer={
              <div className="flex justify-end gap-2">
                <button onClick={() => setBulkOpen(false)} className="h-10 px-4 rounded-full liquid-btn-ghost text-[12px] text-white/60">取消</button>
                <button onClick={bulkImport} className="h-10 px-4 rounded-full liquid-btn-primary text-[12px] font-bold">
                  导入
                </button>
              </div>
            }
          >
            <textarea
              rows={8}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'2026-01-01 元旦\n2026-02-16 春节\n2026-04-05 清明节'}
              className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white resize-none font-mono"
            />
            <p className="text-[10px] text-white/30 mt-1.5">
              单次最多 100 条；同日期已存在的标记会被覆盖；非法行自动忽略。
            </p>
          </LiquidModal>

          {tab === 'org' && (() => {
            // R2.1：组织架构树（parentId 失效或未设时按根处理）
            const depts = departmentsQ.data ?? [];
            const deptIds = new Set(depts.map((d) => d.id));
            const childrenMap = new Map<string | null, Department[]>();
            for (const d of depts) {
              const key = d.parentId && deptIds.has(d.parentId) ? d.parentId : null;
              const arr = childrenMap.get(key) ?? [];
              arr.push(d);
              childrenMap.set(key, arr);
            }
            const users = directoryQ.data ?? [];
            const filteredUsers = users.filter(
              (u) =>
                !deptMemberFilter.trim() ||
                u.name.toLowerCase().includes(deptMemberFilter.toLowerCase()) ||
                u.email.toLowerCase().includes(deptMemberFilter.toLowerCase()),
            );
            const renderDeptNode = (d: Department, depth: number): React.ReactNode => (
              <div key={d.id}>
                <div
                  className="py-2.5 flex items-center gap-2 flex-wrap"
                  style={{ paddingLeft: depth * 22 }}
                >
                  {depth > 0 && <span className="text-white/20 shrink-0">└</span>}
                  <Network className="w-3.5 h-3.5 text-emerald-300/70 shrink-0" />
                  <span className="text-[13px] font-bold text-white">{d.name}</span>
                  {d.leader && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] bg-amber-400/10 border border-amber-400/25 text-amber-300">
                      主管 · {d.leader.name}
                    </span>
                  )}
                  <span className="flex items-center -space-x-1.5">
                    {d.members.slice(0, 5).map((m) => (
                      <span
                        key={m.userId}
                        title={`${m.name}${m.isPrimary ? '（主属）' : ''}`}
                        className="w-5 h-5 rounded-full liquid-icon-well text-[9px] font-bold flex items-center justify-center ring-1 ring-black/40"
                      >
                        {m.avatar ?? m.name.slice(0, 2).toUpperCase()}
                      </span>
                    ))}
                  </span>
                  <span className="text-[10px] font-mono text-white/30">{d.memberCount} 人</span>
                  {d.costRate != null && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-400/10 border border-cyan-400/25 text-cyan-300">
                      {d.costRate} 元/工时
                    </span>
                  )}
                  <span className="flex items-center gap-1 ml-auto">
                    {isSystemAdmin && (
                      <>
                        <button
                          onClick={() => openEditDept(d.id, d.name, d.parentId, d.leader?.id ?? null, d.members.map((m) => m.userId), d.costRate ?? null)}
                          className="liquid-btn-ghost px-2 py-1 rounded-md text-[10px] text-white/55 hover:text-white"
                        >
                          编辑
                        </button>
                        <button
                          onClick={() => openCreateDept(d.id)}
                          className="liquid-btn-ghost px-2 py-1 rounded-md text-[10px] text-white/55 hover:text-white"
                        >
                          +子部门
                        </button>
                        <button
                          onClick={() => setPendingArchiveDept({ id: d.id, name: d.name })}
                          className="liquid-btn-ghost px-2 py-1 rounded-md text-[10px] text-rose-300/70 hover:text-rose-300"
                        >
                          归档
                        </button>
                      </>
                    )}
                  </span>
                </div>
                {(childrenMap.get(d.id) ?? []).map((child) => renderDeptNode(child, depth + 1))}
              </div>
            );
            const roots = childrenMap.get(null) ?? [];
            return (
              <>
                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <SectionTitle icon={Network} title="组织架构" />
                    {isSystemAdmin && (
                      <button
                        onClick={() => openCreateDept('')}
                        className="h-9 px-4 rounded-full liquid-btn-primary text-[12px] font-bold shrink-0"
                      >
                        + 新建部门
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-white/40 leading-relaxed">
                    部门为组织级配置，用于成员检索、负责人选择器分组与工时可见范围。
                    {isSystemAdmin ? '你可维护部门树、指派部门主管与成员。' : '如需调整请联系系统管理员。'}
                    部门主管可查看本部门成员的工时明细。
                  </p>
                </GlassCard>
                <GlassCard className="p-5">
                  {departmentsQ.isLoading ? (
                    <div className="py-8 text-center text-[12px] text-white/35">加载中…</div>
                  ) : roots.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-white/35">
                      尚未建立部门架构
                      {isSystemAdmin && (
                        <div className="mt-2">
                          <button onClick={() => openCreateDept('')} className="text-emerald-300 hover:underline">
                            创建第一个部门
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.05]">{roots.map((r) => renderDeptNode(r, 0))}</div>
                  )}
                </GlassCard>

                {/* R3.1：高管授权（system_admin）—— 授予/撤销领导驾驶舱访问权 */}
                {isSystemAdmin && (
                  <GlassCard className="p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <Crown className="w-4 h-4 text-amber-300" />
                      <span className="text-[14px] font-bold text-white">高管授权</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/10 border border-amber-400/25 text-amber-300">领导驾驶舱</span>
                    </div>
                    <p className="text-[11px] text-white/40 leading-relaxed">
                      高管可查看全局只读驾驶舱（经营 / 资源 / 交付三张盘）。授予后对方刷新页面即见「领导驾驶舱」导航。
                    </p>
                    <div className="divide-y divide-white/[0.05] max-h-64 overflow-y-auto rounded-xl border border-white/[0.07]">
                      {directoryQ.isLoading ? (
                        <div className="py-6 text-center text-[11px] text-white/35">加载用户目录…</div>
                      ) : users.length === 0 ? (
                        <div className="py-6 text-center text-[11px] text-white/35">暂无用户</div>
                      ) : (
                        users.map((u) => {
                          const isExec = u.role === 'executive';
                          const isAdmin = u.role === 'system_admin';
                          return (
                            <div key={u.id} className="flex items-center gap-2.5 px-3 py-2">
                              <span className="w-7 h-7 rounded-full liquid-icon-well text-[10px] font-bold flex items-center justify-center shrink-0">
                                {u.avatar ?? u.name.slice(0, 2).toUpperCase()}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-[12px] font-semibold text-white truncate">{u.name}</div>
                                <div className="text-[10px] text-white/30 truncate">{u.email}</div>
                              </div>
                              {isAdmin ? (
                                <span className="text-[10px] px-2 py-0.5 rounded bg-violet-400/15 text-violet-300 shrink-0">系统管理员</span>
                              ) : (
                                <>
                                  {isExec && (
                                    <span className="text-[10px] px-2 py-0.5 rounded bg-amber-400/15 text-amber-300 shrink-0">高管</span>
                                  )}
                                  <button
                                    onClick={() => {
                                      setRoleMut.mutate(
                                        { id: u.id, role: isExec ? '成员' : 'executive' },
                                        {
                                          onSuccess: (user) =>
                                            show(isExec ? `已撤销 ${user.name} 的高管权限` : `已授予 ${user.name} 高管权限`),
                                          onError: (err) => show(apiError(err, '操作失败')),
                                        },
                                      );
                                    }}
                                    disabled={setRoleMut.isPending}
                                    className={`liquid-btn-ghost px-3 py-1 rounded-full text-[11px] shrink-0 disabled:opacity-50 ${
                                      isExec ? 'text-rose-300/80 hover:text-rose-300' : 'text-emerald-300 hover:text-emerald-200'
                                    }`}
                                  >
                                    {isExec ? '撤销高管' : '授予高管'}
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </GlassCard>
                )}

                {/* 部门编辑/新建弹窗（system_admin） */}
                <LiquidModal
                  open={deptFormOpen}
                  onClose={() => setDeptFormOpen(false)}
                  title={editingDeptId ? '编辑部门' : '新建部门'}
                  subtitle="组织级配置，保存后全员可见"
                  icon={<Network className="w-5 h-5" />}
                  widthClass="max-w-lg"
                  footer={
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setDeptFormOpen(false)} className="h-10 px-4 rounded-full liquid-btn-ghost text-[12px] text-white/60">取消</button>
                      <button
                        onClick={saveDept}
                        disabled={createDeptMut.isPending || updateDeptMut.isPending || !deptForm.name.trim()}
                        className="h-10 px-4 rounded-full liquid-btn-primary text-[12px] font-bold disabled:opacity-40"
                      >
                        {createDeptMut.isPending || updateDeptMut.isPending ? '保存中…' : '保存'}
                      </button>
                    </div>
                  }
                >
                  <div className="space-y-3">
                    <input
                      autoFocus
                      value={deptForm.name}
                      onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                      placeholder="部门名称（如 研发部）"
                      maxLength={60}
                      className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-[11px] text-white/40 mb-1">上级部门</div>
                        <LiquidSelect
                          value={deptForm.parentId}
                          onChange={(v) => setDeptForm({ ...deptForm, parentId: v })}
                          options={[
                            { value: '', label: '无（顶级部门）' },
                            ...depts
                              .filter((d) => d.id !== editingDeptId)
                              .map((d) => ({ value: d.id, label: d.name })),
                          ]}
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-white/40 mb-1">部门主管</div>
                        <LiquidSelect
                          value={deptForm.leaderId}
                          onChange={(v) => setDeptForm({ ...deptForm, leaderId: v })}
                          options={[
                            { value: '', label: '未设置' },
                            ...users.map((u) => ({ value: u.id, label: `${u.name}（${u.email}）` })),
                          ]}
                        />
                      </div>
                    </div>
                    {/* R3.2：人力成本单价（元/工时，部门均值口径）—— 人力成本 = 工时 × 该单价 */}
                    <div>
                      <div className="text-[11px] text-white/40 mb-1">人力成本单价（元/工时，可选）</div>
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        value={deptForm.costRate}
                        onChange={(e) => setDeptForm({ ...deptForm, costRate: e.target.value })}
                        placeholder="如 150（留空 = 该部门工时不计成本）"
                        className="liquid-input w-full px-3.5 py-2.5 rounded-xl text-[12px] text-white"
                      />
                      <p className="text-[10px] text-white/30 mt-1.5">按成员主属部门取单价；用于项目人力成本与驾驶舱交付盘。</p>
                    </div>
                    {isSystemAdmin && (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[11px] text-white/40">部门成员（勾选归属）</span>
                          <input
                            value={deptMemberFilter}
                            onChange={(e) => setDeptMemberFilter(e.target.value)}
                            placeholder="搜索姓名/邮箱"
                            className="liquid-pill w-36 px-2.5 py-1 text-[11px] text-white placeholder:text-white/25 bg-transparent outline-none"
                          />
                        </div>
                        <div className="max-h-52 overflow-y-auto rounded-xl border border-white/[0.07] divide-y divide-white/[0.04]">
                          {directoryQ.isLoading ? (
                            <div className="py-6 text-center text-[11px] text-white/35">加载用户目录…</div>
                          ) : filteredUsers.length === 0 ? (
                            <div className="py-6 text-center text-[11px] text-white/35">无匹配用户</div>
                          ) : (
                            filteredUsers.map((u) => {
                              const checked = deptForm.memberIds.includes(u.id);
                              return (
                                <label key={u.id} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-white/[0.03]">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setDeptForm((f) => ({
                                        ...f,
                                        memberIds: checked ? f.memberIds.filter((x) => x !== u.id) : [...f.memberIds, u.id],
                                      }))
                                    }
                                    className="accent-emerald-400 shrink-0"
                                  />
                                  <span className="text-[12px] text-white/80">{u.name}</span>
                                  <span className="text-[10px] text-white/30 truncate">{u.email}</span>
                                  {u.departments.length > 0 && (
                                    <span className="ml-auto text-[10px] text-white/25 shrink-0">
                                      {u.departments.map((d) => d.name).join('/')}
                                    </span>
                                  )}
                                </label>
                              );
                            })
                          )}
                        </div>
                        <div className="text-[10px] text-white/30 mt-1">已选 {deptForm.memberIds.length} 人</div>
                      </div>
                    )}
                  </div>
                </LiquidModal>

                {/* 归档部门二次确认 */}
                <ConfirmDialog
                  open={!!pendingArchiveDept}
                  onClose={() => setPendingArchiveDept(null)}
                  onConfirm={async () => {
                    const target = pendingArchiveDept;
                    setPendingArchiveDept(null);
                    if (!target) return;
                    try {
                      await deleteDeptMut.mutateAsync(target.id);
                      show(`部门「${target.name}」已归档（成员归属保留）`);
                    } catch (err) {
                      show(apiError(err, '归档失败'));
                    }
                  }}
                  variant="danger"
                  title="归档这个部门？"
                  description={pendingArchiveDept ? `「${pendingArchiveDept.name}」将从组织架构中隐藏（软删除），成员归属记录保留，可联系管理员恢复数据。` : ''}
                  confirmText="归档"
                />
              </>
            );
          })()}

          {tab === 'account' && (
            <GlassCard className="p-5 space-y-4">
              <SectionTitle icon={User} title="账号资料" />
              <div className="flex items-center gap-4 pb-2">
                <div className="w-16 h-16 rounded-2xl liquid-icon-well flex items-center justify-center text-[18px] font-bold text-white overflow-hidden shrink-0">
                  {avatarPreview ? (
                    <img src={avatarPreview} alt="头像" className="w-full h-full object-cover" />
                  ) : user?.avatar && user.avatar.startsWith('avatars/') ? (
                    <img src={`/api/auth/avatar/${user.avatar.split('/').pop()}`} alt="头像" className="w-full h-full object-cover" />
                  ) : (
                    (user?.name ?? 'U').slice(0, 2).toUpperCase()
                  )}
                </div>
                <div className="space-y-1">
                  <label className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full liquid-btn-ghost text-[11px] text-white/70 cursor-pointer">
                    <Camera className="w-3.5 h-3.5" /> 更换头像
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={uploadAvatar} />
                  </label>
                  <p className="text-[10px] text-white/30">支持 PNG / JPEG / WebP / GIF，最大 2MB</p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-white/45 mb-1.5 block">显示名称</label>
                  <input className={field} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                </div>
                <div>
                  <label className="text-[11px] text-white/45 mb-1.5 block">职位</label>
                  <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div>
                  <label className="text-[11px] text-white/45 mb-1.5 block">邮箱</label>
                  <input className={field} value={email} disabled />
                  <p className="text-[10px] text-white/30 mt-1">邮箱为登录账号，不可修改</p>
                </div>
                <div>
                  <label className="text-[11px] text-white/45 mb-1.5 flex items-center gap-1.5">
                    时区
                    <SoonTag />
                  </label>
                  <LiquidSelect
                    value={timezone}
                    onChange={setTimezone}
                    options={[
                      { value: 'Asia/Shanghai', label: 'Asia/Shanghai (UTC+8)' },
                      { value: 'America/Los_Angeles', label: 'America/Los_Angeles' },
                      { value: 'Europe/London', label: 'Europe/London' },
                    ]}
                  />
                  <p className="text-[10px] text-white/30 mt-1">时区偏好已记录，将用于未来的日程/截止时间本地化展示</p>
                </div>
                <div>
                  <label className="text-[11px] text-white/45 mb-1.5 flex items-center gap-1.5">
                    界面语言
                    <SoonTag />
                  </label>
                  <LiquidSelect
                    value={language}
                    onChange={setLanguage}
                    options={[
                      { value: 'zh-CN', label: '简体中文' },
                      { value: 'zh-TW', label: '繁體中文' },
                      { value: 'en-US', label: 'English' },
                    ]}
                  />
                  <p className="text-[10px] text-white/30 mt-1">多语言界面正在开发中，当前显示简体中文</p>
                </div>
              </div>
              <button
                onClick={saveAccount}
                disabled={savingProfile}
                className="h-10 px-5 rounded-full liquid-btn-primary text-[12px] font-bold disabled:opacity-50"
              >
                {savingProfile ? '保存中…' : '更新资料'}
              </button>
            </GlassCard>
          )}

          {tab === 'privacy' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <Toggle checked={twoFA} onChange={setTwoFA} label="两步验证 (2FA)" desc="登录时需验证器动态码" soon />
                <Toggle checked={sessionAlert} onChange={setSessionAlert} label="异地登录提醒" desc="新设备/新地区登录即时通知" />
                <Toggle checked={analyticsShare} onChange={setAnalyticsShare} label="匿名使用分析" desc="帮助改进产品体验，不含隐私内容" />
                <Toggle checked={publicProfile} onChange={setPublicProfile} label="公开个人主页" desc="工作区内其他成员可查看完整资料" />
              </div>
              <GlassCard className="p-5 space-y-3">
                <SectionTitle icon={Lock} title="会话与安全" />
                <p className="text-[11px] text-white/40 leading-relaxed">
                  当前登录状态由 JWT 管理（有效期 7 天）。如需在其他设备退出，请点击左下角头像 → 退出登录。
                </p>
              </GlassCard>
            </>
          )}

          {tab === 'audit' && (
            <GlassCard className="p-5 space-y-3">
              <SectionTitle icon={ScrollText} title="操作审计日志" />
              <AuditLogPanel />
            </GlassCard>
          )}
          {tab === 'system' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <Toggle checked={autoSave} onChange={setAutoSave} label="自动保存草稿" desc="编辑任务/文档时本地自动存档" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <GlassCard className="p-4 space-y-1">
                  <div className="text-[11px] text-white/40 flex items-center gap-1.5"><Database className="w-3.5 h-3.5" /> 本地缓存</div>
                  <div className="text-[18px] font-bold text-white font-mono">{realCacheSize}</div>
                  <button onClick={() => { qc.clear(); show('本地数据缓存已清除，页面将重新加载数据'); }} className="text-[11px] text-emerald-300 hover:underline pt-1">清理缓存</button>
                </GlassCard>
                <GlassCard className="p-4 space-y-1">
                  <div className="text-[11px] text-white/40 flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5" /> 数据同步</div>
                  <div className="text-[18px] font-bold text-white">实时</div>
                  <button onClick={() => { qc.invalidateQueries(); show('已触发全量重新拉取'); }} className="text-[11px] text-emerald-300 hover:underline pt-1">立即同步</button>
                </GlassCard>
                <GlassCard className="p-4 space-y-1">
                  <div className="text-[11px] text-white/40 flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> 数据导出</div>
                  <div className="text-[18px] font-bold text-white">{allTasks.length} 条任务</div>
                  <button onClick={() => { exportCSV(); show(`已导出 ${allTasks.length} 条任务为 CSV`); }} disabled={allTasks.length === 0} className="text-[11px] text-emerald-300 hover:underline pt-1 disabled:opacity-40">导出任务 CSV</button>
                </GlassCard>
              </div>
              <GlassCard className="p-5 space-y-3">
                <SectionTitle icon={Keyboard} title="快捷键" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                  {[
                    ['⌘ K / Ctrl+K', '打开命令面板（跳转/操作一键直达）'],
                    ['N', '新建任务'],
                    ['/', '聚焦搜索框'],
                    ['Esc', '关闭弹窗 / 命令面板'],
                    ['?', '打开命令面板（备选）'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between p-2.5 rounded-xl bg-black/25 border border-white/[0.05]">
                      <span className="text-white/55">{v}</span>
                      <kbd className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 font-mono text-[10px] text-white/70">{k}</kbd>
                    </div>
                  ))}
                </div>
              </GlassCard>
              <GlassCard className="p-5 space-y-3 border border-rose-400/20">
                <SectionTitle icon={Trash2} title="危险操作" />
                <p className="text-[11px] text-white/40">清除本地登录态与缓存并退出登录。云端数据不受影响。</p>
                <button
                  onClick={() => setPendingClearCache(true)}
                  className="h-10 px-4 rounded-full bg-rose-500/15 border border-rose-400/30 text-rose-300 text-[12px] font-semibold"
                >
                  清除本地数据并退出
                </button>
              </GlassCard>
            </>
          )}
          </ViewTransition>
        </div>
      </div>

      {/* P9-UX2：清除本地数据二次确认 */}
      <ConfirmDialog
        open={pendingClearCache}
        onClose={() => setPendingClearCache(false)}
        onConfirm={() => { localStorage.clear(); logout(); }}
        variant="danger"
        title="清除本地数据并退出？"
        description="将清除浏览器本地缓存与登录态并退出登录。云端数据不受影响，重新登录即可恢复。"
        confirmText="确认清除"
      />
    </div>
  );
};

function SectionTitle({ icon: Icon, title }: { icon: React.ElementType; title: string }) {
  return (
    <h3 className="text-[13px] font-bold text-white flex items-center gap-2 pb-2 border-b border-white/[0.06]">
      <Icon className="w-4 h-4 text-emerald-300" />
      {title}
    </h3>
  );
}

/** P8："即将推出"小标签，用于标注尚未真正生效的设置项，避免用户误以为按钮坏了 */
function SoonTag() {
  return (
    <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-400/10 text-amber-300 border border-amber-400/25 leading-none">
      即将推出
    </span>
  );
}
