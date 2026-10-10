import { Router, Request } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../middleware/workspace.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';
import { emitToUser } from '../lib/ws.js';

/**
 * R1.1：工时记录与统计。
 *
 * - 登记：成员对任务按日上报（一日可多条），已完成任务默认锁定（PM/Admin 可解锁补录）；
 * - 审批（轻量）：PM/Admin 按人按月批量确认/驳回，驳回后成员可改；
 * - 统计：个人/项目维度月度汇总（工时排行、任务分布、预估偏差）；
 * - 导出：月度工时表 xlsx（exceljs）。
 *
 * date 采用 "YYYY-MM-DD" 字符串存储（本地日历日），规避 UTC 时区漂移；
 * 排序与月度聚合直接用字符串比较。
 */

const router = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

function assertDate(s: string): void {
  if (!DATE_RE.test(s) || Number.isNaN(new Date(`${s}T00:00:00`).getTime())) {
    throw new ApiError(400, '日期格式应为 YYYY-MM-DD');
  }
}

function assertMonth(s: string): void {
  if (!MONTH_RE.test(s) || Number(s.slice(5, 7)) < 1 || Number(s.slice(5, 7)) > 12) {
    throw new ApiError(400, '月份格式应为 YYYY-MM');
  }
}

/** 今天的本地日历日 "YYYY-MM-DD"（服务端时区） */
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 任务工时总额重算（TimeLog 增删改后同步 Task.spentHours，供偏差分析） */
async function recalcTaskSpentHours(taskId: string): Promise<void> {
  const agg = await prisma.timeLog.aggregate({ _sum: { hours: true }, where: { taskId } });
  await prisma.task
    .update({ where: { id: taskId }, data: { spentHours: agg._sum.hours ?? 0 } })
    .catch(() => {}); // 任务可能已被并发删除，工时随级联清理，这里无需补救
}

/** 时间日志统一返回 shape（带任务编号/标题 + 登记人 + 审批人） */
const LOG_INCLUDE = {
  user: { select: { id: true, name: true, avatar: true } },
  approver: { select: { id: true, name: true } },
  task: { select: { id: true, number: true, title: true, phase: true, status: true, estimatedHours: true } },
} as const;

// ---- POST /api/timelogs —— 登记工时 ----
const createSchema = z.object({
  taskId: z.string().min(1),
  date: z.string().optional(), // YYYY-MM-DD（缺省今天）
  hours: z.number().min(0.25, '最少 0.25 小时').max(24, '单条不能超过 24 小时'),
  note: z.string().max(500).optional().default(''),
  // 代登记（PM/Admin 可为成员补录）；普通成员传入他人 id 会被强制改回自己
  userId: z.string().optional(),
});

router.post(
  '/',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const date = d.date || todayStr();
    assertDate(date);

    // R1.2 安全：代登记仅 PM/Admin（普通成员传 userId 视为无效，记自己）
    const isManager = req.workspace!.role === 'admin' || req.workspace!.role === 'pm';
    let ownerId = req.user!.sub;
    if (d.userId && d.userId !== ownerId) {
      if (!isManager) throw new ApiError(403, '仅管理员或项目经理可代成员登记工时');
      // 被代登记人必须是当前工作区成员
      const m = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: req.workspace!.id, userId: d.userId } },
        select: { userId: true },
      });
      if (!m) throw new ApiError(400, '目标成员不在当前工作区');
      ownerId = d.userId;
    }

    const task = await prisma.task.findFirst({
      where: { id: d.taskId, workspaceId: req.workspace!.id },
      select: { id: true, title: true, number: true, status: true, timeLocked: true },
    });
    if (!task) throw new ApiError(404, '任务不存在');
    // R1.1：工时锁以 timeLocked 为唯一口径（完成自动上锁；PM/Admin 解锁后已完成任务也可补录）。
    // 存量已完成任务由迁移统一补锁，因此不再单独看 status。
    if (task.timeLocked) {
      throw new ApiError(400, '任务已完成，工时已锁定；如需补录请联系项目经理解锁');
    }

    const log = await prisma.timeLog.create({
      data: { taskId: task.id, workspaceId: req.workspace!.id, userId: ownerId, date, hours: d.hours, note: d.note },
      include: LOG_INCLUDE,
    });
    await recalcTaskSpentHours(task.id);

    // 活动流留痕（best-effort）
    await prisma.taskActivity
      .create({
        data: {
          taskId: task.id,
          actorId: req.user!.sub,
          action: '登记工时',
          detail: `${d.hours}h · ${date}${ownerId !== req.user!.sub ? '（代登记）' : ''}`,
        },
      })
      .catch(() => {});

    res.status(201).json({ log });
  }),
);

