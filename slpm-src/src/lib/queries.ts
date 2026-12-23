import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { TaskItem, TaskComment, TaskActivityEntry, WorkspaceMembership, WorkspaceMember, WorkspaceStage, ExecutiveDashboard, ContractInfo, PaymentNode, ProjectCostSummary, KnowledgeArticle, ArticleCategory, FileRecord, AppNotification, AiConfig, AiSuggestionResult, AiUsageSummary, WsRole, Product, ProductDetail, ProductVersion, ProductVersionStatus, ProductTaskItem, ProductMemberSummary, ProductStats, Tag, TagColor, TaskChecklistItem, AuditLog, TimeLog, TimeLogSummary, Holiday, Department, DirectoryUser, PeriodReport, HoursMatrix } from '@/types';

// ============ 任务 ============

const TASKS_KEY = ['tasks'] as const;

export function useTasks() {
  return useQuery({
    queryKey: TASKS_KEY,
    queryFn: async () => {
      const res = await api.get<{ tasks: TaskItem[] }>('/tasks');
      return res.data.tasks;
    },
  });
}

// P6-E1：单个任务详情（独立路由页用，含依赖关系）
export function useTask(id: string | undefined) {
  return useQuery({
    queryKey: ['task', id],
    queryFn: async () => {
      const res = await api.get<{ task: TaskItem }>(`/tasks/${id}`);
      return res.data.task;
    },
    enabled: !!id,
  });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Partial<TaskItem>) => {
      const res = await api.post<{ task: TaskItem }>('/tasks', input);
      return res.data.task;
    },
    onSuccess: (task) => {
      // 乐观：直接把新任务插入缓存头部
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) => [task, ...(old ?? [])]);
    },
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<TaskItem>) => {
      const res = await api.patch<{ task: TaskItem }>(`/tasks/${id}`, updates);
      return res.data.task;
    },
    onSuccess: (task) => {
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) =>
        (old ?? []).map((t) => (t.id === task.id ? task : t)),
      );
    },
  });
}

export function useCompleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.patch<{ task: TaskItem }>(`/tasks/${id}/complete`);
      return res.data.task;
    },
    onSuccess: (task) => {
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) =>
        (old ?? []).map((t) => (t.id === task.id ? task : t)),
      );
    },
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/tasks/${id}`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) => (old ?? []).filter((t) => t.id !== id));
    },
  });
}

// P10：归档/恢复任务（软删除）
export function useArchiveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const res = await api.patch<{ task: TaskItem }>(`/tasks/${id}/archive`, { archived });
      return res.data.task;
    },
    onSuccess: (task) => {
      // 归档后从主列表移除；恢复则插回
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) =>
        task.archived
          ? (old ?? []).filter((t) => t.id !== task.id)
          : [...(old ?? []).filter((t) => t.id !== task.id), task],
      );
      qc.invalidateQueries({ queryKey: ['archived-tasks'] });
    },
  });
}

// P10：回收站列表（仅已归档任务）
export function useArchivedTasks() {
  return useQuery({
    queryKey: ['archived-tasks'],
    queryFn: async () => {
      const res = await api.get<{ tasks: TaskItem[] }>('/tasks?archived=only');
      return res.data.tasks;
    },
  });
}

// R1.4：带依赖关系的任务列表（甘特关键路径计算用，独立缓存避免污染看板）
export function useTasksWithDeps() {
  return useQuery({
    queryKey: ['tasks-deps'],
    queryFn: async () => {
      const res = await api.get<{ tasks: TaskItem[] }>('/tasks?withDeps=true');
      return res.data.tasks;
    },
  });
}

// ==================== R2.0：任务关注（TaskWatcher） ====================

// 关注/取关（watched=true 关注；false 取关）。成功后同步看板缓存的任务 watchers。
export function useToggleWatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, watched }: { taskId: string; watched: boolean }) => {
      const res = await api.request<{ ok: boolean; watched: boolean; watchers: { id: string; name: string; avatar: string | null }[] }>({
        method: watched ? 'POST' : 'DELETE',
        url: `/tasks/${taskId}/watch`,
      });
      return res.data;
    },
    onSuccess: (data, vars) => {
      const watchers = data.watchers.map((user) => ({ user }));
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) =>
        (old ?? []).map((t) => (t.id === vars.taskId ? { ...t, watchers } : t)),
      );
      qc.setQueryData<TaskItem[]>(['tasks-deps'], (old) =>
        (old ?? []).map((t) => (t.id === vars.taskId ? { ...t, watchers } : t)),
      );
      qc.invalidateQueries({ queryKey: ['task', vars.taskId] });
    },
  });
}

// ============ 日程 ============

export interface ScheduleEvent {
  id: string;
  title: string;
  startTime: string; // ISO
  endTime: string; // ISO
  location: string | null;
  priority: '高' | '中' | '低';
  attendees: string[];
  status: '待开始' | '进行中' | '已结束';
  // P11-3：周期性日程（后端按月展开为虚拟场次，id 带 #日期后缀）
  recurrence?: 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly';
  ownerId: string;
  createdAt: string;
}

export function useSchedules(month: string) {
  // month: "YYYY-MM"
  return useQuery({
    queryKey: ['schedules', month],
    queryFn: async () => {
      const res = await api.get<{ schedules: ScheduleEvent[] }>('/schedules', {
        params: { month },
      });
      return res.data.schedules;
    },
    enabled: !!month,
  });
}

// 日程冲突条目（P4-2：与既有日程时间重叠）
export interface ScheduleConflict {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
}

export function useCreateSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<ScheduleEvent, 'id' | 'ownerId' | 'createdAt'>) => {
      const res = await api.post<{ schedule: ScheduleEvent; conflicts?: ScheduleConflict[] }>('/schedules', input);
      return res.data; // { schedule, conflicts }
    },
    onSuccess: () => {
      // 刷新所有月份缓存（日程可能跨月）
      qc.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
}

export function useUpdateSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<ScheduleEvent>) => {
      const res = await api.put<{ schedule: ScheduleEvent; conflicts?: ScheduleConflict[] }>(`/schedules/${id}`, updates);
      return res.data; // { schedule, conflicts }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
}

export function useDeleteSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/schedules/${id}`);
      return id;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
}

