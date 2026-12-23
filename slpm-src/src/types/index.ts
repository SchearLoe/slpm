export type NavTab =
  | 'tasks'
  | 'overview'
  | 'timelogs' // R1.1：工时统计
  | 'files'
  | 'schedule'
  | 'collaboration'
  | 'analytics'
  | 'knowledge'
  | 'settings'
  | 'product' // P3：产品管理（产品线聚合视图）
  | 'executive' // R3.1：领导驾驶舱（executive/system_admin 全局只读）
  | 'reports' // R3.3：报表中心（高管/超管全局；项目 PM/Admin 本项目）
  | 'portal'; // R3.4：客户门户（分享链接 + 验收单 + 交付物开放）

// P2-1：职能角色（P3 新增 po=产品经理）
export type WsRole = 'admin' | 'pm' | 'dev' | 'qa' | 'po';

export type Priority = '高' | '中' | '低' | '高优先级' | '紧急';
export type TaskStatus = '进行中' | '已完成' | '待处理' | '已延期';

// ============ 认证用户（来自后端） ============
// 用户主题设置（持久化到后端 UserSettings 表）
export interface UserSettings {
  accentColor: 'emerald' | 'cyan' | 'purple';
  glassBlur: 'standard' | 'ultra' | 'max';
  // P12：色彩模式（深色 / 亮色）
  colorMode: 'dark' | 'light';
  enableConfetti: boolean;
  // P4-2：通知偏好（后端 notify.ts 按此过滤）
  notifyMention: boolean;
  notifyAssign: boolean;
  notifyDeadline: boolean;
  // R2.0：关注动态（我关注的任务有状态变更/评论时通知）
  notifyWatch: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string;
  avatar: string; // 首字母，如 BR
  role: string;
  jobTitle?: string | null; // P7：职位展示字段（与权限 role 物理分离，用户可自行修改）
  settings?: UserSettings; // /auth/register|login|me 均返回
  // P1-2：用户所属的工作区列表（含每条的角色）
  workspaces?: WorkspaceMembership[];
}

// ============ 工作区 / 成员（P1-2 多租户 + RBAC） ============

// R2.2：项目生命周期阶段（与后端 constants 对齐）
export const WORKSPACE_STAGE = [
  '立项', '招投标', '合同签订', '开工', '开发', '测试', '上线', '初验', '终验', '维保', '关闭',
] as const;
export type WorkspaceStage = (typeof WORKSPACE_STAGE)[number];

export interface WorkspaceMembership {
  id: string;
  name: string;
  slug: string;
  role: WsRole;
  productId?: string | null; // P3：所属产品线（可空）
  // R2.2：项目生命周期阶段（「关闭」= 只读归档）
  stage?: WorkspaceStage;
  stageChangedAt?: string | null;
  // R2.3：项目档案（合同要素）
  clientName?: string;
  contractNo?: string;
  budgetPersonDays?: number | null;
  planStart?: string | null;
  planEnd?: string | null;
  projectManager?: string;
  preSales?: string;
  // R3.2：合同额（元）
  contractAmount?: number | null;
}

export interface WorkspaceMember {
  id: string;
  userId: string;
  name: string;
  avatar: string | null;
  email: string;
  role: WsRole;
  // R2.1：部门归属（主属在前；无部门为空数组）
  departments?: { id: string; name: string; isPrimary: boolean }[];
}

// ============ 组织架构（R2.1 部门/分组） ============

export interface DepartmentMember {
  userId: string;
  name: string;
  avatar: string | null;
  isPrimary: boolean;
}

export interface Department {
  id: string;
  name: string;
  parentId: string | null;
  // R3.2：人力成本单价（元/工时，部门均值；system_admin 可编辑）
  costRate?: number | null;
  leader: { id: string; name: string; avatar: string | null } | null;
  members: DepartmentMember[];
  memberCount: number;
}

// ============ 后端任务 assignee（关系化外键） ============
export interface TaskAssignee {
  id: string;
  name: string;
  avatar: string | null;
  role: string | null;
}