/** R2.1：当前用户担任主管的部门成员 id 集合（部门主管可看本部门成员工时） */
async function ledDepartmentMemberIds(userId: string): Promise<Set<string>> {
  const led = await prisma.department.findMany({
    where: { leaderId: userId, archivedAt: null },
    select: { members: { select: { userId: true } } },
  });
  return new Set(led.flatMap((d) => d.members.map((m) => m.userId)));
}

// ---- GET /api/timelogs?taskId= | month= | userId= ----
// taskId 查询：任务详情面板用，全体成员可看（工时透明）；
// 无 taskId 的列表/统计：非 PM/Admin 强制只看自己（R2.1：部门主管可看本部门成员）。
router.get(
  '/',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({
        taskId: z.string().optional(),
        month: z.string().optional(),
        userId: z.string().optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());
    const { taskId, month, userId } = parsed.data;
    if (month) assertMonth(month);

    const isManager = req.workspace!.role === 'admin' || req.workspace!.role === 'pm';
    const ledMembers = await ledDepartmentMemberIds(req.user!.sub);
    const where: Record<string, unknown> = { workspaceId: req.workspace!.id };
    if (taskId) where.taskId = taskId;
    if (month) where.date = { startsWith: month };
    if (userId) {
      if (!isManager && userId !== req.user!.sub && !ledMembers.has(userId)) {
        throw new ApiError(403, '只能查看自己的工时明细（部门主管可查看本部门成员）');
      }
      where.userId = userId;
    } else if (!taskId && !isManager) {
      where.userId = req.user!.sub; // 非管理角色缺省只看自己
    }

    const logs = await prisma.timeLog.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
      include: LOG_INCLUDE,
    });
    res.json({ logs });
  }),
);

// ---- PATCH /api/timelogs/:id —— 修改自己的工时（已确认的需先驳回）----
const updateSchema = z.object({
  date: z.string().optional(),
  hours: z.number().min(0.25).max(24).optional(),
  note: z.string().max(500).optional(),
});

router.patch(
  '/:id',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const log = await prisma.timeLog.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id },
      select: { id: true, userId: true, taskId: true, approvedBy: true, task: { select: { timeLocked: true, status: true } } },
    });
    if (!log) throw new ApiError(404, '工时记录不存在');
    const isManager = req.workspace!.role === 'admin' || req.workspace!.role === 'pm';
    if (log.userId !== req.user!.sub && !isManager) throw new ApiError(403, '只能修改自己的工时');
    if (log.approvedBy) throw new ApiError(400, '该工时已确认，请联系项目经理驳回后再修改');
    if (log.task.timeLocked) {
      throw new ApiError(400, '任务已完成，工时已锁定；如需修改请联系项目经理解锁');
    }

    if (parsed.data.date) assertDate(parsed.data.date);
    const updated = await prisma.timeLog.update({
      where: { id: log.id },
      data: parsed.data,
      include: LOG_INCLUDE,
    });
    await recalcTaskSpentHours(log.taskId);
    res.json({ log: updated });
  }),
);

// ---- DELETE /api/timelogs/:id —— 删除自己的工时（作者或 PM/Admin；已确认不可删）----
router.delete(
  '/:id',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const log = await prisma.timeLog.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id },
      select: { id: true, userId: true, taskId: true, approvedBy: true, task: { select: { timeLocked: true, status: true } } },
    });
    if (!log) throw new ApiError(404, '工时记录不存在');
    const isManager = req.workspace!.role === 'admin' || req.workspace!.role === 'pm';
    if (log.userId !== req.user!.sub && !isManager) throw new ApiError(403, '只能删除自己的工时');
    if (log.approvedBy) throw new ApiError(400, '该工时已确认，请联系项目经理驳回后再删除');
    if (log.task.timeLocked) {
      throw new ApiError(400, '任务已完成，工时已锁定；如需删除请联系项目经理解锁');
    }

    await prisma.timeLog.delete({ where: { id: log.id } });
    await recalcTaskSpentHours(log.taskId);
    res.json({ ok: true });
  }),
);

