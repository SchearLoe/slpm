import { Router } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';

/**
 * R3.3：报表中心 —— 周报 / 月报自动生成 +「项目 × 部门 × 人」三维工时透视 + xlsx/pdf 导出。
 *
 * 授权口径（对齐 R2.4 / R3.1 / R3.2）：
 *  - 全局报表（全部项目）：executive / system_admin；
 *  - 项目报表（指定 workspaceId）：该项目 admin | pm，executive/system_admin 亦可；
 *  - 其余角色 403（工时汇总与经营要素属管理口径数据）。
 *
 * 数据全部来自既有业务表实时聚合（TimeLog / Task / Workspace / PaymentNode / AuditLog / UserDepartment），
 * 不做手工填报；响应带 generatedAt 统计时点。
 *
 * 口径约定：
 *  - 周期：周报 = 锚点日期所在周一 ~ 周日（本地时区）；月报 = 自然月；
 *  - 「周期内完成任务」：当前状态为已完成 且 最后更新时间落在周期内（快照口径，统一覆盖单任务/批量两条完成路径）；
 *  - 工时：TimeLog.date（YYYY-MM-DD 字符串）落在周期内；部门归属按成员主属部门归集（与成本单价同口径）；
 *  - 人力成本：工时 × 成员主属部门单价（部门未设单价 → 未计费，单独提示）；
 *  - 阶段进展：AuditLog(action=workspace_stage_change) 在周期内的流转记录。
 */

const router = Router();

// ============ 周期工具（本地时区） ============

const pad2 = (n: number) => String(n).padStart(2, '0');
const toDateStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** 解析 YYYY-MM-DD 为本地当日 00:00（非法格式抛 400） */
function parseDateStr(s: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ApiError(400, `${field} 格式应为 YYYY-MM-DD`);
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, `${field} 不是有效日期`);
  return d;
}

/** 锚点日期所在周：周一 ~ 周日（本地时区） */
function resolveWeek(anchor: Date): { from: Date; to: Date } {
  const from = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - ((anchor.getDay() + 6) % 7));
  const to = new Date(from);
  to.setDate(to.getDate() + 6);
  return { from, to };
}

/** 锚点月份：自然月首日 ~ 末日 */
function resolveMonth(anchor: Date): { from: Date; to: Date } {
  const from = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const to = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  return { from, to };
}

// ============ 授权 ============

async function getRole(userId: string): Promise<string | null> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  return me?.role ?? null;
}

function isExecutiveRole(role: string | null): boolean {
  return role === 'executive' || role === 'system_admin';
}

/**
 * 报表访问授权：
 *  - workspaceId 缺省 → 全局报表，仅 executive/system_admin；
 *  - 指定 workspaceId → executive/system_admin 或该项目 admin/pm。
 */
async function assertReportAccess(userId: string, workspaceId?: string): Promise<void> {
  const role = await getRole(userId);
  if (isExecutiveRole(role)) return;
  if (!workspaceId) throw new ApiError(403, '全局报表仅高管与系统管理员可查看');
  const m = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  if (!m || (m.role !== 'admin' && m.role !== 'pm')) {
    throw new ApiError(403, '项目报表仅该项目 PM/管理员（或高管）可查看');
  }
}

// ============ 报表聚合 ============

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

interface Period {
  from: Date;
  to: Date;
  label: string;
}

