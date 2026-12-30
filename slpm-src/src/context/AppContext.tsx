import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Product, TaskItem, UserSettings, WorkspaceMembership, WsRole } from '@/types';
import { useAuth } from './AuthContext';
import { api, productStore, workspaceStore } from '@/lib/api';
import { useProducts } from '@/lib/queries';

type AccentColor = 'emerald' | 'cyan' | 'purple';
type GlassBlur = 'standard' | 'ultra' | 'max';
// P12：色彩模式（深色 / 亮色）
export type ColorMode = 'dark' | 'light';

// 亮色模式写 localStorage + index.html 内联脚本提前读，
// 避免"亮色用户刷新 → 先闪黑屏再变亮"的 FOUC
export const COLOR_MODE_KEY = 'slpm.colorMode';

// 与后端 schema.prisma / settings.routes.ts 默认值保持一致
const DEFAULT_SETTINGS: UserSettings = {
  accentColor: 'emerald',
  glassBlur: 'ultra',
  colorMode: 'dark',
  enableConfetti: true,
  notifyMention: true,
  notifyAssign: true,
  notifyDeadline: true,
  notifyWatch: true,
};

// 玻璃模糊强度 → CSS 变量 --blur-liquid 的像素值
const BLUR_PX: Record<GlassBlur, string> = {
  standard: '24px',
  ultra: '40px',
  max: '56px',
};

/**
 * 把主题设置应用到 documentElement。
 * 提取为纯函数，便于在 AppProvider 启动与设置变更时统一调用，
 * 解决"状态恢复但 UI 未变"的问题。
 */
function applyThemeToDOM(s: { accentColor: AccentColor; glassBlur: GlassBlur; colorMode: ColorMode }) {
  const root = document.documentElement;
  root.dataset.accent = s.accentColor;
  root.dataset.blur = s.glassBlur;
  root.dataset.theme = s.colorMode;
  root.style.setProperty('--blur-liquid', BLUR_PX[s.glassBlur]);
  try {
    localStorage.setItem(COLOR_MODE_KEY, s.colorMode);
  } catch {
    /* 隐私模式等场景下不可写，忽略即可（仅影响刷新防闪烁） */
  }
}

/**
 * AppContext —— 全局 UI 状态（弹窗、主题、工作区、文件）。
 *
 * 说明：任务的持久化数据已迁移到后端 + TanStack Query（见 src/lib/queries.ts），
 *   不再放在 Context。selectedTask / editingTask 作为 UI 选区状态保留在此处，
 *   供任务管理页、智能详情面板、编辑弹窗共享。
 *
 * 主题三件套（accentColor / glassBlur / enableConfetti）持久化到后端 UserSettings；
 *   登录/恢复会话时从 user.settings 初始化，变更时乐观更新 + PUT /settings 落库，
 *   并通过 applyThemeToDOM 实时同步到 DOM。
 */
interface AppContextType {
  // 任务 UI 选区（数据来自 TanStack Query，这里只存当前选中）
  selectedTask: TaskItem | null;
  setSelectedTask: (task: TaskItem | null) => void;

  // 工作区（P1-2：真实持久化到后端）
  // workspaces：当前用户所属的工作区列表（含 role，来自 user.workspaces）
  // currentWorkspace：当前选中的工作区对象（id 写 localStorage，axios 拦截器读取注入 header）
  // currentRole：当前工作区的角色（admin/member），供 UI 按钮禁用
  workspaces: WorkspaceMembership[];
  currentWorkspace: WorkspaceMembership | null;
  currentRole: WsRole | null;
  setCurrentWorkspace: (id: string) => void;
  addWorkspace: (name: string) => Promise<WorkspaceMembership>;

  // P3：产品线（跨工作区聚合视图）
  // products：当前用户可访问的产品列表（来自 /products）
  // currentProduct：当前选中的产品（id 写 localStorage）
  products: Product[];
  currentProduct: Product | null;
  setCurrentProduct: (id: string) => void;

  // 主题（持久化到 UserSettings；updateSettings 负责落库）
  accentColor: AccentColor;
  glassBlur: GlassBlur;
  colorMode: ColorMode;
  enableConfetti: boolean;
  setAccentColor: (color: AccentColor) => void;
  setGlassBlur: (blur: GlassBlur) => void;
  setColorMode: (mode: ColorMode) => void;
  setEnableConfetti: (val: boolean) => void;
  // 一次性把当前三件套写入后端（设置页"保存全部"调用）
  updateSettings: () => Promise<void>;