// ============ 任务评论 / 活动流（P1-1） ============

// 评论列表（按时间正序）
export function useComments(taskId: string | undefined) {
  return useQuery({
    queryKey: ['comments', taskId],
    queryFn: async () => {
      const res = await api.get<{ comments: TaskComment[] }>(`/tasks/${taskId}/comments`);
      return res.data.comments;
    },
    enabled: !!taskId,
  });
}

// 发表评论：成功后失效评论列表 + 活动流（评论也会出现在活动流里）
export function useCreateComment(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: string) => {
      const res = await api.post<{ comment: TaskComment }>(`/tasks/${taskId}/comments`, { body });
      return res.data.comment;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['comments', taskId] });
      qc.invalidateQueries({ queryKey: ['activity', taskId] });
    },
  });
}

// P6-E2：编辑评论（仅作者）
export function useUpdateComment(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ commentId, body }: { commentId: string; body: string }) => {
      const res = await api.patch<{ comment: TaskComment }>(`/tasks/${taskId}/comments/${commentId}`, { body });
      return res.data.comment;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['comments', taskId] });
      qc.invalidateQueries({ queryKey: ['activity', taskId] });
    },
  });
}

// P6-E2：删除评论（作者或 admin/pm）
export function useDeleteComment(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (commentId: string) => {
      await api.delete(`/tasks/${taskId}/comments/${commentId}`);
      return commentId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['comments', taskId] });
      qc.invalidateQueries({ queryKey: ['activity', taskId] });
    },
  });
}

// 活动流（评论 + 变更合并，按时间倒序）
export function useTaskActivity(taskId: string | undefined) {
  return useQuery({
    queryKey: ['activity', taskId],
    queryFn: async () => {
      const res = await api.get<{ activity: TaskActivityEntry[] }>(`/tasks/${taskId}/activity`);
      return res.data.activity;
    },
    enabled: !!taskId,
  });
}

// ============ 工作区 / 成员（P1-2 多租户 + RBAC） ============

const WORKSPACES_KEY = ['workspaces'] as const;

// 当前用户的所有工作区
export function useWorkspaces() {
  return useQuery({
    queryKey: WORKSPACES_KEY,
    queryFn: async () => {
      const res = await api.get<{ workspaces: WorkspaceMembership[] }>('/workspaces');
      return res.data.workspaces;
    },
  });
}

// 新建工作区（创建者自动 admin）
export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const res = await api.post<{ workspace: WorkspaceMembership }>('/workspaces', { name });
      return res.data.workspace;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: WORKSPACES_KEY });
    },
  });
}

// 工作区成员列表
export function useWorkspaceMembers(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ['workspace-members', workspaceId],
    queryFn: async () => {
      const res = await api.get<{ members: WorkspaceMember[] }>(`/workspaces/${workspaceId}/members`);
      return res.data.members;
    },
    enabled: !!workspaceId,
  });
}

// R2.3：项目档案维护（PM/Admin；合同要素）
export interface WorkspaceProfileInput {
  clientName?: string;
  contractNo?: string;
  budgetPersonDays?: number | null;
  planStart?: string | null;
  planEnd?: string | null;
  projectManager?: string;
  preSales?: string;
}

export function useUpdateWorkspaceProfile() {
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & WorkspaceProfileInput) => {
      const res = await api.patch<{ workspace: WorkspaceMembership }>(`/workspaces/${id}/profile`, updates);
      return res.data.workspace;
    },
  });
}

// R2.2：项目生命周期阶段流转（PM/Admin；后端写审计 + 通知成员）。
// 调用方需自行 refreshUser()（工作区列表来自 AuthContext 的 /auth/me state）并按需失效产品页缓存。
export function useUpdateWorkspaceStage() {
  return useMutation({
    mutationFn: async ({ id, stage }: { id: string; stage: WorkspaceStage }) => {
      const res = await api.patch<{ workspace: { id: string; stage: WorkspaceStage; stageChangedAt: string }; changed: boolean }>(
        `/workspaces/${id}/stage`,
        { stage },
      );
      return res.data;
    },
  });
}

// P4-2：当前在线成员 userId 列表（WebSocket presence 快照）
export function useWorkspaceOnline(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ['workspace-online', workspaceId],
    queryFn: async () => {
      const res = await api.get<{ online: string[] }>(`/workspaces/${workspaceId}/online`);
      return new Set(res.data.online);
    },
    enabled: !!workspaceId,
  });
}

// 邀请成员（admin）
export function useInviteMember(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ email, role }: { email: string; role: WsRole }) => {
      const res = await api.post<{ member: WorkspaceMember }>(`/workspaces/${workspaceId}/members`, {
        email,
        role,
      });
      return res.data.member;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workspace-members', workspaceId] });
    },
  });
}

// 改成员角色（admin）
export function useUpdateMemberRole(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: WsRole }) => {
      await api.patch(`/workspaces/${workspaceId}/members/${userId}`, { role });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workspace-members', workspaceId] });
    },
  });
}