async function buildReport(
  userId: string,
  kind: 'week' | 'month',
  anchorInput: { date?: string; month?: string },
  workspaceId?: string,
): Promise<Record<string, unknown>> {
  await assertReportAccess(userId, workspaceId);

  const now = new Date();
  const period: Period =
    kind === 'week'
      ? (() => {
          const { from, to } = resolveWeek(anchorInput.date ? parseDateStr(anchorInput.date, 'date') : now);
          return { from, to, label: `${toDateStr(from)} ~ ${toDateStr(to)}` };
        })()
      : (() => {
          const { from, to } = resolveMonth(anchorInput.month ? parseDateStr(`${anchorInput.month}-01`, 'month') : now);
          return { from, to, label: `${anchorInput.month ?? `${from.getFullYear()}-${pad2(from.getMonth() + 1)}`}` };
        })();

  const fromStr = toDateStr(period.from);
  const toStr = toDateStr(period.to);
  const toEnd = new Date(period.to.getFullYear(), period.to.getMonth(), period.to.getDate() + 1); // 末日 24:00（含当日）

  // ---- 取数（一次并行） ----
  const wsWhere = workspaceId ? { id: workspaceId } : {};
  const [workspaces, tasks, logs, userDepartments, paymentNodes, stageChanges] = await Promise.all([
    prisma.workspace.findMany({
      where: wsWhere,
      select: {
        id: true, name: true, stage: true, stageChangedAt: true,
        clientName: true, contractNo: true, contractAmount: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.task.findMany({
      where: { archived: false, ...(workspaceId ? { workspaceId } : {}) },
      select: {
        id: true, number: true, title: true, workspaceId: true, status: true,
        deadline: true, milestone: true, estimatedHours: true, spentHours: true,
        createdAt: true, updatedAt: true,
        assignee: { select: { name: true } },
      },
    }),
    prisma.timeLog.findMany({
      where: { date: { gte: fromStr, lte: toStr }, ...(workspaceId ? { workspaceId } : {}) },
      select: { workspaceId: true, userId: true, hours: true },
    }),
    prisma.userDepartment.findMany({
      where: { department: { archivedAt: null } },
      select: { userId: true, isPrimary: true, department: { select: { id: true, name: true, costRate: true } } },
    }),
    prisma.paymentNode.findMany({
      where: workspaceId ? { workspaceId } : {},
      select: { workspaceId: true, amount: true, dueDate: true, paidAt: true },
    }),
    prisma.auditLog.findMany({
      where: {
        action: 'workspace_stage_change',
        createdAt: { gte: period.from, lt: toEnd },
        ...(workspaceId ? { workspaceId } : {}),
      },
      select: { workspaceId: true, createdAt: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const wsIds = new Set(workspaces.map((w) => w.id));
  const wsNameById = new Map(workspaces.map((w) => [w.id, w.name]));

  // 成员主属部门（与成本单价同口径：isPrimary 优先，否则取第一条）
  const primaryDept = new Map<string, { id: string; name: string; costRate: number | null }>();
  for (const ud of userDepartments) {
    if (!primaryDept.has(ud.userId) || ud.isPrimary) {
      primaryDept.set(ud.userId, { id: ud.department.id, name: ud.department.name, costRate: ud.department.costRate ?? null });
    }
  }

  // 工时归集：按人 / 按项目
  const hoursByUser = new Map<string, number>();
  const hoursByWs = new Map<string, number>();
  const hoursByWsUser = new Map<string, number>(); // `${wsId}:${userId}`
  for (const l of logs) {
    if (!wsIds.has(l.workspaceId)) continue;
    hoursByUser.set(l.userId, (hoursByUser.get(l.userId) ?? 0) + l.hours);
    hoursByWs.set(l.workspaceId, (hoursByWs.get(l.workspaceId) ?? 0) + l.hours);
    hoursByWsUser.set(`${l.workspaceId}:${l.userId}`, (hoursByWsUser.get(`${l.workspaceId}:${l.userId}`) ?? 0) + l.hours);
  }

  // 周期内有工时/任务的成员 → 补姓名
  const memberIds = [...new Set(logs.map((l) => l.userId))];
  const memberRows = memberIds.length
    ? await prisma.user.findMany({ where: { id: { in: memberIds } }, select: { id: true, name: true } })
    : [];
  const memberName = new Map(memberRows.map((u) => [u.id, u.name]));

  // ---- 逐项目聚合 ----
  const projects = workspaces.map((w) => {
    const ts = tasks.filter((t) => t.workspaceId === w.id);
    const total = ts.length;
    const created = ts.filter((t) => t.createdAt >= period.from && t.createdAt < toEnd).length;
    // 快照口径：当前已完成且周期内有更新（覆盖单任务完成 / 批量改状态两条路径）
    const completed = ts.filter((t) => t.status === '已完成' && t.updatedAt >= period.from && t.updatedAt < toEnd).length;
    const overdueList = ts
      .filter((t) => t.deadline && t.deadline < now && t.status !== '已完成')
      .sort((a, b) => (a.deadline!.getTime() ?? 0) - (b.deadline!.getTime() ?? 0));
    const milestones = ts.filter((t) => t.milestone);
    const milestonesDue = milestones.filter((t) => t.deadline && t.deadline >= period.from && t.deadline < toEnd);
    const milestonesDueDone = milestonesDue.filter((t) => t.status === '已完成').length;
    const milestonesOverdue = milestones.filter((t) => t.deadline && t.deadline < now && t.status !== '已完成').length;
    const estimated = ts.reduce((s, t) => s + (t.estimatedHours ?? 0), 0);
    const spent = ts.reduce((s, t) => s + t.spentHours, 0);

    // 周期内该项目工时（按成员）
    const wsMemberHours = new Map<string, number>();
    for (const [key, h] of hoursByWsUser) {
      const [wsId, uid] = key.split(':');
      if (wsId === w.id) wsMemberHours.set(uid, (wsMemberHours.get(uid) ?? 0) + h);
    }
    const wsHours = round1(hoursByWs.get(w.id) ?? 0);

    // R3.2：回款
    const nodes = paymentNodes.filter((n) => n.workspaceId === w.id);
    const planned = nodes.reduce((s, n) => s + n.amount, 0);
    const received = nodes.filter((n) => n.paidAt).reduce((s, n) => s + n.amount, 0);
    const receivedInPeriod = nodes
      .filter((n) => n.paidAt && n.paidAt >= period.from && n.paidAt < toEnd)
      .reduce((s, n) => s + n.amount, 0);
    const dueInPeriod = nodes
      .filter((n) => !n.paidAt && n.dueDate && n.dueDate >= period.from && n.dueDate < toEnd)
      .reduce((s, n) => s + n.amount, 0);

    // 周期内阶段流转（audit metadata: { from, to }）
    const changes = stageChanges
      .filter((c) => c.workspaceId === w.id)
      .map((c) => (c.metadata as { to?: string } | null)?.to ?? '')
      .filter(Boolean);

    return {
      id: w.id,
      name: w.name,
      stage: w.stage,
      stageChanges: changes, // 周期内流入的阶段（按时间序）
      clientName: w.clientName || '',
      contractAmount: w.contractAmount,
      tasks: { total, created, completed, overdue: overdueList.length },
      milestones: { total: milestones.length, due: milestonesDue.length, dueDone: milestonesDueDone, overdue: milestonesOverdue },
      hours: {
        total: wsHours,
        members: [...wsMemberHours.entries()]
          .map(([uid, h]) => ({ userId: uid, name: memberName.get(uid) ?? '未知', department: primaryDept.get(uid)?.name ?? '未分配部门', hours: round1(h) }))
          .sort((a, b) => b.hours - a.hours),
      },
      effort: { estimated: round1(estimated), spent: round1(spent), deviation: estimated > 0 ? Math.round((spent / estimated) * 100) : null },
      risks: {
        overdueTasks: overdueList.slice(0, 5).map((t) => ({
          label: t.number ? `T-${t.number}` : '',
          title: t.title,
          assignee: t.assignee?.name ?? '未指派',
          deadline: t.deadline,
        })),
        overdueMilestones: milestonesOverdue,
      },
      payment: { planned: round2(planned), received: round2(received), receivedInPeriod: round2(receivedInPeriod), dueInPeriod: round2(dueInPeriod), progress: planned > 0 ? Math.round((received / planned) * 100) : null },
    };
  });

  // ---- 全局成员工时 Top（导出/摘要用）----
  const topMembers = [...hoursByUser.entries()]
    .map(([uid, h]) => ({ userId: uid, name: memberName.get(uid) ?? '未知', department: primaryDept.get(uid)?.name ?? '未分配部门', hours: round1(h) }))
    .sort((a, b) => b.hours - a.hours);

  // ---- 月报成本（周期工时 × 主属部门单价）----
  let laborCost = 0;
  let unCostedHours = 0;
  for (const l of logs) {
    if (!wsIds.has(l.workspaceId)) continue;
    const rate = primaryDept.get(l.userId)?.costRate ?? null;
    if (rate === null) unCostedHours += l.hours;
    else laborCost += l.hours * rate;
  }

  // ---- 风险项目计数（对齐驾驶舱口径）----
  const atRisk = projects.filter((p) => p.tasks.overdue > 0 || (p.effort.deviation ?? 0) > 100 || p.milestones.overdue > 0).length;

  // ---- 汇总 ----
  const byStage = new Map<string, number>();
  for (const w of workspaces) byStage.set(w.stage, (byStage.get(w.stage) ?? 0) + 1);
  const closedCount = byStage.get('关闭') ?? 0;

  const summary = {
    projectCount: workspaces.length,
    activeCount: workspaces.length - closedCount,
    tasksCreated: projects.reduce((s, p) => s + p.tasks.created, 0),
    tasksCompleted: projects.reduce((s, p) => s + p.tasks.completed, 0),
    overdueTasks: projects.reduce((s, p) => s + p.tasks.overdue, 0),
    totalHours: round1([...hoursByWs.values()].reduce((s, v) => s + v, 0)),
    atRiskCount: atRisk,
    stageFunnel: [...byStage.entries()].map(([stage, count]) => ({ stage, count })),
    laborCost: round2(laborCost),
    unCostedHours: round1(unCostedHours),
    paymentReceivedInPeriod: round2(projects.reduce((s, p) => s + p.payment.receivedInPeriod, 0)),
    paymentDueInPeriod: round2(projects.reduce((s, p) => s + p.payment.dueInPeriod, 0)),
    topMembers: topMembers.slice(0, 10),
  };

  return {
    kind, // 'week' | 'month'
    period: { from: fromStr, to: toStr, label: period.label },
    scope: workspaceId ? { workspaceId, name: wsNameById.get(workspaceId) ?? '' } : null,
    generatedAt: now.toISOString(),
    summary,
    projects,
  };
}

// ---- 路由：周报 / 月报 ----

const periodQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  workspaceId: z.string().min(1).optional(),
});

router.get(
  '/weekly',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = periodQuery.safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());
    if (parsed.data.month) throw new ApiError(400, '周报接口不接受 month 参数');
    res.json({ report: await buildReport(req.user!.sub, 'week', { date: parsed.data.date }, parsed.data.workspaceId) });
  }),
);

router.get(
  '/monthly',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = periodQuery.safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());
    if (parsed.data.date) throw new ApiError(400, '月报接口不接受 date 参数');
    res.json({ report: await buildReport(req.user!.sub, 'month', { month: parsed.data.month }, parsed.data.workspaceId) });
  }),
);

