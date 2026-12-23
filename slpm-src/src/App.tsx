import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  Layers, CheckSquare, LayoutDashboard, FileText, Calendar, Users, BarChart3,
  BookOpen, Settings, Plus, Command as CommandIcon, Bell, Timer, Crown,
  FileBarChart2,
  Globe2,
} from 'lucide-react';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { TaskManagementPage } from '@/pages/TaskManagementPage';
import { ProjectOverviewPage } from '@/pages/ProjectOverviewPage';
import { FileDocumentsPage } from '@/pages/FileDocumentsPage';
import { ScheduleManagementPage } from '@/pages/ScheduleManagementPage';
import { TeamCollaborationPage } from '@/pages/TeamCollaborationPage';
import { AIAnalyticsPage } from '@/pages/AIAnalyticsPage';
import { KnowledgeBasePage } from '@/pages/KnowledgeBasePage';
import { SettingsCenterPage } from '@/pages/SettingsCenterPage';
import { ProductManagementPage } from '@/pages/ProductManagementPage';
import { TaskDetailPage } from '@/pages/TaskDetailPage';
import { TimeLogsPage } from '@/pages/TimeLogsPage';
import { ExecutiveDashboardPage } from '@/pages/ExecutiveDashboardPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { PortalPage } from '@/pages/PortalPage';
import { useAuth } from '@/context/AuthContext';
import { NewTaskModal } from '@/components/modals/NewTaskModal';
import { EditTaskModal } from '@/components/modals/EditTaskModal';
import { CommandPalette, CommandItem } from '@/components/ui/CommandPalette';
import { NavTab } from '@/types';
import { getRoleConfig } from '@/lib/roleConfig';
import { AppProvider, useApp } from '@/context/AppContext';
import { RouteTransition } from '@/components/ui/PageTransition';
import { RequireAuth } from '@/components/RequireAuth';
import { useReduceMotion } from '@/lib/reduceMotion';

// 路由路径 ↔ NavTab 映射
const TAB_ORDER: NavTab[] = [
  'product',
  'tasks',
  'overview',
  'timelogs',
  'files',
  'schedule',
  'collaboration',
  'analytics',
  'knowledge',
  'settings',
  'executive',
  'reports',
  'portal',
];

const PATH_TO_TAB: Record<string, NavTab> = {
  '/product': 'product',
  '/tasks': 'tasks',
  '/overview': 'overview',
  '/timelogs': 'timelogs',
  '/files': 'files',
  '/schedule': 'schedule',
  '/collaboration': 'collaboration',
  '/analytics': 'analytics',
  '/knowledge': 'knowledge',
  '/settings': 'settings',
  '/executive': 'executive',
  '/reports': 'reports',
  '/portal': 'portal',
};

function MainLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isNewTaskOpen, setIsNewTaskOpen, currentRole } = useApp();
  const { user } = useAuth();
  const prevTabIndex = useRef(0);
  const [direction, setDirection] = useState(1);
  // P8：全局命令面板 + 键盘快捷键
  const [paletteOpen, setPaletteOpen] = useState(false);

  // R3.1：executive（用户级角色）着陆领导驾驶舱；其余按工作区角色着陆
  const isExecutive = user?.role === 'executive';
  const roleCfg = getRoleConfig(currentRole);
  const landingPage = isExecutive ? ('executive' as NavTab) : roleCfg.landingPage;
  React.useEffect(() => {
    if (location.pathname === '/') {
      navigate(`/${landingPage}`, { replace: true });
    }
  }, [location.pathname, landingPage, navigate]);

  // 从 URL 推导当前 NavTab
  const activeTab = PATH_TO_TAB[location.pathname] ?? 'tasks';

  // 导航切换：保留原方向动画逻辑
  const handleTabChange = (tab: NavTab) => {
    const to = TAB_ORDER.indexOf(tab);
    setDirection(to >= prevTabIndex.current ? 1 : -1);
    prevTabIndex.current = to;
    navigate('/' + tab);
  };

  // P8：命令面板命令清单（导航 + 操作）
  const commands: CommandItem[] = useMemo(() => {
    const nav: CommandItem[] = [
      { id: 'nav-product', title: '产品管理', subtitle: '产品线 · 跨项目视图', icon: <Layers className="w-4 h-4" />, section: '导航', keywords: 'product 产品 线路', action: () => navigate('/product') },
      { id: 'nav-tasks', title: '任务管理', subtitle: '看板 · 筛选 · 批量', icon: <CheckSquare className="w-4 h-4" />, section: '导航', keywords: 'task 任务 看板', action: () => navigate('/tasks') },
      { id: 'nav-timelogs', title: '工时统计', subtitle: '登记 · 确认 · 导出', icon: <Timer className="w-4 h-4" />, section: '导航', keywords: 'timelog 工时 报工 统计', action: () => navigate('/timelogs') },
      { id: 'nav-overview', title: '项目总览', subtitle: '里程碑 · 健康度', icon: <LayoutDashboard className="w-4 h-4" />, section: '导航', keywords: 'overview 总览 dashboard', action: () => navigate('/overview') },
      { id: 'nav-schedule', title: '日程管理', subtitle: '日历 · 会议 · 冲突预警', icon: <Calendar className="w-4 h-4" />, section: '导航', keywords: 'schedule 日程 calendar 日历', action: () => navigate('/schedule') },
      { id: 'nav-files', title: '文件归档', subtitle: '上传 · 预览 · 版本', icon: <FileText className="w-4 h-4" />, section: '导航', keywords: 'file 文档 files upload', action: () => navigate('/files') },
      { id: 'nav-team', title: '团队协作', subtitle: '成员 · 负荷 · 在线状态', icon: <Users className="w-4 h-4" />, section: '导航', keywords: 'team 团队 成员 collaboration', action: () => navigate('/collaboration') },
      { id: 'nav-analytics', title: '智能分析', subtitle: 'AI 效能推演', icon: <BarChart3 className="w-4 h-4" />, section: '导航', keywords: 'analytics 分析 ai', action: () => navigate('/analytics') },
      { id: 'nav-knowledge', title: '知识库', subtitle: 'SOP · 最佳实践', icon: <BookOpen className="w-4 h-4" />, section: '导航', keywords: 'knowledge 知识库 文档 wiki', action: () => navigate('/knowledge') },
      { id: 'nav-settings', title: '设置中心', subtitle: '主题 · 通知 · 偏好', icon: <Settings className="w-4 h-4" />, section: '导航', keywords: 'settings 设置 preference', action: () => navigate('/settings') },
      ...(user?.role === 'executive' || user?.role === 'system_admin'
        ? [{ id: 'nav-executive', title: '领导驾驶舱', subtitle: '经营 · 资源 · 交付三张盘', icon: <Crown className="w-4 h-4" />, section: '导航' as const, keywords: 'executive 驾驶舱 领导 dashboard 经营', action: () => navigate('/executive') }]
        : []),
      // R3.3：报表中心（高管/超管全局；项目 PM/Admin 本项目，入口见侧栏）
      ...(user?.role === 'executive' || user?.role === 'system_admin' || currentRole === 'admin' || currentRole === 'pm'
        ? [{ id: 'nav-reports', title: '报表中心', subtitle: '周报 · 月报 · 工时三维透视 · 导出', icon: <FileBarChart2 className="w-4 h-4" />, section: '导航' as const, keywords: 'reports 报表 周报 月报 工时 透视 export', action: () => navigate('/reports') }]
        : []),
      // R3.4：客户门户（分享链接 + 验收单 + 交付物开放；pm/admin/高管/超管）
      ...(user?.role === 'executive' || user?.role === 'system_admin' || currentRole === 'admin' || currentRole === 'pm'
        ? [{ id: 'nav-portal', title: '客户门户', subtitle: '分享链接 · 验收单 · 交付物开放', icon: <Globe2 className="w-4 h-4" />, section: '导航' as const, keywords: 'portal 门户 客户 分享 验收 link', action: () => navigate('/portal') }]
        : []),
    ];
    const actions: CommandItem[] = [
      { id: 'act-new-task', title: '新建任务', subtitle: '创建一个新任务', icon: <Plus className="w-4 h-4" />, section: '操作', keywords: 'new task create 新建 创建', shortcut: 'N', action: () => setIsNewTaskOpen(true) },
      { id: 'act-schedule', title: '预约日程', subtitle: '新建一个会议/日程', icon: <Calendar className="w-4 h-4" />, section: '操作', keywords: 'schedule event 日程 会议', action: () => navigate('/schedule') },
      { id: 'act-upload', title: '上传文档', subtitle: '归档一个新文件', icon: <FileText className="w-4 h-4" />, section: '操作', keywords: 'upload file 文档 上传', action: () => navigate('/files') },
    ];
    return [...nav, ...actions];
  }, [navigate, setIsNewTaskOpen, currentRole, user?.role]);

  // P8：全局键盘快捷键（⌘K 命令面板 / N 新建任务 / Esc）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // ⌘K / Ctrl+K → 命令面板
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      // 在输入框/文本域里不触发单字符快捷键，避免干扰打字
      const target = e.target as HTMLElement;
      const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) || target?.isContentEditable;
      if (isTyping || mod || e.altKey) return;
      // N → 新建任务
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setIsNewTaskOpen(true);
      }
      // ? → 打开命令面板（便于无 Ctrl 键的设备）
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setIsNewTaskOpen]);

  // routeKey 用当前 tab，驱动 RouteTransition 切换动画
  const routeKey = activeTab;

  const getPageTitle = (tab: NavTab) => {
    switch (tab) {
      case 'product':
        return { title: '产品管理', subtitle: '产品线聚合 · 跨项目需求与版本进度' };
      case 'tasks':
        return { title: '任务管理', subtitle: '高效规划 · 智能协同 · 结果驱动' };
      case 'overview':
        return { title: '项目总览', subtitle: '全景里程碑 · 研发健康度与进度跟进' };
      case 'timelogs':
        return { title: '工时统计', subtitle: '登记 · 月度确认 · 预估偏差 · 导出' };
      case 'files':
        return { title: '文件归档', subtitle: '归档沉淀 · 多维搜索与历史版本可溯' };
      case 'schedule':
        return { title: '日程管理', subtitle: '智能日历 · 会议排期与冲突预警' };
      case 'collaboration':
        return { title: '团队协作', subtitle: '实时矩阵 · 成员负载与任务指派' };
      case 'analytics':
        return { title: '智能分析', subtitle: 'AI 效能推演 · 链路瓶颈与风险评估' };
      case 'knowledge':
        return { title: '知识库', subtitle: '沉淀最佳实践 · 团队 SOP 规格标准' };
      case 'settings':
        return { title: '设置中心', subtitle: '自定义液态玻璃视觉与协同偏好' };
      case 'executive':
        return { title: '领导驾驶舱', subtitle: '经营 · 资源 · 交付三张盘 · 全局只读' };
      case 'reports':
        return { title: '报表中心', subtitle: '周报 · 月报 · 工时三维透视 · 一键导出 xlsx/pdf' };
      case 'portal':
        return { title: '客户门户', subtitle: '分享链接 · 阶段交付物开放 · 验收在线确认' };
    }
  };

  const pageInfo = getPageTitle(activeTab);

  return (
    <div className="w-full h-screen liquid-shell text-white overflow-hidden font-sans">
      <div className="app-frame relative z-10">
        <Sidebar activeTab={activeTab} onTabChange={handleTabChange} />

        <div className="main-stack min-h-0">
          <TopBar title={pageInfo.title} subtitle={pageInfo.subtitle} titleKey={activeTab} />

          <main className="flex-1 min-h-0 overflow-hidden relative">
            {/* 页面切换遮罩光效 */}
            <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
              <div className="absolute -top-20 left-1/3 w-72 h-72 bg-emerald-500/5 blur-[100px] rounded-full" />
            </div>

            <RouteTransition
              routeKey={routeKey}
              direction={direction}
              className="relative z-10 w-full h-full overflow-y-auto overflow-x-hidden"
            >
              <Routes location={location}>
                <Route path="/product" element={<ProductManagementPage />} />
                <Route path="/tasks" element={<TaskManagementPage />} />
                <Route path="/tasks/:id" element={<TaskDetailPage />} />
                <Route path="/overview" element={<ProjectOverviewPage />} />
                <Route path="/timelogs" element={<TimeLogsPage />} />
                <Route path="/files" element={<FileDocumentsPage />} />
                <Route path="/schedule" element={<ScheduleManagementPage />} />
                <Route path="/collaboration" element={<TeamCollaborationPage />} />
                <Route path="/analytics" element={<AIAnalyticsPage />} />
                <Route path="/knowledge" element={<KnowledgeBasePage />} />
                <Route path="/settings" element={<SettingsCenterPage />} />
                <Route path="/executive" element={<ExecutiveDashboardPage />} />
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/portal" element={<PortalPage />} />
                <Route path="*" element={<Navigate to="/tasks" replace />} />
              </Routes>
            </RouteTransition>
          </main>
        </div>
      </div>

      <NewTaskModal isOpen={isNewTaskOpen} onClose={() => setIsNewTaskOpen(false)} />
      <EditTaskModal />
      {/* P8：全局命令面板（⌘K / Ctrl+K） */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
    </div>
  );
}

// 应用外壳：Provider 层 + 路由守卫
function AuthedApp() {
  return (
    <RequireAuth>
      <MainLayout />
    </RequireAuth>
  );
}

export default function App() {
  // Bug#2 修复：设置中心「减弱动效」真实生效 —— 弹簧/布局动画即时化（CSS 过渡由 index.css 降级）
  const reduceMotion = useReduceMotion();
  return (
    <MotionConfig reducedMotion={reduceMotion ? 'always' : 'never'}>
      <AppProvider>
        <AuthedApp />
      </AppProvider>
    </MotionConfig>
  );
}