// 移除成员（admin）
export function useRemoveMember(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      await api.delete(`/workspaces/${workspaceId}/members/${userId}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workspace-members', workspaceId] });
    },
  });
}

// ============ 知识库文章（P1-3） ============

const ARTICLES_KEY = ['articles'] as const;

// 文章列表（可选过滤：category 精确分类 / starred 仅收藏）
export function useArticles(params?: { category?: ArticleCategory; starred?: boolean }) {
  return useQuery({
    queryKey: params?.category || params?.starred ? ['articles', params] : ARTICLES_KEY,
    queryFn: async () => {
      const res = await api.get<{ articles: KnowledgeArticle[] }>('/articles', {
        params: {
          ...(params?.category ? { category: params.category } : {}),
          ...(params?.starred ? { starred: 'true' } : {}),
        },
      });
      return res.data.articles;
    },
  });
}

// 新建文章
export function useCreateArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; body?: string; category?: ArticleCategory }) => {
      const res = await api.post<{ article: KnowledgeArticle }>('/articles', input);
      return res.data.article;
    },
    onSuccess: (article) => {
      qc.setQueryData<KnowledgeArticle[]>(ARTICLES_KEY, (old) => [article, ...(old ?? [])]);
    },
  });
}

// 编辑文章
export function useUpdateArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<Pick<KnowledgeArticle, 'title' | 'body' | 'category' | 'pinned'>>) => {
      const res = await api.patch<{ article: KnowledgeArticle }>(`/articles/${id}`, updates);
      return res.data.article;
    },
    onSuccess: (article) => {
      qc.setQueryData<KnowledgeArticle[]>(ARTICLES_KEY, (old) =>
        (old ?? []).map((a) => (a.id === article.id ? article : a)),
      );
    },
  });
}

// 切换收藏（乐观更新，失败回滚）
export function useToggleArticleStar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, starred }: { id: string; starred: boolean }) => {
      const res = await api.patch<{ id: string; starred: boolean }>(`/articles/${id}/star`);
      return res.data;
    },
    onMutate: async ({ id, starred }) => {
      await qc.cancelQueries({ queryKey: ARTICLES_KEY });
      const prev = qc.getQueryData<KnowledgeArticle[]>(ARTICLES_KEY);
      qc.setQueryData<KnowledgeArticle[]>(ARTICLES_KEY, (old) =>
        (old ?? []).map((a) => (a.id === id ? { ...a, starred } : a)),
      );
      return { prev };
    },
    onError: (_e, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(ARTICLES_KEY, ctx.prev);
    },
  });
}

// 删除文章（R2.0：移入回收站，可恢复）
export function useDeleteArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/articles/${id}`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<KnowledgeArticle[]>(ARTICLES_KEY, (old) =>
        (old ?? []).filter((a) => a.id !== id),
      );
      qc.invalidateQueries({ queryKey: ['articles-trash'] });
    },
  });
}

// R2.0：知识库回收站列表
export function useArticleTrash() {
  return useQuery({
    queryKey: ['articles-trash'],
    queryFn: async () => {
      const res = await api.get<{ articles: KnowledgeArticle[] }>('/articles?trash=true');
      return res.data.articles;
    },
  });
}

// R2.0：从回收站恢复文章
export function useRestoreArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post<{ article: KnowledgeArticle }>(`/articles/${id}/restore`);
      return res.data.article;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['articles-trash'] });
      qc.invalidateQueries({ queryKey: ARTICLES_KEY });
    },
  });
}

// R2.0：彻底删除文章（admin/pm，不可恢复）
export function usePurgeArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/articles/${id}/purge`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<KnowledgeArticle[]>(['articles-trash'], (old) =>
        (old ?? []).filter((a) => a.id !== id),
      );
    },
  });
}

// ============ 文件上传（P1-3） ============

const FILES_KEY = ['files'] as const;

// 工作区文件列表
export function useFiles() {
  return useQuery({
    queryKey: FILES_KEY,
    queryFn: async () => {
      const res = await api.get<{ files: FileRecord[] }>('/files');
      return res.data.files;
    },
  });
}

// 上传文件（multipart/form-data）
export function useUploadFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { file: File; title?: string; category?: string; tags?: string[] }) => {
      const formData = new FormData();
      formData.append('file', input.file);
      if (input.title) formData.append('title', input.title);
      if (input.category) formData.append('category', input.category);
      if (input.tags && input.tags.length > 0) formData.append('tags', input.tags.join(','));
      const res = await api.post<{ file: FileRecord }>('/files', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000, // 文件上传放宽超时
      });
      return res.data.file;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: FILES_KEY });
    },
  });
}

// 删除文件（R2.0：移入回收站，磁盘文件保留，可恢复）
export function useDeleteFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/files/${id}`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<FileRecord[]>(FILES_KEY, (old) => (old ?? []).filter((f) => f.id !== id));
      qc.invalidateQueries({ queryKey: ['files-trash'] });
    },
  });
}

// R2.0：文件回收站列表
export function useFileTrash() {
  return useQuery({
    queryKey: ['files-trash'],
    queryFn: async () => {
      const res = await api.get<{ files: FileRecord[] }>('/files?trash=true');
      return res.data.files;
    },
  });
}

// R2.0：从回收站恢复文件
export function useRestoreFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post<{ file: FileRecord }>(`/files/${id}/restore`);
      return res.data.file;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['files-trash'] });
      qc.invalidateQueries({ queryKey: FILES_KEY });
    },
  });
}