// ---- 路由：项目 × 部门 × 人 三维工时透视 ----

router.get(
  '/hours-matrix',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        workspaceId: z.string().min(1).optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());
    await assertReportAccess(req.user!.sub, parsed.data.workspaceId);

    const now = new Date();
    // 默认窗口：本月
    const { from, to } = resolveMonth(now);
    const fromDate = parsed.data.from ? parseDateStr(parsed.data.from, 'from') : from;
    const toDate = parsed.data.to ? parseDateStr(parsed.data.to, 'to') : to;
    if (toDate < fromDate) throw new ApiError(400, 'to 不能早于 from');
    const fromStr = toDateStr(fromDate);
    const toStr = toDateStr(toDate);

    const wsWhere = parsed.data.workspaceId ? { id: parsed.data.workspaceId } : {};
    const [workspaces, logs, userDepartments] = await Promise.all([
      prisma.workspace.findMany({
        where: wsWhere,
        select: { id: true, name: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.timeLog.findMany({
        where: { date: { gte: fromStr, lte: toStr }, ...(parsed.data.workspaceId ? { workspaceId: parsed.data.workspaceId } : {}) },
        select: { workspaceId: true, userId: true, hours: true },
      }),
      prisma.userDepartment.findMany({
        where: { department: { archivedAt: null } },
        select: { userId: true, isPrimary: true, department: { select: { id: true, name: true } } },
      }),
    ]);

    // 主属部门归集（一人一行，合计可加总）
    const primaryDept = new Map<string, { id: string; name: string }>();
    for (const ud of userDepartments) {
      if (!primaryDept.has(ud.userId) || ud.isPrimary) {
        primaryDept.set(ud.userId, { id: ud.department.id, name: ud.department.name });
      }
    }

    const memberIds = [...new Set(logs.map((l) => l.userId))];
    const memberRows = memberIds.length
      ? await prisma.user.findMany({ where: { id: { in: memberIds } }, select: { id: true, name: true } })
      : [];
    const memberName = new Map(memberRows.map((u) => [u.id, u.name]));

    // columns：范围内全部项目（按工时降序，无工时项目保持名称序在后）
    const wsHours = new Map<string, number>();
    for (const l of logs) {
      if (!workspaces.some((w) => w.id === l.workspaceId)) continue;
      wsHours.set(l.workspaceId, (wsHours.get(l.workspaceId) ?? 0) + l.hours);
    }
    const columns = [...workspaces]
      .sort((a, b) => (wsHours.get(b.id) ?? 0) - (wsHours.get(a.id) ?? 0))
      .map((w) => ({ id: w.id, name: w.name, total: round1(wsHours.get(w.id) ?? 0) }));

    // rows：部门 → 成员 → 各项目工时
    interface MemberRow { userId: string; name: string; cells: Record<string, number>; total: number }
    const deptMap = new Map<string, { name: string; members: Map<string, MemberRow> }>();
    for (const l of logs) {
      if (!workspaces.some((w) => w.id === l.workspaceId)) continue;
      const dept = primaryDept.get(l.userId) ?? { id: '__none__', name: '未分配部门' };
      const d = deptMap.get(dept.id) ?? { name: dept.name, members: new Map<string, MemberRow>() };
      const m = d.members.get(l.userId) ?? { userId: l.userId, name: memberName.get(l.userId) ?? '未知', cells: {}, total: 0 };
      m.cells[l.workspaceId] = round1((m.cells[l.workspaceId] ?? 0) + l.hours);
      m.total = round1(m.total + l.hours);
      d.members.set(l.userId, m);
      deptMap.set(dept.id, d);
    }
    const rows = [...deptMap.values()]
      .map((d) => {
        const members = [...d.members.values()].sort((a, b) => b.total - a.total);
        return { name: d.name, members, subtotal: round1(members.reduce((s, m) => s + m.total, 0)) };
      })
      .sort((a, b) => b.subtotal - a.subtotal);

    res.json({
      from: fromStr,
      to: toStr,
      generatedAt: now.toISOString(),
      columns,
      rows,
      totalHours: round1(logs.reduce((s, l) => s + (workspaces.some((w) => w.id === l.workspaceId) ? l.hours : 0), 0)),
    });
  }),
);