// ---- POST /api/timelogs/approve —— 月度确认/驳回（PM/Admin）----
// { userId, month: "YYYY-MM", action: "approve" | "reject" }
// approve：该成员当月全部工时置 approvedBy/approvedAt；
// reject：清空确认状态，成员可改（通知到人）。
const approveSchema = z.object({
  userId: z.string().min(1),
  month: z.string(),
  action: z.enum(['approve', 'reject']),
});

router.post(
  '/approve',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    if (req.workspace!.role !== 'admin' && req.workspace!.role !== 'pm') {
      throw new ApiError(403, '仅管理员或项目经理可确认工时');
    }
    const parsed = approveSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const { userId, month, action } = parsed.data;
    assertMonth(month);

    const target = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: req.workspace!.id, userId } },
      include: { user: { select: { name: true } } },
    });
    if (!target) throw new ApiError(400, '目标成员不在当前工作区');

    const data =
      action === 'approve'
        ? { approvedBy: req.user!.sub, approvedAt: new Date() }
        : { approvedBy: null, approvedAt: null };
    const r = await prisma.timeLog.updateMany({
      where: { workspaceId: req.workspace!.id, userId, date: { startsWith: month } },
      data,
    });

    // 审计（审批动作属管理操作，必须留痕）
    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'timelog_approve',
        target: `${action === 'approve' ? '确认' : '驳回'} ${target.user.name} ${month} 月共 ${r.count} 条工时`,
        workspaceId: req.workspace!.id,
        metadata: { action, month, userId, count: r.count },
      },
      req,
    ).catch(() => {});

    // 通知到人（驳回需成员修改；确认也告知结果），不打扰操作者自己
    if (userId !== req.user!.sub && r.count > 0) {
      const actor = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { name: true } });
      const title =
        action === 'approve'
          ? `${actor?.name ?? '项目经理'} 确认了你 ${month} 月的工时`
          : `${actor?.name ?? '项目经理'} 驳回了你 ${month} 月的工时，请修改后重新提交`;
      await prisma.notification
        .create({
          data: { userId, workspaceId: req.workspace!.id, type: 'system', title, body: `共 ${r.count} 条工时记录` },
        })
        .catch(() => {});
      emitToUser(userId, 'notification', { type: 'system', title });
    }

    res.json({ ok: true, affected: r.count });
  }),
);