export interface TaskItem {
  id: string; // 后端 cuid
  title: string;
  priority: Priority;
  status: TaskStatus;
  time?: string; // 前端展示用（今天 10:00），后端不存
  phase: '需求评审' | '产品设计' | '开发实现' | '测试验证';
  createdAt?: string; // ISO（P4-1：吞吐趋势按创建日期聚合）
  // assignee 同时兼容：后端返回关系对象 {id,name,avatar,role}；旧 demo 嵌入式
  assignee: TaskAssignee | { name: string; avatar: string; role: string };
  assigneeId?: string | null; // 后端外键
  ownerId?: string; // 后端创建者
  workspaceId?: string; // P1-2：所属工作区
  // P1-6：任务依赖
  parentId?: string | null;
  parent?: { id: string; title: string; status: string } | null;
  children?: { id: string; title: string; status: string }[];
  blockedBy?: { dependsOnTask: { id: string; title: string; status: string } }[];
  blocks?: { task: { id: string; title: string; status: string } }[];
  startDate?: string | null; // ISO，甘特起始日
  milestone?: boolean;
  // P3：所属产品版本
  productVersionId?: string | null;
  productVersion?: { id: string; name: string; status: string } | null;
  // P4-2：预估工时（小时）
  estimatedHours?: number | null;
  // P7-A：实际登记工时合计（TimeLog 自动汇总）
  spentHours?: number;
  // R1.3：工作区内自增业务编号（展示 T-{number}）
  number?: number;
  // R1.1：工时锁（完成后锁定，PM/Admin 可解锁补录）
  timeLocked?: boolean;
  project?: string; // 旧 demo 字段，后端暂不持久化
  workspace?: { id: string; name: string } | null; // P6-E1 单任务详情返回
  deadline: string; // 后端 ISO
  description: string;
  tags: string[];
  aiSuggestions?: string[];
  completionProgress?: number; // 0-100%
  // P10：归档（软删除，回收站可恢复）
  archived?: boolean;
  // R2.0：任务关注者（创建者/被指派人自动关注；列表/详情均返回 user 摘要）
  watchers?: { user: { id: string; name: string; avatar: string | null } }[];
}

export interface MetricCardData {
  title: string;
  count: number;
  unit: string;
  comparisonText: string;
  isIncrease: boolean;
  percentage: number;
  iconName: 'clipboard' | 'pulse' | 'check' | 'alert';
  variant: 'default' | 'overdue';
}

export interface TimelineRow {
  id: string;
  phase: string;
  taskTitle: string;
  startDate: string; // e.g. "5.18"
  endDate: string; // e.g. "5.24"
  startDay: number; // e.g. 18
  endDay: number; // e.g. 24
  status: TaskStatus;
  highlighted?: boolean;
}

export interface FileDoc {
  id: string;
  title: string;
  category: string;
  size: string;
  author: string;
  updatedAt: string;
  completion?: number;
  tags: string[];
}

// ============ 文件记录（P1-3 真实文件上传） ============

export interface FileRecord {
  id: string;
  title: string;
  originalName: string;
  mimeType: string;
  size: number; // 字节数
  category: string;
  tags: string[];
  uploader: { id: string; name: string; avatar: string | null };
  workspaceId: string;
  createdAt: string; // ISO
  // R2.0：回收站软删除标记（null=正常；ISO=在回收站）
  archivedAt?: string | null;
  // R3.4：客户门户可见性与阶段归属（PortalPage/门户页读取）
  portalVisible?: boolean;
  stage?: string;
}

// ============ 文件版本历史（P1-6） ============

export interface FileVersion {
  id: string;
  version: number;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: string; // ISO
}

// ============ 任务评论 / 活动流（P1-1） ============

export interface TaskCommentAuthor {
  id: string;
  name: string;
  avatar: string | null;
  role: string | null;
}

export interface TaskComment {
  id: string;
  taskId: string;
  author: TaskCommentAuthor;
  body: string; // 纯文本，前端对 @姓名 做高亮
  mentions: string[]; // 解析自 body 的用户名（为通知系统预留）
  createdAt: string; // ISO
}