export default router;

// ============ 导出（xlsx / pdf） ============

// PDF 中文字体候选（Windows 优先；TTC 集合在 pdfkit 0.21 下不支持子集化，仅用单体 TTF）
const PDF_FONT_CANDIDATES = [
  'C:/Windows/Fonts/msyh.ttf',
  'C:/Windows/Fonts/simhei.ttf',
  'C:/Windows/Fonts/Deng.ttf',
  'C:/Windows/Fonts/simfang.ttf',
  'C:/Windows/Fonts/simkai.ttf',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/System/Library/Fonts/PingFang.ttc',
];

function resolvePdfFont(): string {
  const env = process.env.REPORT_PDF_FONT;
  const candidates = env ? [env, ...PDF_FONT_CANDIDATES] : PDF_FONT_CANDIDATES;
  // 同步探测文件存在性（找不到字体属于配置问题，直接 500 给出明确指引）
  for (const f of candidates) {
    try {
      fs.accessSync(f);
      return f;
    } catch {
      /* 尝试下一个候选 */
    }
  }
  throw new ApiError(500, '未找到可用的中文字体（已尝试系统常见字体），可设置环境变量 REPORT_PDF_FONT 指定 TTF 字体路径');
}

const money = (v: number) => v.toLocaleString('zh-CN');

type PdfDoc = InstanceType<typeof PDFDocument>;

/** 手工表格绘制（pdfkit 无表格组件）：返回结束 y。字体由调用方预先 doc.font() 设置。 */
function drawTable(
  doc: PdfDoc,
  opts: { x: number; y: number; widths: number[]; header: string[]; rows: string[][]; fontSize?: number; rowHeight?: number },
): number {
  const { x, y, widths, header, rows } = opts;
  const fontSize = opts.fontSize ?? 8.5;
  const rowHeight = opts.rowHeight ?? 18;
  const totalW = widths.reduce((s, w) => s + w, 0);

  let cy = y;
  const drawRow = (cells: string[], isHeader: boolean) => {
    // 表头底色 / 隔行斑马纹
    if (isHeader) {
      doc.rect(x, cy, totalW, rowHeight).fill('#2f3b4c');
    } else if ((Math.floor((cy - y) / rowHeight)) % 2 === 1) {
      doc.rect(x, cy, totalW, rowHeight).fill('#f1f5f9');
    }
    let cx = x;
    doc.fillColor(isHeader ? '#ffffff' : '#1e293b');
    doc.fontSize(fontSize);
    cells.forEach((text, i) => {
      const w = widths[i];
      doc.text(text ?? '', cx + 3, cy + (rowHeight - fontSize) / 2 - 1, { width: w - 6, height: rowHeight, ellipsis: true, lineBreak: false });
      cx += w;
    });
    // 行分隔线
    doc.moveTo(x, cy + rowHeight).lineTo(x + totalW, cy + rowHeight).lineWidth(0.5).strokeColor('#cbd5e1').stroke();
    cy += rowHeight;
  };

  drawRow(header, true);
  for (const r of rows) drawRow(r, false);
  // 外框
  doc.rect(x, y, totalW, cy - y).lineWidth(1).strokeColor('#94a3b8').stroke();
  return cy;
}