  // 弹窗状态
  isNewTaskOpen: boolean;
  setIsNewTaskOpen: (val: boolean) => void;
  editingTask: TaskItem | null;
  setEditingTask: (task: TaskItem | null) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, refreshUser } = useAuth();
  const qc = useQueryClient();
  const userSettings = user?.settings ?? DEFAULT_SETTINGS;

  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);

  // P1-2：工作区真实化 —— 从 user.workspaces 派生
  const workspaces: WorkspaceMembership[] = user?.workspaces ?? [];
  // 追踪上一个登录用户，用于区分「真实登出」与「启动时 user 尚未恢复」
  const prevUserIdRef = useRef<string | null>(null);
  // currentWorkspaceId 存 localStorage（供 axios 拦截器读取注入 header）
  const [currentWorkspaceId, setCurrentWorkspaceId] = useState<string | null>(
    () => workspaceStore.get(),
  );

  // 当前选中的工作区对象（从 workspaces 列表里找 id 匹配的）
  const currentWorkspace: WorkspaceMembership | null = useMemo(() => {
    if (!currentWorkspaceId) return workspaces[0] ?? null;
    return workspaces.find((w) => w.id === currentWorkspaceId) ?? workspaces[0] ?? null;
  }, [workspaces, currentWorkspaceId]);

  // 当前工作区的角色（admin/member），供 UI 按钮禁用
  const currentRole: WsRole | null = currentWorkspace?.role ?? null;

  // P3：产品线 —— products 来自 /products（用户可访问的产品）
  const { data: productsData } = useProducts();
  const products: Product[] = productsData ?? [];
  const [currentProductId, setCurrentProductId] = useState<string | null>(() => productStore.get());
  // 当前选中的产品（localStorage 失效则默认第一个）
  const currentProduct: Product | null = useMemo(() => {
    if (!currentProductId) return products[0] ?? null;
    return products.find((p) => p.id === currentProductId) ?? products[0] ?? null;
  }, [products, currentProductId]);

  // 产品列表加载后，确保 localStorage 与实际选中同步
  useEffect(() => {
    if (!user) {
      productStore.clear();
      setCurrentProductId(null);
      return;
    }
    const stored = productStore.get();
    const valid = stored && products.some((p) => p.id === stored);
    if (!valid) {
      const first = products[0];
      if (first) {
        productStore.set(first.id);
        setCurrentProductId(first.id);
      }
    } else if (stored !== currentProductId) {
      setCurrentProductId(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, products.length]);

  // P3：切换产品 —— 写 localStorage（产品页按 productId 重新拉取）
  const setCurrentProduct = (id: string) => {
    productStore.set(id);
    setCurrentProductId(id);
  };

  // 用户登录/恢复会话带来 workspaces 时，确保 localStorage 与实际选中同步
  useEffect(() => {
    // 仅在「曾有用户 → 变为 null」的真实登出时清空选择；
    // 启动时 user 初始为 null，若此时清 store 会在 /auth/me 返回前
    // 抹掉持久化的工作区选择，导致刷新后总是回到第一个工作区。
    if (!user) {
      if (prevUserIdRef.current) {
        workspaceStore.clear();
        setCurrentWorkspaceId(null);
      }
      prevUserIdRef.current = null;
      return;
    }
    prevUserIdRef.current = user.id;
    // 若 localStorage 无 workspace 或存的 id 已不在用户工作区列表里，默认选第一个
    const stored = workspaceStore.get();
    const valid = stored && workspaces.some((w) => w.id === stored);
    if (!valid) {
      const first = workspaces[0];
      if (first) {
        workspaceStore.set(first.id);
        setCurrentWorkspaceId(first.id);
      }
    } else if (stored !== currentWorkspaceId) {
      setCurrentWorkspaceId(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, workspaces.length]);

  // Themes —— 初始值从已登录用户的 settings 读取（登录/恢复会话后即生效）；
  // colorMode 额外回退 localStorage（未登录/设置未返回时也能延续上次选择）
  const [accentColor, setAccentColor] = useState<AccentColor>(userSettings.accentColor);
  const [glassBlur, setGlassBlur] = useState<GlassBlur>(userSettings.glassBlur);
  const [colorMode, setColorMode] = useState<ColorMode>(() => {
    const stored = (() => {
      try {
        return localStorage.getItem(COLOR_MODE_KEY);
      } catch {
        return null;
      }
    })();
    return (stored === 'light' || stored === 'dark' ? stored : null) ?? userSettings.colorMode ?? 'dark';
  });
  const [enableConfetti, setEnableConfetti] = useState<boolean>(userSettings.enableConfetti);

  // 当用户切换（登录/登出/恢复会话带来新 settings）时，同步本地 state。
  // R1 修复（P12 遗留启动竞态）：/auth/me 未返回时 user 为空、userSettings 是默认深色，
  // 旧逻辑此时会用默认值覆盖「localStorage 已恢复的亮色选择」→ 刷新闪深色 + 本地存储被改写。
  // 现在：无真实 settings 时跳过同步，保住本地初始化值。
  useEffect(() => {
    const s = user?.settings;
    if (!s) return;
    setAccentColor(s.accentColor);
    setGlassBlur(s.glassBlur);
    setColorMode(s.colorMode ?? 'dark');
    setEnableConfetti(s.enableConfetti);
    // 仅依赖 user?.settings 的各字段，避免 user 引用变化导致重置本地编辑中的值
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.settings?.accentColor, user?.settings?.glassBlur, user?.settings?.colorMode, user?.settings?.enableConfetti]);

  // 主题变化时实时应用 DOM（含启动初次渲染）——刷新后状态恢复 UI 也跟着变
  useEffect(() => {
    applyThemeToDOM({ accentColor, glassBlur, colorMode });
  }, [accentColor, glassBlur, colorMode]);

  // Modals
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);

  // P1-2：切换工作区 —— 写 localStorage（axios 自动注入 header）+ 失效数据缓存
  const setCurrentWorkspace = (id: string) => {
    workspaceStore.set(id);
    setCurrentWorkspaceId(id);
    // 失效所有工作区相关数据，让切换后重新拉取
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['schedules'] });
    qc.invalidateQueries({ queryKey: ['comments'] });
    qc.invalidateQueries({ queryKey: ['activity'] });
    // P1-3：知识库文章同样按工作区隔离
    qc.invalidateQueries({ queryKey: ['articles'] });
    // Bug#5 修复（R3.1 回归发现）：以下查询同样按 X-Workspace-Id 隔离，
    // 切换工作区不失效会导致甘特图/回收站/工时/文件展示上一个工作区的数据：
    qc.invalidateQueries({ queryKey: ['tasks-deps'] }); // R1.4 甘特图
    qc.invalidateQueries({ queryKey: ['archived-tasks'] }); // 任务回收站
    qc.invalidateQueries({ queryKey: ['articles-trash'] }); // 知识库回收站
    qc.invalidateQueries({ queryKey: ['files'] }); // 文件归档
    qc.invalidateQueries({ queryKey: ['files-trash'] }); // 文件回收站
    qc.invalidateQueries({ queryKey: ['timelogs'] }); // 工时明细
    qc.invalidateQueries({ queryKey: ['timelog-summary'] }); // 工时统计
    qc.invalidateQueries({ queryKey: ['workspace-members'] }); // 协作页成员
    qc.invalidateQueries({ queryKey: ['workspace-online'] }); // 在线状态
  };

  // P1-2：新建工作区 —— 调后端 API，成功后切到新工作区并刷新用户数据
  const addWorkspace = async (name: string): Promise<WorkspaceMembership> => {
    const res = await api.post<{ workspace: WorkspaceMembership }>('/workspaces', { name });
    const ws = res.data.workspace;
    // 刷新 user.workspaces（让侧栏列表更新）
    await refreshUser();
    // SLPM-02：复用切换工作区的完整缓存失效逻辑。原手写只失效 ['tasks']，
    // 漏了甘特 ['tasks-deps'] 等，新建空工作区后甘特仍显示上一个工作区的任务。
    setCurrentWorkspace(ws.id);
    return ws;
  };

  // 把当前主题落库（设置页保存按钮调用；本地 state 已是最新，这里只负责持久化）
  const updateSettings = async () => {
    await api.put('/settings', { accentColor, glassBlur, colorMode, enableConfetti });
  };

  return (
    <AppContext.Provider
      value={{
        selectedTask,
        setSelectedTask,
        // P1-2：真实工作区
        workspaces,
        currentWorkspace,
        currentRole,
        setCurrentWorkspace,
        addWorkspace,
        // P3：产品线
        products,
        currentProduct,
        setCurrentProduct,
        accentColor,
        glassBlur,
        colorMode,
        enableConfetti,
        setAccentColor,
        setGlassBlur,
        setColorMode,
        setEnableConfetti,
        updateSettings,
        isNewTaskOpen,
        setIsNewTaskOpen,
        editingTask,
        setEditingTask,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