// 活动流统一条目（评论 + 系统事件合并，由 GET /tasks/:id/activity 返回）
export interface TaskActivityEntry {
  id: string;
  taskId: string;
  kind: 'comment' | 'activity';
  actor: { id: string; name: string; avatar: string | null };
  action: string; // 创建任务 | 完成任务 | 更新字段 | 发表评论
  detail?: string | null; // 更新字段的变更详情
  body?: string; // kind==='comment' 时的正文
  createdAt: string; // ISO
}

// ============ 知识库文章（P1-3） ============

export type ArticleCategory = 'UI/UX 规范' | '技术架构' | '团队流程' | '质量保障';

export interface KnowledgeArticle {
  id: string;
  title: string;
  body: string;
  category: ArticleCategory;
  views: number; // 后端 Int，前端展示时格式化（如 2.4k）
  pinned: boolean;
  starred: boolean; // 当前用户是否收藏
  author: { id: string; name: string; avatar: string };
  authorId: string;
  workspaceId?: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  // R2.0：回收站软删除标记（null=正常；ISO=在回收站）
  archivedAt?: string | null;
}

// ============ 通知 / 站内信（P1-4） ============
// 消费 TaskComment.mentions（评论 @某人）+ 任务指派变更。
// 顶栏铃铛按【收件人】维度汇总，与当前正在浏览的工作区无关。

// 通知类型（R2.0 新增 watch=关注动态）
export type NotificationType = 'mention' | 'assign' | 'watch' | 'system';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  taskId: string | null; // 点击跳转目标（前端 deep-link 到对应任务）
  read: boolean;
  workspaceId: string;
  createdAt: string; // ISO
}

// ============ AI（P1-4 真实接入） ============

// 系统级 AI 配置（GET 返回脱敏；PUT 提交时 apiKey 明文）
export interface AiConfig {
  aiBaseUrl: string;
  aiModel: string;
  aiTemperature: number;
  hasApiKey: boolean;
  apiKeyMasked?: string; // 如 ••••abcd，不含明文
}

// 任务智能建议返回
export interface AiSuggestionResult {
  suggestions: string[];
  confidence: number; // 0-100
}

// P1-5：AI token 用量聚合（近 30 天）
export interface AiUsageSummary {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  count: number;
  byDay: { date: string; tokens: number }[];
}

// ============ 工时记录（R1.1） ============

export interface TimeLog {
  id: string;
  taskId: string;
  workspaceId: string;
  userId: string;
  date: string; // "YYYY-MM-DD" 本地日历日
  hours: number;
  note: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  user: { id: string; name: string; avatar: string | null };
  approver?: { id: string; name: string } | null;
  task?: { id: string; number: number | null; title: string; phase: string; status: string; estimatedHours: number | null };
}

// 任务编号展示格式（R1.3）
export const taskNumber = (t: { number?: number | null }): string => `T-${t.number ?? '?'}`;

// 月度工时汇总（GET /api/timelogs/summary）
export interface TimeLogSummary {
  month: string;
  week: { start: string; end: string };
  // R2.4：数据口径 —— all=全员（PM/Admin）；department=本人+本部门成员（部门主管）；self=仅本人
  scope: 'all' | 'department' | 'self';
  totals: { hours: number; approvedHours: number; logCount: number; memberCount: number };
  members: {
    userId: string;
    name: string;
    avatar: string | null;
    role: string;
    hours: number;
    approvedHours: number;
    pendingHours: number;
    logCount: number;
  }[];
  byTask: {
    taskId: string;
    number: number | null;
    title: string;
    phase: string;
    status: string;
    hours: number;
    estimatedHours: number | null;
  }[];
  mine: {
    monthHours: number;
    weekHours: number;
    byDay: { date: string; hours: number }[];
    byTask: { taskId: string; number: number | null; title: string; hours: number }[];
  };
}

// ============ 标签库（P6-A） ============
// 工作区级标签：name + color。任务通过 Task.tags String[] 引用 name。