function buildPeriodTitle(kind: 'week' | 'month', periodLabel: string, scopeName: string | null, kind2?: 'hours'): { title: string; sub: string } {
  const base = kind2 === 'hours' ? '工时三维透视表' : kind === 'week' ? '项目周报' : '项目月报';
  const scope = scopeName ? ` · ${scopeName}` : ' · 全部项目';
  return { title: `SLPM ${base}`, sub: `统计周期 ${periodLabel}${scope}` };
}

async function exportWeeklyMonthlyPdf(kind: 'week' | 'month', report: Record<string, unknown>, res: import('express').Response): Promise<void> {
  const r = report as {
    period: { label: string };
    scope: { name: string } | null;
    generatedAt: string;
    summary: {
      projectCount: number; activeCount: number; tasksCreated: number; tasksCompleted: number; overdueTasks: number;
      totalHours: number; atRiskCount: number; laborCost: number; unCostedHours: number;
      paymentReceivedInPeriod: number; paymentDueInPeriod: number;
      topMembers: { name: string; department: string; hours: number }[];
    };
    projects: {
      name: string; stage: string; stageChanges: string[]; clientName: string;
      tasks: { created: number; completed: number; overdue: number };
      milestones: { due: number; dueDone: number; overdue: number };
      hours: { total: number; members: { name: string; department: string; hours: number }[] };
      effort: { estimated: number; spent: number; deviation: number | null };
      payment: { receivedInPeriod: number; dueInPeriod: number };
      risks: { overdueTasks: { label: string; title: string; assignee: string; deadline: Date | string }[]; overdueMilestones: number };
    }[];
  };

  const fontPath = resolvePdfFont();
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  const filename = kind === 'week' ? 'weekly-report' : 'monthly-report';
  res.setHeader('Content-Disposition', `attachment; filename="${filename}-${r.period.label.slice(0, 10)}.pdf"`);
  doc.pipe(res);
  doc.font(fontPath);

  const { title, sub } = buildPeriodTitle(kind, r.period.label, r.scope?.name ?? null);
  doc.fontSize(18).fillColor('#0f172a').text(title, 40, 40);
  doc.fontSize(10).fillColor('#475569').text(`${sub} · 统计时点 ${r.generatedAt.replace('T', ' ').slice(0, 19)}`, 40, doc.y + 2);
  doc.moveTo(40, doc.y + 8).lineTo(555, doc.y + 8).lineWidth(1.5).strokeColor('#2f3b4c').stroke();
  let y = doc.y + 20;

  // 摘要段
  const kpi = [
    `项目 ${r.summary.projectCount}（在营 ${r.summary.activeCount}）`,
    `新增任务 ${r.summary.tasksCreated}`,
    `完成任务 ${r.summary.tasksCompleted}`,
    `周期工时 ${r.summary.totalHours} h`,
    `逾期任务 ${r.summary.overdueTasks}`,
    `风险项目 ${r.summary.atRiskCount}`,
    `人力成本 ${money(r.summary.laborCost)} 元`,
    `回款到账 ${money(r.summary.paymentReceivedInPeriod)} 元`,
  ];
  doc.fontSize(9.5).fillColor('#334155').text(kpi.join('　|　'), 40, y, { width: 515 });
  y = doc.y + 14;

  // 项目进展表
  doc.fontSize(12).fillColor('#0f172a').text('项目进展', 40, y);
  y = doc.y + 8;
  y = drawTable(
    doc,
    {
      x: 40,
      y,
      widths: [104, 44, 34, 34, 46, 84, 42, 44, 84],
      header: ['项目', '阶段', '新增', '完成', '工时(h)', '里程碑(到期/达成/逾期)', '逾期任务', '工时偏差', '回款(到账/到期未回)'],
      rows: r.projects.map((p) => [
        p.name, p.stage + (p.stageChanges.length ? `→${p.stageChanges[p.stageChanges.length - 1]}` : ''),
        String(p.tasks.created), String(p.tasks.completed), String(p.hours.total),
        `${p.milestones.due}/${p.milestones.dueDone}/${p.milestones.overdue}`,
        String(p.tasks.overdue),
        p.effort.deviation === null ? '—' : `${p.effort.deviation}%`,
        `${money(p.payment.receivedInPeriod)}/${money(p.payment.dueInPeriod)}`,
      ]),
    },
  );
  y += 16;

  // 成员工时 Top 10
  doc.fontSize(12).fillColor('#0f172a').text('成员工时 Top 10', 40, y);
  y = doc.y + 8;
  y = drawTable(
    doc,
    {
      x: 40,
      y,
      widths: [80, 220, 100, 115],
      header: ['成员', '部门', '工时(h)', '占比'],
      fontSize: 9,
      rows: r.summary.topMembers.map((m, i) => [
        `${i + 1}. ${m.name}`, m.department, String(m.hours),
        r.summary.totalHours > 0 ? `${Math.round((m.hours / r.summary.totalHours) * 100)}%` : '—',
      ]),
    },
  );
  y += 16;

  // 风险：逾期任务
  const overdueRows = r.projects.flatMap((p) => p.risks.overdueTasks.map((t) => [t.label || '—', t.title, p.name, t.assignee, new Date(t.deadline).toLocaleDateString('zh-CN')]));
  if (overdueRows.length > 0) {
    doc.fontSize(12).fillColor('#0f172a').text('风险 · 逾期任务', 40, y);
    y = doc.y + 8;
    y = drawTable(
      doc,
      {
        x: 40,
        y,
        widths: [50, 220, 120, 60, 65],
        header: ['编号', '任务', '项目', '负责人', '截止'],
        fontSize: 8.5,
        rows: overdueRows.slice(0, 12),
      },
    );
  }

  // 口径说明（页脚）
  const pages = doc.bufferedPageRange();
  for (let i = pages.start; i < pages.start + pages.count; i++) {
    doc.switchToPage(i);
    doc.font(fontPath).fontSize(7.5).fillColor('#94a3b8').text(
      '口径：周期内完成 = 当前已完成且周期内有更新；工时按 TimeLog 日粒度；部门/成本按成员主属部门归集；里程碑逾期截至统计时点。本报表由 SLPM 自动生成。',
      40,
      doc.page.height - 46,
      { width: 515, lineBreak: false },
    );
  }
  doc.end();
  await new Promise<void>((resolve) => doc.on('end', () => resolve()));
}