// R2.0：彻底删除文件（admin/pm，DB 记录 + 全部版本磁盘文件）
export function usePurgeFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/files/${id}/purge`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<FileRecord[]>(['files-trash'], (old) => (old ?? []).filter((f) => f.id !== id));
    },
  });
}

// 下载文件（blob → 浏览器触发下载）
export async function downloadFile(id: string, fallbackName: string) {
  const res = await api.get(`/files/${id}/download`, { responseType: 'blob' });
  // 从 Content-Disposition 提取文件名，兜底用 fallbackName
  const cd = res.headers['content-disposition'] as string | undefined;
  let filename = fallbackName;
  const match = cd?.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)/i);
  if (match) {
    try {
      filename = decodeURIComponent(match[1]);
    } catch {
      filename = match[1];
    }
  }
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============ 通知 / 站内信（P1-4） ============
// 通知按【收件人】维度，不依赖 X-Workspace-Id（顶栏铃铛汇总所有工作区）。
// 本期不做 WebSocket，用短轮询拉取未读数（顶栏红点）。

const NOTIFICATIONS_KEY = ['notifications'] as const;
const UNREAD_COUNT_KEY = ['notifications', 'unread-count'] as const;

// 未读数：顶栏红点用，30s 轮询保持近实时
export function useUnreadNotificationCount() {
  return useQuery({
    queryKey: UNREAD_COUNT_KEY,
    queryFn: async () => {
      const res = await api.get<{ count: number }>('/notifications/unread-count');
      return res.data.count;
    },
    // P5-2：WebSocket 实时推送为主 + 60s 兜底轮询（防标签页空闲时红点不更新）
    refetchInterval: 60_000,
  });
}

// 通知列表（打开铃铛弹窗时加载）
export function useNotifications() {
  return useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: async () => {
      const res = await api.get<{ notifications: AppNotification[] }>('/notifications');
      return res.data.notifications;
    },
  });
}

// 标记单条已读
export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.patch(`/notifications/${id}/read`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<AppNotification[]>(NOTIFICATIONS_KEY, (old) =>
        (old ?? []).map((n) => (n.id === id ? { ...n, read: true } : n)),
      );
      // 未读数重算（本地更准，避免等下一次轮询）
      qc.setQueryData<number>(UNREAD_COUNT_KEY, (old) => Math.max(0, (old ?? 0) - 1));
    },
  });
}

// 全部已读
export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.post('/notifications/read-all');
    },
    onSuccess: () => {
      qc.setQueryData<AppNotification[]>(NOTIFICATIONS_KEY, (old) =>
        (old ?? []).map((n) => ({ ...n, read: true })),
      );
      qc.setQueryData<number>(UNREAD_COUNT_KEY, 0);
    },
  });
}

// 清除已读
export function useClearReadNotifications() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.delete('/notifications/read');
    },
    onSuccess: () => {
      qc.setQueryData<AppNotification[]>(NOTIFICATIONS_KEY, (old) =>
        (old ?? []).filter((n) => !n.read),
      );
    },
  });
}

// P4-1：成员间站内信（团队协作页发消息 / AI 页发送协同提醒）
export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, title, body }: { userId: string; title: string; body?: string }) => {
      const res = await api.post<{ notification: AppNotification }>('/notifications/send', { userId, title, body });
      return res.data.notification;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    },
  });
}

// ============ AI（P1-4 真实接入：管理员配置 + 任务建议代理） ============

const AI_CONFIG_KEY = ['ai-config'] as const;

// 取 AI 配置（仅 system_admin 能调通；非管理员后端 403）
export function useAiConfig() {
  return useQuery({
    queryKey: AI_CONFIG_KEY,
    queryFn: async () => {
      const res = await api.get<{ config: AiConfig }>('/ai/config');
      return res.data.config;
    },
    // 非管理员会 403，不弹错误
    retry: false,
  });
}

// 保存 AI 配置（apiKey 可选，空则保留旧值）
export function useSaveAiConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      aiBaseUrl?: string;
      aiModel?: string;
      aiTemperature?: number;
      apiKey?: string; // 留空表示不改 key
    }) => {
      const res = await api.put<{ config: AiConfig }>('/ai/config', input);
      return res.data.config;
    },
    onSuccess: (config) => {
      qc.setQueryData<AiConfig>(AI_CONFIG_KEY, config);
    },
  });
}

// 连通性测试
export function useTestAi() {
  return useMutation({
    mutationFn: async () => {
      const res = await api.post<{ ok: boolean; latencyMs: number; reply?: string }>('/ai/test');
      return res.data;
    },
  });
}

// 任务智能建议（点「查看建议详情」时调用）
export function useAiSuggest() {
  return useMutation({
    mutationFn: async (task: {
      title: string;
      description?: string;
      phase?: string;
      status?: string;
      priority?: string;
    }) => {
      // 后端直接返回 { suggestions, confidence }（无外层 result 包裹）
      const res = await api.post<AiSuggestionResult>('/ai/suggest', { task });
      return res.data;
    },
  });
}

// ============ P1-5：文件重命名 + 用量统计 + 流式 AI + 预览 blob ============

// 文件重命名（只改 title）
export function useRenameFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const res = await api.patch<{ file: FileRecord }>(`/files/${id}`, { title });
      return res.data.file;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: FILES_KEY });
    },
  });
}

// 取文件预览 blob URL（图片/PDF 内联渲染用；鉴权干净，不暴露 token 到 src）
export function useFilePreviewUrl(fileId: string | null) {
  return useQuery({
    queryKey: ['file-preview', fileId],
    queryFn: async () => {
      const res = await api.get(`/files/${fileId}/preview`, { responseType: 'blob' });
      return URL.createObjectURL(res.data);
    },
    enabled: !!fileId,
  });
}

// P1-6：文件版本历史列表 + 恢复
export function useFileVersions(fileId: string | undefined) {
  return useQuery({
    queryKey: ['file-versions', fileId],
    queryFn: async () => {
      const res = await api.get<{ versions: import('@/types').FileVersion[]; currentVersion: number }>(`/files/${fileId}/versions`);
      return res.data;
    },
    enabled: !!fileId,
  });
}

export function useRestoreFileVersion(fileId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (versionId: string) => {
      const res = await api.post<{ file: FileRecord }>(`/files/${fileId}/restore/${versionId}`);
      return res.data.file;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: FILES_KEY });
      qc.invalidateQueries({ queryKey: ['file-versions', fileId] });
    },
  });
}

// AI token 用量（近 30 天聚合，仅 system_admin）
export function useAiUsage() {
  return useQuery({
    queryKey: ['ai-usage'],
    queryFn: async () => {
      const res = await api.get<{ usage: AiUsageSummary }>('/ai/usage');
      return res.data.usage;
    },
    retry: false,
  });
}

// ============ P3：产品线 / 版本 / 跨工作区聚合 ============

const PRODUCTS_KEY = ['products'] as const;

// 当前用户可访问的产品列表
export function useProducts() {
  return useQuery({
    queryKey: PRODUCTS_KEY,
    queryFn: async () => {
      const res = await api.get<{ products: Product[] }>('/products');
      return res.data.products;
    },
  });
}

// 新建产品线（system_admin 或任一工作区 admin）
export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; description?: string }) => {
      const res = await api.post<{ product: Product }>('/products', input);
      return res.data.product;
    },
    onSuccess: (product) => {
      qc.setQueryData<Product[]>(PRODUCTS_KEY, (old) => [product, ...(old ?? [])]);
    },
  });
}

// 更新产品（名称/描述，po/admin）
export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<Pick<Product, 'name' | 'description'>>) => {
      const res = await api.patch<{ product: Product }>(`/products/${id}`, updates);
      return res.data.product;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRODUCTS_KEY });
    },
  });
}

// 产品详情（含关联工作区）
export function useProductDetail(productId: string | undefined) {
  return useQuery({
    queryKey: ['product-detail', productId],
    queryFn: async () => {
      const res = await api.get<{ product: ProductDetail }>(`/products/${productId}`);
      return res.data.product;
    },
    enabled: !!productId,
  });
}

// 关联工作区到产品（po/admin + 目标工作区 admin）
export function useLinkWorkspace(productId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (workspaceId: string) => {
      const res = await api.post<{ workspace: { id: string; name: string; slug: string } }>(`/products/${productId}/workspaces`, { workspaceId });
      return res.data.workspace;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-detail', productId] });
      qc.invalidateQueries({ queryKey: PRODUCTS_KEY });
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      // Bug#3 修复（R3.1 回归发现）：关联新项目后其需求要进入需求池，
      // 必须同时失效产品任务/成员/统计缓存，否则需求池与负责人选择器
      // 持续展示关联前的旧数据（空池 / 空成员表）。
      qc.invalidateQueries({ queryKey: ['product-tasks'] });
      qc.invalidateQueries({ queryKey: ['product-members'] });
      qc.invalidateQueries({ queryKey: ['product-stats'] });
    },
  });
}

// 取消关联（po/admin + 目标工作区 admin）
export function useUnlinkWorkspace(productId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (workspaceId: string) => {
      await api.delete(`/products/${productId}/workspaces/${workspaceId}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-detail', productId] });
      qc.invalidateQueries({ queryKey: PRODUCTS_KEY });
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      // 与 useLinkWorkspace 对齐：取消关联后需求池/成员表需剔除该项目数据
      qc.invalidateQueries({ queryKey: ['product-tasks'] });
      qc.invalidateQueries({ queryKey: ['product-members'] });
      qc.invalidateQueries({ queryKey: ['product-stats'] });
    },
  });
}