export type TagColor =
  | 'emerald'
  | 'cyan'
  | 'purple'
  | 'rose'
  | 'amber'
  | 'sky'
  | 'indigo'
  | 'teal'
  | 'slate';

export interface Tag {
  id: string;
  name: string;
  color: TagColor;
  workspaceId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// ============ 任务清单子项（P6-B Checklist） ============

export interface TaskChecklistItem {
  id: string;
  taskId: string;
  content: string;
  done: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
}

// ============ 节假日（R2.0 工作日历） ============

export interface Holiday {
  id: string;
  date: string; // "YYYY-MM-DD" 本地日历日
  name: string;
  workspaceId: string | null; // null=全局假期（system_admin 维护）
}

// ============ 领导驾驶舱（R3.1 Executive Dashboard） ============

// 用户目录条目（R3.1：role 下发，支持高管授权开关）
export interface DirectoryUser {
  id: string;
  name: string;
  avatar: string | null;
  email: string;
  role?: string;
  departments: { id: string; name: string; isPrimary: boolean }[];
}

export interface ExecutiveDashboard {
  generatedAt: string;
  month: string;
  business: {
    totalProjects: number;
    activeProjects: number;
    closedProjects: number;
    byStage: { stage: string; count: number }[];
    // R3.2：合同额 / 回款进度（关闭项目不计总额；到账含历史关闭项目）
    contractTotal: number;
    contractCount: number;
    paymentPlanned: number;
    paymentReceived: number;
    paymentProgress: number | null;
    overduePaymentCount: number;
  };
  resource: {
    monthTotalHours: number;
    departmentCount: number;
    unassignedHours: number;
    departments: { id: string; name: string; hours: number; members: number }[];
    topMembers: { userId: string; name: string; avatar: string | null; hours: number; department: string }[];
  };
  delivery: {
    projectCount: number;
    atRiskCount: number;
    // R3.2：全局人力成本（工时 × 主属部门单价；未设单价工时不计费）
    totalLaborCost: number;
    projects: {
      workspaceId: string;
      name: string;
      stage: string;
      total: number;
      completed: number;
      completionRate: number;
      overdue: number;
      milestonesTotal: number;
      milestonesOverdue: number;
      estimatedHours: number;
      spentHours: number;
      effortDeviation: number | null;
      laborCost: number;
    }[];
    overdueTasks: {
      id: string;
      label: string;
      title: string;
      deadline: string;
      status: string;
      assignee: string;
      workspace: string;
    }[];
  };
}

// ============ R3.2：合同与回款（轻量财务） ============

export type PaymentNodeStatus = 'paid' | 'overdue' | 'pending';

export interface PaymentNode {
  id: string;
  workspaceId: string;
  name: string;
  amount: number;
  dueDate: string | null;
  paidAt: string | null;
  note: string;
  order: number;
  status: PaymentNodeStatus;
}

export interface ContractInfo {
  workspaceId: string;
  workspaceName: string;
  clientName: string;
  contractNo: string;
  contractAmount: number | null;
  nodes: PaymentNode[];
  summary: {
    planned: number;
    received: number;
    progress: number | null;
  };
}

// 项目人力成本聚合（PM/Admin 可见）
export interface ProjectCostSummary {
  totalHours: number;
  totalCost: number;
  unpricedHours: number;
  byMonth: { month: string; hours: number; cost: number }[];
  byMember: {
    userId: string;
    name: string;
    avatar: string | null;
    department: string;
    rate: number | null;
    hours: number;
    cost: number;
    priced: boolean;
  }[];
}

// ============ 报表中心（R3.3：周报/月报/三维工时透视） ============

export interface ReportProject {
  id: string;
  name: string;
  stage: string;
  stageChanges: string[]; // 周期内流入的阶段（按时间序，来自审计日志）
  clientName: string;
  contractAmount: number | null;
  tasks: { total: number; created: number; completed: number; overdue: number };
  milestones: { total: number; due: number; dueDone: number; overdue: number };
  hours: { total: number; members: { userId: string; name: string; department: string; hours: number }[] };
  effort: { estimated: number; spent: number; deviation: number | null };
  risks: {
    overdueTasks: { label: string; title: string; assignee: string; deadline: string }[];
    overdueMilestones: number;
  };
  payment: { planned: number; received: number; receivedInPeriod: number; dueInPeriod: number; progress: number | null };
}

export interface PeriodReport {
  kind: 'week' | 'month';
  period: { from: string; to: string; label: string };
  scope: { workspaceId: string; name: string } | null;
  generatedAt: string;
  summary: {
    projectCount: number;
    activeCount: number;
    tasksCreated: number;
    tasksCompleted: number;
    overdueTasks: number;
    totalHours: number;
    atRiskCount: number;
    stageFunnel: { stage: string; count: number }[];
    laborCost: number; // 周期工时 × 主属部门单价
    unCostedHours: number; // 部门未设单价的工时
    paymentReceivedInPeriod: number;
    paymentDueInPeriod: number;
    topMembers: { userId: string; name: string; department: string; hours: number }[];
  };
  projects: ReportProject[];
}

export interface HoursMatrix {
  from: string;
  to: string;
  generatedAt: string;
  columns: { id: string; name: string; total: number }[];
  rows: {
    name: string;
    members: { userId: string; name: string; cells: Record<string, number>; total: number }[];
    subtotal: number;
  }[];
  totalHours: number;
}

// ============ 审计日志（P6-C） ============

export interface AuditLog {
  id: string;
  actorId: string | null;
  actor: { id: string; name: string; avatar: string | null; email: string } | null;
  action: string;
  target: string;
  ip: string | null;
  userAgent: string | null;
  workspaceId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

// ============ 产品线 / 版本（P3） ============
// 层级：Product（产品线）→ Workspace（项目）→ Task

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  workspaceCount: number;
  versionCount: number;
  // 当前用户在该产品线下的最高角色（决定产品页写权限）
  role: WsRole | null;
}

// 产品详情（含关联工作区 + 当前用户在每个工作区的角色）
export interface ProductWorkspaceLink {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  stage?: WorkspaceStage; // R2.2：项目生命周期阶段
  role: WsRole | null; // null = 非我所属的工作区（别人关联进来的）
}

export interface ProductDetail {
  id: string;
  name: string;
  slug: string;
  description: string;
  versionCount: number;
  role: WsRole | null;
  workspaces: ProductWorkspaceLink[];
}

// 产品版本
export type ProductVersionStatus = 'planning' | 'in_progress' | 'released' | 'archived';

export interface ProductVersion {
  id: string;
  name: string;
  description: string;
  releaseNotes: string; // P4-2：发布说明
  status: ProductVersionStatus;
  startDate: string | null;
  releaseDate: string | null;
  order: number;
  taskCount: number;
  createdAt: string;
  updatedAt: string;
}

// 跨工作区任务（产品视图用，额外带 workspace / productVersion）
export interface ProductTaskItem extends TaskItem {
  workspace?: { id: string; name: string };
  productVersion?: { id: string; name: string; status: string } | null;
}

// 跨工作区成员负荷聚合
export interface ProductMemberSummary {
  userId: string;
  name: string;
  avatar: string | null;
  email: string;
  role: WsRole;
  workspaces: { id: string; name: string; role: string }[];
  total: number;
  inProgress: number;
  completed: number;
  overdue: number;
}

// 跨工作区 KPI 聚合
export interface ProductStats {
  total: number;
  completed: number;
  inProgress: number;
  overdue: number;
  completionRate: number;
  milestones: number;
  milestonesDone: number;
  milestoneRate: number;
  byWorkspace: {
    id: string;
    name: string;
    total: number;
    completed: number;
    inProgress: number;
    overdue: number;
    milestones: number;
    milestonesDone: number;
    completionRate: number;
  }[];
  byVersion: {
    id: string;
    name: string;
    status: string;
    releaseDate: string | null;
    total: number;
    completed: number;
    completionRate: number;
  }[];
}