async function exportHoursPdf(
  data: { from: string; to: string; generatedAt: string; columns: { id: string; name: string; total: number }[]; rows: { name: string; members: { userId: string; name: string; cells: Record<string, number>; total: number }[]; subtotal: number }[]; totalHours: number },
  res: import('express').Response,
): Promise<void> {
  const fontPath = resolvePdfFont();
  const doc = new PDFDocument({ size: 'A4', margin: 30, bufferPages: true, layout: 'landscape' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="hours-matrix-${data.from}~${data.to}.pdf"`);
  doc.pipe(res);
  doc.font(fontPath);

  doc.fontSize(18).fillColor('#0f172a').text('SLPM 工时三维透视表（项目 × 部门 × 人）', 30, 30);
  doc.fontSize(10).fillColor('#475569').text(`统计周期 ${data.from} ~ ${data.to} · 合计 ${data.totalHours} h · 统计时点 ${data.generatedAt.replace('T', ' ').slice(0, 19)}`, 30, doc.y + 2);
  doc.moveTo(30, doc.y + 8).lineTo(doc.page.width - 30, doc.y + 8).lineWidth(1.5).strokeColor('#2f3b4c').stroke();
  const y0 = doc.y + 18;

  // 列宽：部门 70 + 成员 72 + 项目列均分 + 合计 52（横版可用 812-60=752）
  const usable = doc.page.width - 60;
  const fixed = 70 + 72 + 52;
  const nCols = Math.max(1, data.columns.length);
  const colW = Math.max(46, Math.floor((usable - fixed) / nCols));
  const widths = [70, 72, ...data.columns.map(() => colW), 52];
  const header = ['部门', '成员', ...data.columns.map((c) => c.name), '合计'];
  const rows: string[][] = [];
  for (const d of data.rows) {
    for (const m of d.members) {
      rows.push([
        d.name, m.name,
        ...data.columns.map((c) => (m.cells[c.id] ? String(m.cells[c.id]) : '')),
        String(m.total),
      ]);
    }
    // 部门小计行
    rows.push([
      `${d.name} 小计`, '',
      ...data.columns.map((c) => {
        const s = d.members.reduce((acc, m) => acc + (m.cells[c.id] ?? 0), 0);
        return s ? String(round1(s)) : '';
      }),
      String(d.subtotal),
    ]);
  }
  drawTable(doc, { x: 30, y: y0, widths, header, rows, fontSize: Math.min(9, 7.5 + (data.columns.length <= 4 ? 1.5 : 0)), rowHeight: 16 });


  const pages = doc.bufferedPageRange();
  for (let i = pages.start; i < pages.start + pages.count; i++) {
    doc.switchToPage(i);
    doc.font(fontPath).fontSize(7.5).fillColor('#94a3b8').text(
      '口径：工时按 TimeLog 日粒度落在统计周期内；部门按成员主属部门归集（一人一行，合计可加总）；空白 = 周期内该成员在该项目无工时记录。',
      30,
      doc.page.height - 40,
      { width: usable, lineBreak: false },
    );
  }
  doc.end();
  await new Promise<void>((resolve) => doc.on('end', () => resolve()));
}

type ReportExportRow = Record<string, unknown>;

function weeklyMonthlySheets(wb: ExcelJS.Workbook, kind: 'week' | 'month', r: {
  period: { label: string };
  scope: { name: string } | null;
  summary: ReportExportRow;
  projects: ReportExportRow[];
}): void {
  const s = r.summary as {
    projectCount: number; activeCount: number; tasksCreated: number; tasksCompleted: number; overdueTasks: number;
    totalHours: number; atRiskCount: number; laborCost: number; unCostedHours: number;
    paymentReceivedInPeriod: number; paymentDueInPeriod: number;
  };

  const meta = wb.addWorksheet('报表信息');
  meta.columns = [{ header: '项', key: 'k', width: 16 }, { header: '值', key: 'v', width: 50 }];
  const metaRows: [string, string | number][] = [
    ['报表类型', kind === 'week' ? '项目周报' : '项目月报'],
    ['统计周期', r.period.label],
    ['统计范围', r.scope?.name ?? '全部项目'],
    ['项目数', `${s.projectCount}（在营 ${s.activeCount}）`],
    ['新增任务', s.tasksCreated],
    ['完成任务', s.tasksCompleted],
    ['逾期任务', s.overdueTasks],
    ['周期工时(h)', s.totalHours],
    ['风险项目', s.atRiskCount],
    ['人力成本(元)', s.laborCost],
    ['未计费工时(h)', s.unCostedHours],
    ['本期回款到账(元)', s.paymentReceivedInPeriod],
    ['本期到期未回(元)', s.paymentDueInPeriod],
  ];
  for (const [k, v] of metaRows) meta.addRow({ k, v });
  meta.getRow(1).font = { bold: true };

  const sheet = wb.addWorksheet('项目进展');
  sheet.columns = [
    { header: '项目', key: 'name', width: 22 },
    { header: '阶段', key: 'stage', width: 12 },
    { header: '本期阶段变更', key: 'stageChange', width: 16 },
    { header: '客户', key: 'client', width: 16 },
    { header: '合同额(元)', key: 'contract', width: 14 },
    { header: '新增任务', key: 'created', width: 10 },
    { header: '完成任务', key: 'completed', width: 10 },
    { header: '逾期任务', key: 'overdue', width: 10 },
    { header: '里程碑到期', key: 'mDue', width: 11 },
    { header: '里程碑达成', key: 'mDone', width: 11 },
    { header: '里程碑逾期', key: 'mOverdue', width: 11 },
    { header: '周期工时(h)', key: 'hours', width: 12 },
    { header: '预估工时(h)', key: 'estimated', width: 12 },
    { header: '工时偏差%', key: 'deviation', width: 10 },
    { header: '本期回款(元)', key: 'paid', width: 14 },
    { header: '本期到期未回(元)', key: 'dueUnpaid', width: 16 },
  ];
  for (const p of r.projects as Array<{
    name: string; stage: string; stageChanges: string[]; clientName: string; contractAmount: number | null;
    tasks: { created: number; completed: number; overdue: number };
    milestones: { due: number; dueDone: number; overdue: number };
    hours: { total: number };
    effort: { estimated: number; deviation: number | null };
    payment: { receivedInPeriod: number; dueInPeriod: number };
  }>) {
    sheet.addRow({
      name: p.name,
      stage: p.stage,
      stageChange: p.stageChanges.length ? `→ ${p.stageChanges.join(' → ')}` : '',
      client: p.clientName,
      contract: p.contractAmount ?? '',
      created: p.tasks.created,
      completed: p.tasks.completed,
      overdue: p.tasks.overdue,
      mDue: p.milestones.due,
      mDone: p.milestones.dueDone,
      mOverdue: p.milestones.overdue,
      hours: p.hours.total,
      estimated: p.effort.estimated,
      deviation: p.effort.deviation ?? '',
      paid: p.payment.receivedInPeriod,
      dueUnpaid: p.payment.dueInPeriod,
    });
  }
  sheet.getRow(1).font = { bold: true };

  const members = wb.addWorksheet('成员工时');
  members.columns = [
    { header: '项目', key: 'ws', width: 22 },
    { header: '成员', key: 'name', width: 12 },
    { header: '部门', key: 'dept', width: 16 },
    { header: '工时(h)', key: 'hours', width: 10 },
  ];
  for (const p of r.projects as Array<{ name: string; hours: { members: { name: string; department: string; hours: number }[] } }>) {
    for (const m of p.hours.members) members.addRow({ ws: p.name, name: m.name, dept: m.department, hours: m.hours });
  }
  members.getRow(1).font = { bold: true };
}

function hoursSheet(wb: ExcelJS.Workbook, data: {
  from: string; to: string; totalHours: number;
  columns: { id: string; name: string; total: number }[];
  rows: { name: string; members: { userId: string; name: string; cells: Record<string, number>; total: number }[]; subtotal: number }[];
}): void {
  const sheet = wb.addWorksheet('项目×部门×人');
  sheet.columns = [
    { header: '部门', key: 'dept', width: 18 },
    { header: '成员', key: 'member', width: 12 },
    ...data.columns.map((c) => ({ header: c.name, key: c.id, width: Math.max(10, Math.min(20, c.name.length * 2 + 4)) })),
    { header: '合计(h)', key: 'total', width: 10 },
  ];
  for (const d of data.rows) {
    for (const m of d.members) {
      sheet.addRow({
        dept: d.name,
        member: m.name,
        ...Object.fromEntries(data.columns.map((c) => [c.id, m.cells[c.id] ?? ''])),
        total: m.total,
      });
    }
    sheet.addRow({
      dept: `${d.name} 小计`,
      member: '',
      ...Object.fromEntries(data.columns.map((c) => [c.id, round1(d.members.reduce((acc, m) => acc + (m.cells[c.id] ?? 0), 0)) || ''])),
      total: d.subtotal,
    }).font = { bold: true };
  }
  sheet.getRow(1).font = { bold: true };
}

router.get(
  '/export',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({
        type: z.enum(['weekly', 'monthly', 'hours']),
        format: z.enum(['xlsx', 'pdf']),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        workspaceId: z.string().min(1).optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());
    const { type, format, workspaceId } = parsed.data;
    await assertReportAccess(req.user!.sub, workspaceId);

    if (type === 'hours') {
      // 三维透视导出：先取数（与 /hours-matrix 相同口径）
      const now = new Date();
      const { from, to } = resolveMonth(now);
      const fromDate = parsed.data.from ? parseDateStr(parsed.data.from, 'from') : from;
      const toDate = parsed.data.to ? parseDateStr(parsed.data.to, 'to') : to;
      if (toDate < fromDate) throw new ApiError(400, 'to 不能早于 from');
      const fromStr = toDateStr(fromDate);
      const toStr = toDateStr(toDate);

      const wsWhere = workspaceId ? { id: workspaceId } : {};
      const [workspaces, logs, userDepartments] = await Promise.all([
        prisma.workspace.findMany({ where: wsWhere, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
        prisma.timeLog.findMany({
          where: { date: { gte: fromStr, lte: toStr }, ...(workspaceId ? { workspaceId } : {}) },
          select: { workspaceId: true, userId: true, hours: true },
        }),
        prisma.userDepartment.findMany({
          where: { department: { archivedAt: null } },
          select: { userId: true, isPrimary: true, department: { select: { id: true, name: true } } },
        }),
      ]);
      const primaryDept = new Map<string, { id: string; name: string }>();
      for (const ud of userDepartments) {
        if (!primaryDept.has(ud.userId) || ud.isPrimary) {
          primaryDept.set(ud.userId, { id: ud.department.id, name: ud.department.name });
        }
      }
      const memberIds = [...new Set(logs.map((l) => l.userId))];
      const memberRows = memberIds.length
        ? await prisma.user.findMany({ where: { id: { in: memberIds } }, select: { id: true, name: true } })
        : [];
      const memberName = new Map(memberRows.map((u) => [u.id, u.name]));
      const wsHours = new Map<string, number>();
      for (const l of logs) if (workspaces.some((w) => w.id === l.workspaceId)) wsHours.set(l.workspaceId, (wsHours.get(l.workspaceId) ?? 0) + l.hours);
      const columns = [...workspaces]
        .sort((a, b) => (wsHours.get(b.id) ?? 0) - (wsHours.get(a.id) ?? 0))
        .map((w) => ({ id: w.id, name: w.name, total: round1(wsHours.get(w.id) ?? 0) }));
      const deptMap = new Map<string, { name: string; members: Map<string, { userId: string; name: string; cells: Record<string, number>; total: number }> }>();
      for (const l of logs) {
        if (!workspaces.some((w) => w.id === l.workspaceId)) continue;
        const dept = primaryDept.get(l.userId) ?? { id: '__none__', name: '未分配部门' };
        const d = deptMap.get(dept.id) ?? { name: dept.name, members: new Map() };
        const m = d.members.get(l.userId) ?? { userId: l.userId, name: memberName.get(l.userId) ?? '未知', cells: {}, total: 0 };
        m.cells[l.workspaceId] = round1((m.cells[l.workspaceId] ?? 0) + l.hours);
        m.total = round1(m.total + l.hours);
        d.members.set(l.userId, m);
        deptMap.set(dept.id, d);
      }
      const rows = [...deptMap.values()]
        .map((d) => {
          const members = [...d.members.values()].sort((a, b) => b.total - a.total);
          return { name: d.name, members, subtotal: round1(members.reduce((s, m) => s + m.total, 0)) };
        })
        .sort((a, b) => b.subtotal - a.subtotal);
      const data = { from: fromStr, to: toStr, generatedAt: new Date().toISOString(), columns, rows, totalHours: round1(logs.reduce((s, l) => s + (workspaces.some((w) => w.id === l.workspaceId) ? l.hours : 0), 0)) };

      // 导出审计（best-effort）
      writeAudit({ actorId: req.user!.sub, action: 'report_export', target: `工时透视表 ${fromStr}~${toStr} (${format})`, workspaceId: workspaceId ?? null }, req).catch(() => {});

      if (format === 'pdf') {
        await exportHoursPdf(data, res);
        return;
      }
      const wb = new ExcelJS.Workbook();
      wb.creator = 'SLPM';
      wb.created = new Date();
      hoursSheet(wb, data);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="hours-matrix-${encodeURIComponent(`${fromStr}~${toStr}`)}.xlsx"`);
      await wb.xlsx.write(res);
      res.end();
      return;
    }

    // 周报 / 月报导出：复用聚合
    const kind = type === 'weekly' ? 'week' : 'month';
    const report = (await buildReport(req.user!.sub, kind, { date: parsed.data.date, month: parsed.data.month }, workspaceId)) as {
      period: { label: string };
      scope: { name: string } | null;
      summary: ReportExportRow;
      projects: ReportExportRow[];
    };
    writeAudit({ actorId: req.user!.sub, action: 'report_export', target: `${kind === 'week' ? '周报' : '月报'} ${report.period.label} (${format})`, workspaceId: workspaceId ?? null }, req).catch(() => {});

    if (format === 'pdf') {
      await exportWeeklyMonthlyPdf(kind, report as unknown as Record<string, unknown>, res);
      return;
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SLPM';
    wb.created = new Date();
    weeklyMonthlySheets(wb, kind, report);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const filename = kind === 'week' ? 'weekly-report' : 'monthly-report';
    res.setHeader('Content-Disposition', `attachment; filename="${filename}-${encodeURIComponent(report.period.label)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }),
);