// ---- GET /api/timelogs/summary?month=YYYY-MM&week=YYYY-MM-DD ----
// 工作区月度汇总：总数、成员排行（含待确认）、任务分布（预估偏差）、我的周/月工时。
router.get(
  '/summary',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({ month: z.string().optional(), week: z.string().optional() })
      .safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());

    const now = new Date();
    const month = parsed.data.month ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    assertMonth(month);
    const weekAnchor = parsed.data.week ?? todayStr();
    assertDate(weekAnchor);

    // 周窗口（周一起始，7 天）：由客户端锚点日期推导（本地日历日，无时区换算）
    const anchor = new Date(`${weekAnchor}T00:00:00`);
    const dow = (anchor.getDay() + 6) % 7; // 周一=0
    const weekStart = new Date(anchor);
    weekStart.setDate(anchor.getDate() - dow);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const weekStartStr = fmt(weekStart);
    const weekEndStr = fmt(weekEnd);

    const [monthLogsRaw, weekLogs, members] = await Promise.all([
      prisma.timeLog.findMany({
        where: { workspaceId: req.workspace!.id, date: { startsWith: month } },
        select: {
          userId: true, taskId: true, date: true, hours: true, approvedBy: true,
          task: { select: { id: true, number: true, title: true, phase: true, status: true, estimatedHours: true } },
        },
      }),
      prisma.timeLog.findMany({
        where: {
          workspaceId: req.workspace!.id,
          userId: req.user!.sub,
          date: { gte: weekStartStr, lte: weekEndStr },
        },
        select: { hours: true },
      }),
      prisma.workspaceMember.findMany({
        where: { workspaceId: req.workspace!.id },
        select: { userId: true, role: true, user: { select: { id: true, name: true, avatar: true } } },
      }),
    ]);

    // ---- R2.4：部门维度可见性（三级口径）----
    // PM/Admin 全员；部门主管本人+本部门成员；普通成员仅本人。
    // 任务分布/汇总/排行均基于收敛后的日志计算（口径一致），mine.* 天然只含本人。
    const isManager = req.workspace!.role === 'admin' || req.workspace!.role === 'pm';
    const ledMembers = isManager ? new Set<string>() : await ledDepartmentMemberIds(req.user!.sub);
    const scope: 'all' | 'department' | 'self' = isManager ? 'all' : ledMembers.size > 0 ? 'department' : 'self';
    const visibleIds = scope === 'all' ? null : new Set<string>([req.user!.sub, ...ledMembers]);
    const monthLogs = visibleIds ? monthLogsRaw.filter((l) => visibleIds.has(l.userId)) : monthLogsRaw;
    const visibleMemberRows = visibleIds ? members.filter((m) => visibleIds.has(m.userId)) : members;

    // ---- 成员汇总 ----
    const memberMap = new Map(visibleMemberRows.map((m) => [m.userId, m]));
    type MemberAgg = {
      userId: string; name: string; avatar: string | null; role: string;
      hours: number; approvedHours: number; pendingHours: number; logCount: number;
    };
    const byMember = new Map<string, MemberAgg>();
    for (const m of visibleMemberRows) {
      byMember.set(m.userId, {
        userId: m.userId, name: m.user.name, avatar: m.user.avatar, role: m.role,
        hours: 0, approvedHours: 0, pendingHours: 0, logCount: 0,
      });
    }
    for (const log of monthLogs) {
      const agg = byMember.get(log.userId);
      if (!agg) continue; // 已移除的成员历史工时不进排行（数据仍在明细里）
      agg.hours += log.hours;
      agg.logCount += 1;
      if (log.approvedBy) agg.approvedHours += log.hours;
      else agg.pendingHours += log.hours;
    }
    const memberSummary = [...byMember.values()]
      .filter((m) => m.logCount > 0)
      .sort((a, b) => b.hours - a.hours);

    // ---- 任务分布（实际 vs 预估）----
    type TaskAgg = {
      taskId: string; number: number | null; title: string; phase: string; status: string;
      hours: number; estimatedHours: number | null;
    };
    const byTask = new Map<string, TaskAgg>();
    for (const log of monthLogs) {
      const t = log.task;
      const agg = byTask.get(t.id) ?? {
        taskId: t.id, number: t.number, title: t.title, phase: t.phase, status: t.status,
        hours: 0, estimatedHours: t.estimatedHours,
      };
      agg.hours += log.hours;
      byTask.set(t.id, agg);
    }
    const taskSummary = [...byTask.values()].sort((a, b) => b.hours - a.hours);

    // ---- 我的数据 ----
    const myMonthLogs = monthLogs.filter((l) => l.userId === req.user!.sub);
    const byDayMap = new Map<string, number>();
    for (const l of myMonthLogs) byDayMap.set(l.date, (byDayMap.get(l.date) ?? 0) + l.hours);
    const byDay = [...byDayMap.entries()]
      .map(([date, hours]) => ({ date, hours }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const myTaskIds = new Map<string, number>();
    for (const l of myMonthLogs) myTaskIds.set(l.taskId, (myTaskIds.get(l.taskId) ?? 0) + l.hours);

    res.json({
      month,
      week: { start: weekStartStr, end: weekEndStr },
      // R2.4：数据口径 —— all=全员（PM/Admin）；department=本人+本部门成员（部门主管）；self=仅本人
      scope,
      totals: {
        hours: monthLogs.reduce((s, l) => s + l.hours, 0),
        approvedHours: monthLogs.reduce((s, l) => s + (l.approvedBy ? l.hours : 0), 0),
        logCount: monthLogs.length,
        memberCount: memberSummary.length,
      },
      members: memberSummary,
      byTask: taskSummary,
      mine: {
        monthHours: myMonthLogs.reduce((s, l) => s + l.hours, 0),
        weekHours: weekLogs.reduce((s, l) => s + l.hours, 0),
        byDay,
        byTask: [...myTaskIds.entries()]
          .map(([taskId, hours]) => {
            const t = monthLogs.find((l) => l.taskId === taskId)!.task;
            return { taskId, number: t.number, title: t.title, hours };
          })
          .sort((a, b) => b.hours - a.hours),
      },
    });
  }),
);