// ---- 版本管理 ----

// 版本列表（按 order 升序，附任务数）
export function useProductVersions(productId: string | undefined) {
  return useQuery({
    queryKey: ['product-versions', productId],
    queryFn: async () => {
      const res = await api.get<{ versions: ProductVersion[] }>(`/products/${productId}/versions`);
      return res.data.versions;
    },
    enabled: !!productId,
  });
}

// 创建版本（po/admin）
export function useCreateProductVersion(productId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      description?: string;
      status?: ProductVersionStatus;
      startDate?: string | null;
      releaseDate?: string | null;
      order?: number;
    }) => {
      const res = await api.post<{ version: ProductVersion }>(`/products/${productId}/versions`, input);
      return res.data.version;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-versions', productId] });
      qc.invalidateQueries({ queryKey: PRODUCTS_KEY });
    },
  });
}

// 更新版本（po/admin）
export function useUpdateProductVersion(productId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<Omit<ProductVersion, 'id' | 'taskCount' | 'createdAt' | 'updatedAt'>>) => {
      const res = await api.patch<{ version: ProductVersion }>(`/products/${productId}/versions/${id}`, updates);
      return res.data.version;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-versions', productId] });
    },
  });
}

// 删除版本（po/admin）
export function useDeleteProductVersion(productId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/products/${productId}/versions/${id}`);
      return id;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-versions', productId] });
      qc.invalidateQueries({ queryKey: PRODUCTS_KEY });
    },
  });
}

// ---- 跨工作区聚合（产品视图） ----

// 跨工作区任务列表（支持 status/phase/workspaceId/versionId/assignedToMe 筛选）
export function useProductTasks(
  productId: string | undefined,
  params?: { status?: string; phase?: string; workspaceId?: string; versionId?: string; assignedToMe?: boolean },
) {
  return useQuery({
    queryKey: ['product-tasks', productId, params],
    queryFn: async () => {
      const res = await api.get<{ tasks: ProductTaskItem[] }>(`/products/${productId}/tasks`, { params });
      return res.data.tasks;
    },
    enabled: !!productId,
  });
}

// 跨工作区成员负荷聚合
export function useProductMembers(productId: string | undefined) {
  return useQuery({
    queryKey: ['product-members', productId],
    queryFn: async () => {
      const res = await api.get<{ members: ProductMemberSummary[] }>(`/products/${productId}/members`);
      return res.data.members;
    },
    enabled: !!productId,
  });
}

// 跨工作区 KPI 聚合（按工作区分列 + 版本分布）
export function useProductStats(productId: string | undefined) {
  return useQuery({
    queryKey: ['product-stats', productId],
    queryFn: async () => {
      const res = await api.get<{ stats: ProductStats }>(`/products/${productId}/stats`);
      return res.data.stats;
    },
    enabled: !!productId,
  });
}

// P4-2：产品级任务更新（跨项目指派负责人 / 版本 / 状态 / 阶段）
export function useUpdateProductTask(productId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, ...updates }: { taskId: string } & Partial<Pick<ProductTaskItem, 'assigneeId' | 'status' | 'phase' | 'priority' | 'productVersionId'>>) => {
      const res = await api.patch<{ task: ProductTaskItem }>(`/products/${productId}/tasks/${taskId}`, updates);
      return res.data.task;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-tasks', productId] });
      qc.invalidateQueries({ queryKey: ['product-members', productId] });
      qc.invalidateQueries({ queryKey: ['product-stats', productId] });
    },
  });
}

/**
 * P1-5：流式 AI 建议调用（fetch + ReadableStream，逐 delta 回调）。
 * 后端返回 SSE：data: {"delta":"..."} / {"done":true,"confidence":N} / {"error":"..."}
 */
export async function streamAiSuggest(
  task: { title: string; description?: string; phase?: string; status?: string; priority?: string },
  onDelta: (fullText: string) => void,
  signal?: AbortSignal,
): Promise<{ confidence: number }> {
  const token = localStorage.getItem('slpm_token');
  const workspaceId = localStorage.getItem('slpm_workspace');
  const baseURL = import.meta.env.VITE_API_BASE_URL || '/api';

  const resp = await fetch(`${baseURL}/ai/suggest/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(workspaceId ? { 'X-Workspace-Id': workspaceId } : {}),
    },
    body: JSON.stringify({ task }),
    signal,
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    throw new Error(err.error || `HTTP ${resp.status}`);
  }
  if (!resp.body) throw new Error('未返回流');

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let confidence = 80;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload) continue;
      try {
        const chunk = JSON.parse(payload) as { delta?: string; done?: boolean; confidence?: number; error?: string };
        if (chunk.error) throw new Error(chunk.error);
        if (chunk.delta) {
          fullText += chunk.delta;
          onDelta(fullText);
        }
        if (chunk.done && typeof chunk.confidence === 'number') confidence = chunk.confidence;
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.startsWith('Unexpected')) throw e;
      }
    }
  }
  return { confidence };
}