// ---- GET /api/timelogs/export?month=YYYY-MM —— 月度工时表 xlsx ----
// PM/Admin 导出全员；其他成员导出自己的（明细 + 汇总两个 sheet）。
router.get(
  '/export',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ month: z.string().optional() }).safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, '查询参数错误', parsed.error.flatten());
    const now = new Date();
    const month = parsed.data.month ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    assertMonth(month);

    const isManager = req.workspace!.role === 'admin' || req.workspace!.role === 'pm';
    const logs = await prisma.timeLog.findMany({
      where: {
        workspaceId: req.workspace!.id,
        date: { startsWith: month },
        ...(isManager ? {} : { userId: req.user!.sub }),
      },
      orderBy: [{ date: 'asc' }, { userId: 'asc' }],
      include: {
        user: { select: { name: true } },
        approver: { select: { name: true } },
        task: { select: { number: true, title: true, phase: true } },
      },
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SLPM';
    wb.created = new Date();

    // Sheet1 明细
    const detail = wb.addWorksheet('工时明细');
    detail.columns = [
      { header: '日期', key: 'date', width: 12 },
      { header: '任务编号', key: 'number', width: 10 },
      { header: '任务标题', key: 'title', width: 40 },
      { header: '阶段', key: 'phase', width: 10 },
      { header: '成员', key: 'user', width: 12 },
      { header: '工时(h)', key: 'hours', width: 9 },
      { header: '备注', key: 'note', width: 30 },
      { header: '确认状态', key: 'approve', width: 10 },
      { header: '确认人', key: 'approver', width: 10 },
    ];
    for (const l of logs) {
      detail.addRow({
        date: l.date,
        number: l.task.number ? `T-${l.task.number}` : '-',
        title: l.task.title,
        phase: l.task.phase,
        user: l.user.name,
        hours: l.hours,
        note: l.note,
        approve: l.approvedBy ? '已确认' : '待确认',
        approver: l.approver?.name ?? '',
      });
    }
    detail.getRow(1).font = { bold: true };

    // Sheet2 成员汇总（仅管理导出；成员自身视角也有自己的汇总行）
    const memberSheet = wb.addWorksheet('成员汇总');
    memberSheet.columns = [
      { header: '成员', key: 'user', width: 14 },
      { header: '合计工时(h)', key: 'total', width: 13 },
      { header: '已确认(h)', key: 'approved', width: 12 },
      { header: '待确认(h)', key: 'pending', width: 12 },
      { header: '记录数', key: 'count', width: 9 },
    ];
    const byUser = new Map<string, { name: string; total: number; approved: number; count: number }>();
    for (const l of logs) {
      const agg = byUser.get(l.userId) ?? { name: l.user.name, total: 0, approved: 0, count: 0 };
      agg.total += l.hours;
      agg.count += 1;
      if (l.approvedBy) agg.approved += l.hours;
      byUser.set(l.userId, agg);
    }
    for (const a of [...byUser.values()].sort((x, y) => y.total - x.total)) {
      memberSheet.addRow({ user: a.name, total: a.total, approved: a.approved, pending: a.total - a.approved, count: a.count });
    }
    memberSheet.getRow(1).font = { bold: true };

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="timelog-${encodeURIComponent(month)}.xlsx"`,
    );
    await wb.xlsx.write(res);
    res.end();
  }),
);

export default router;