// ==================== P6-A：工作区标签库 ====================

const TAGS_KEY = ['tags'] as const;

export function useTags() {
  return useQuery({
    queryKey: TAGS_KEY,
    queryFn: async () => {
      const res = await api.get<{ tags: Tag[] }>('/tags');
      return res.data.tags;
    },
  });
}

export function useCreateTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; color?: TagColor }) => {
      const res = await api.post<{ tag: Tag }>('/tags', input);
      return res.data.tag;
    },
    onSuccess: (tag) => {
      qc.setQueryData<Tag[]>(TAGS_KEY, (old) => [...(old ?? []), tag]);
    },
  });
}

export function useUpdateTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<Pick<Tag, 'name' | 'color'>>) => {
      const res = await api.patch<{ tag: Tag }>(`/tags/${id}`, updates);
      return res.data.tag;
    },
    onSuccess: (tag) => {
      qc.setQueryData<Tag[]>(TAGS_KEY, (old) => (old ?? []).map((t) => (t.id === tag.id ? tag : t)));
      // 标签重命名会影响任务 tags，需刷新任务列表
      qc.invalidateQueries({ queryKey: TASKS_KEY });
    },
  });
}

export function useDeleteTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/tags/${id}`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<Tag[]>(TAGS_KEY, (old) => (old ?? []).filter((t) => t.id !== id));
      qc.invalidateQueries({ queryKey: TASKS_KEY });
    },
  });
}

// ==================== P6-B：任务清单（Checklist） ====================

export function useChecklist(taskId: string | undefined) {
  return useQuery({
    queryKey: ['checklist', taskId],
    queryFn: async () => {
      const res = await api.get<{ items: TaskChecklistItem[] }>(`/tasks/${taskId}/checklist`);
      return res.data.items;
    },
    enabled: !!taskId,
  });
}

export function useAddChecklistItem(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (content: string) => {
      const res = await api.post<{ item: TaskChecklistItem }>(`/tasks/${taskId}/checklist`, { content });
      return res.data.item;
    },
    onSuccess: (item) => {
      qc.setQueryData<TaskChecklistItem[]>(['checklist', taskId], (old) => [...(old ?? []), item]);
    },
  });
}

export function useUpdateChecklistItem(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, ...updates }: { itemId: string } & Partial<Pick<TaskChecklistItem, 'content' | 'done' | 'order'>>) => {
      const res = await api.patch<{ item: TaskChecklistItem }>(`/tasks/${taskId}/checklist/${itemId}`, updates);
      return res.data.item;
    },
    onSuccess: (item) => {
      qc.setQueryData<TaskChecklistItem[]>(['checklist', taskId], (old) => (old ?? []).map((i) => (i.id === item.id ? item : i)));
    },
  });
}

export function useDeleteChecklistItem(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (itemId: string) => {
      await api.delete(`/tasks/${taskId}/checklist/${itemId}`);
      return itemId;
    },
    onSuccess: (itemId) => {
      qc.setQueryData<TaskChecklistItem[]>(['checklist', taskId], (old) => (old ?? []).filter((i) => i.id !== itemId));
    },
  });
}

// ==================== P6-D：批量任务操作 ====================

export type BatchAction = 'setStatus' | 'setPriority' | 'setAssignee' | 'setPhase' | 'delete' | 'archive';

export function useBatchTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      ids: string[];
      action: BatchAction;
      status?: TaskItem['status'];
      priority?: string;
      assigneeId?: string | null;
      phase?: TaskItem['phase'];
    }) => {
      const res = await api.post<{ ok: boolean; affected: number }>('/tasks/batch', input);
      return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: TASKS_KEY });
      qc.invalidateQueries({ queryKey: ['archived-tasks'] });
    },
  });
}

// ==================== R1.1：工时记录与统计 ====================

const TIMELOGS_KEY = ['timelogs'] as const;

// 任务工时列表（详情面板用）
export function useTaskTimeLogs(taskId: string | undefined) {
  return useQuery({
    queryKey: ['timelogs', 'task', taskId],
    queryFn: async () => {
      const res = await api.get<{ logs: TimeLog[] }>('/timelogs', { params: { taskId } });
      return res.data.logs;
    },
    enabled: !!taskId,
  });
}

// 登记工时（date "YYYY-MM-DD" 本地日历日；已完成任务需先解锁）
export function useCreateTimeLog(taskId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { taskId: string; date?: string; hours: number; note?: string; userId?: string }) => {
      const res = await api.post<{ log: TimeLog }>('/timelogs', { ...input, taskId });
      return res.data.log;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['timelogs'] });
      qc.invalidateQueries({ queryKey: ['timelog-summary'] });
      qc.invalidateQueries({ queryKey: TASKS_KEY }); // spentHours 变化
    },
  });
}

// 修改工时（自己的、未确认的）
export function useUpdateTimeLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; date?: string; hours?: number; note?: string }) => {
      const res = await api.patch<{ log: TimeLog }>(`/timelogs/${id}`, updates);
      return res.data.log;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: TIMELOGS_KEY });
      qc.invalidateQueries({ queryKey: ['timelog-summary'] });
      qc.invalidateQueries({ queryKey: TASKS_KEY });
    },
  });
}

// 删除工时（自己的、未确认的；PM/Admin 可管他人）
export function useDeleteTimeLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/timelogs/${id}`);
      return id;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: TIMELOGS_KEY });
      qc.invalidateQueries({ queryKey: ['timelog-summary'] });
      qc.invalidateQueries({ queryKey: TASKS_KEY });
    },
  });
}

// 工时锁（PM/Admin：已完成任务解锁补录 / 重新锁定）
export function useTimeLock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, locked }: { id: string; locked: boolean }) => {
      const res = await api.patch<{ task: TaskItem }>(`/tasks/${id}/time-lock`, { locked });
      return res.data.task;
    },
    onSuccess: (task) => {
      qc.setQueryData<TaskItem[]>(TASKS_KEY, (old) => (old ?? []).map((t) => (t.id === task.id ? { ...t, timeLocked: task.timeLocked } : t)));
    },
  });
}

// 月度工时汇总（month "YYYY-MM"，week 传本地任一天 "YYYY-MM-DD" 用于周窗口）
export function useTimeLogSummary(month: string, week: string) {
  return useQuery({
    queryKey: ['timelog-summary', month, week],
    queryFn: async () => {
      const res = await api.get<TimeLogSummary>('/timelogs/summary', {
        params: { month, week },
      });
      return res.data;
    },
    enabled: !!month && !!week,
  });
}

// 月度确认/驳回（PM/Admin 按人按月）
export function useApproveTimeLogs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { userId: string; month: string; action: 'approve' | 'reject' }) => {
      const res = await api.post<{ ok: boolean; affected: number }>('/timelogs/approve', input);
      return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: TIMELOGS_KEY });
      qc.invalidateQueries({ queryKey: ['timelog-summary'] });
    },
  });
}

// 月度工时表导出（xlsx blob 下载；PM/Admin 全员，其他成员仅自己）
export async function exportTimeLogs(month: string) {
  const res = await api.get(`/timelogs/export`, { params: { month }, responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `工时月报-${month}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ==================== P6-C：审计日志 ====================

export function useAuditLogs(scope: 'global' | 'workspace', params?: { action?: string; page?: number; workspaceId?: string }) {
  return useQuery({
    queryKey: ['audit', scope, params],
    queryFn: async () => {
      const res = await api.get<{
        logs: AuditLog[];
        total: number;
        page: number;
        pageSize: number;
        hasMore: boolean;
        workspaces?: { id: string; name: string }[]; // R2.4：全局视图附带（项目筛选数据源）
      }>('/audit', {
        params: { scope, ...params },
      });
      return res.data;
    },
  });
}

// ==================== R2.0：工作日历（节假日） ====================

const HOLIDAYS_KEY = ['holidays'] as const;

// 全局 + 当前工作区的节假日（数据量小，常驻缓存供甘特等工作日计算消费）
export function useHolidays() {
  return useQuery({
    queryKey: HOLIDAYS_KEY,
    queryFn: async () => {
      const res = await api.get<{ holidays: Holiday[] }>('/holidays');
      return res.data.holidays;
    },
  });
}

// 新增/覆盖假期（scope=global 仅 system_admin）
export function useCreateHoliday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { date: string; name?: string; scope?: 'workspace' | 'global' }) => {
      const res = await api.post<{ holiday: Holiday }>('/holidays', input);
      return res.data.holiday;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: HOLIDAYS_KEY });
    },
  });
}

// 删除假期（工作区行：admin/pm；全局行：system_admin）
export function useDeleteHoliday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/holidays/${id}`);
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<Holiday[]>(HOLIDAYS_KEY, (old) => (old ?? []).filter((h) => h.id !== id));
    },
  });
}

// ==================== R2.1：组织架构（部门） ====================

const DEPARTMENTS_KEY = ['departments'] as const;

// 在职部门列表（前端组树；任何登录用户可读）
export function useDepartments() {
  return useQuery({
    queryKey: DEPARTMENTS_KEY,
    queryFn: async () => {
      const res = await api.get<{ departments: Department[] }>('/departments');
      return res.data.departments;
    },
  });
}

function invalidateDepartments(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: DEPARTMENTS_KEY });
  // 部门变化影响成员接口的 departments 字段
  qc.invalidateQueries({ queryKey: ['workspace-members'] });
}

// 新建部门（system_admin）
export function useCreateDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; parentId?: string | null; leaderId?: string | null; memberIds?: string[] }) => {
      const res = await api.post<{ department: Department }>('/departments', input);
      return res.data.department;
    },
    onSuccess: () => invalidateDepartments(qc),
  });
}

// 编辑部门（改名/移动/换主管/调整成员；system_admin）
export function useUpdateDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Partial<{ name: string; parentId: string | null; leaderId: string | null; memberIds: string[]; costRate: number | null }>) => {
      const res = await api.patch<{ department: Department }>(`/departments/${id}`, updates);
      return res.data.department;
    },
    onSuccess: () => invalidateDepartments(qc),
  });
}

// 归档部门（软删除，归属保留；system_admin）
export function useDeleteDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/departments/${id}`);
      return id;
    },
    onSuccess: () => invalidateDepartments(qc),
  });
}

// R3.1：授予/撤销高管（领导驾驶舱）权限（system_admin）
export function useSetUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, role }: { id: string; role: 'executive' | '成员' }) => {
      const res = await api.patch<{ user: { id: string; name: string; role: string } }>(`/users/${id}/role`, { role });
      return res.data.user;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['directory-users'] });
    },
  });
}

// R3.1：领导驾驶舱聚合（executive/system_admin）
export function useExecutiveDashboard() {
  return useQuery({
    queryKey: ['executive-dashboard'],
    queryFn: async () => {
      const res = await api.get<ExecutiveDashboard>('/executive/dashboard');
      return res.data;
    },
    retry: false, // 非高管 403 不重试
  });
}

// ==================== R3.2：合同与回款（轻量财务） ====================

// 合同额 + 回款节点（工作区成员可读；高管/超管全局只读）
export function useContract(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ['contract', workspaceId],
    queryFn: async () => {
      const res = await api.get<{ contract: ContractInfo }>(`/workspaces/${workspaceId}/contract`);
      return res.data.contract;
    },
    enabled: !!workspaceId,
  });
}

// 维护合同额（PM/Admin；null = 清空）
export function useSetContractAmount(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (contractAmount: number | null) => {
      const res = await api.patch<{ workspace: { id: string; contractAmount: number | null } }>(
        `/workspaces/${workspaceId}/contract`,
        { contractAmount },
      );
      return res.data.workspace;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contract', workspaceId] });
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      qc.invalidateQueries({ queryKey: ['executive-dashboard'] });
    },
  });
}

// 新建回款节点（PM/Admin）
export function useCreatePaymentNode(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; amount: number; dueDate?: string | null; note?: string; order?: number }) => {
      const res = await api.post<{ node: PaymentNode }>(`/workspaces/${workspaceId}/payments`, input);
      return res.data.node;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contract', workspaceId] });
      qc.invalidateQueries({ queryKey: ['executive-dashboard'] });
    },
  });
}

// 编辑回款节点（PM/Admin）
export function useUpdatePaymentNode(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; name?: string; amount?: number; dueDate?: string | null; note?: string; order?: number }) => {
      const res = await api.patch<{ node: PaymentNode }>(`/workspaces/${workspaceId}/payments/${id}`, updates);
      return res.data.node;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contract', workspaceId] });
      qc.invalidateQueries({ queryKey: ['executive-dashboard'] });
    },
  });
}

// 到账登记 / 撤销（PM/Admin；paidAt=null 撤销）
export function useMarkPaymentPaid(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, paidAt }: { id: string; paidAt: string | null }) => {
      const res = await api.post<{ node: PaymentNode }>(`/workspaces/${workspaceId}/payments/${id}/paid`, { paidAt });
      return res.data.node;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contract', workspaceId] });
      qc.invalidateQueries({ queryKey: ['executive-dashboard'] });
    },
  });
}

// 删除回款节点（PM/Admin）
export function useDeletePaymentNode(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/workspaces/${workspaceId}/payments/${id}`);
      return id;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contract', workspaceId] });
      qc.invalidateQueries({ queryKey: ['executive-dashboard'] });
    },
  });
}

// 项目人力成本聚合（PM/Admin）
export function useProjectCost(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ['project-cost', workspaceId],
    queryFn: async () => {
      const res = await api.get<{ cost: ProjectCostSummary }>(`/workspaces/${workspaceId}/cost`);
      return res.data.cost;
    },
    enabled: !!workspaceId,
  });
}

// 部门成本单价（并入既有 updateDepartment：见 useUpdateDepartment 的 costRate 字段）

// 用户目录（system_admin：组织架构分配成员的选择器数据源）
export function useDirectoryUsers() {
  return useQuery({
    queryKey: ['directory-users'],
    queryFn: async () => {
      const res = await api.get<{ users: DirectoryUser[] }>('/users');
      return res.data.users;
    },
    retry: false, // 非管理员 403 不重试
  });
}

// ==================== R3.3：报表中心 ====================

// 周报聚合（高管/超管全局；项目 PM/Admin 传 workspaceId）
export function useWeeklyReport(params: { date?: string; workspaceId?: string }, enabled = true) {
  return useQuery({
    queryKey: ['report-weekly', params.date ?? '', params.workspaceId ?? ''],
    queryFn: async () => {
      const res = await api.get<{ report: PeriodReport }>('/reports/weekly', { params });
      return res.data.report;
    },
    enabled,
    retry: false, // 403（无权限）不重试
  });
}

// 月报聚合
export function useMonthlyReport(params: { month?: string; workspaceId?: string }, enabled = true) {
  return useQuery({
    queryKey: ['report-monthly', params.month ?? '', params.workspaceId ?? ''],
    queryFn: async () => {
      const res = await api.get<{ report: PeriodReport }>('/reports/monthly', { params });
      return res.data.report;
    },
    enabled,
    retry: false,
  });
}

// 项目 × 部门 × 人 三维工时透视
export function useHoursMatrix(params: { from?: string; to?: string; workspaceId?: string }, enabled = true) {
  return useQuery({
    queryKey: ['report-hours-matrix', params.from ?? '', params.to ?? '', params.workspaceId ?? ''],
    queryFn: async () => {
      const res = await api.get<HoursMatrix>('/reports/hours-matrix', { params });
      return res.data;
    },
    enabled,
    retry: false,
  });
}

export interface ReportExportQuery {
  type: 'weekly' | 'monthly' | 'hours';
  format: 'xlsx' | 'pdf';
  date?: string;
  month?: string;
  from?: string;
  to?: string;
  workspaceId?: string;
}

// 报表导出（xlsx/pdf blob 下载；导出可能较慢，超时放宽到 60s）
export async function downloadReportExport(query: ReportExportQuery): Promise<void> {
  const res = await api.get('/reports/export', { params: query, responseType: 'blob', timeout: 60000 });
  // 服务端 Content-Disposition 带文件名（vite 同源代理可读）；解析失败用兜底名
  const cd = (res.headers?.['content-disposition'] as string | undefined) ?? '';
  const mStar = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const mPlain = /filename="?([^";]+)"?/i.exec(cd);
  let name = '报表导出';
  if (mStar) name = decodeURIComponent(mStar[1]);
  else if (mPlain) name = /%[0-9A-Fa-f]{2}/.test(mPlain[1]) ? decodeURIComponent(mPlain[1]) : mPlain[1];
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
