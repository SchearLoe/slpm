import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';

/**
 * R3.1：领导层驾驶舱（Executive Dashboard）—— 只读全局聚合。
 *
 * 访问：User.role ∈ { executive, system_admin }。
 * 原则：数据全部来自既有业务表实时聚合，不做手工填报；响应带 generatedAt 统计时点。
 *
 * 三张盘（R3.1 首刀）：
 *  - 经营盘：项目阶段分布（Workspace.stage 漏斗）、在营/关闭数；
 *  - 资源盘：本月部门工时（TimeLog × UserDepartment 归集）、成员工时 Top 10；
 *  - 交付盘：项目健康度（完成率 / 实际 vs 预估工时偏差 / 逾期任务 / 延期里程碑）、逾期任务 Top 10。
 * 合同额与回款（人工录入）随 R3.2 补入经营盘。
 */

const router = Router();

async function assertExecutive(userId: string): Promise<void> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!me || (me.role !== 'executive' && me.role !== 'system_admin')) {
    throw new ApiError(403, '领导驾驶舱仅高管与系统管理员可查看');
  }
}

router.get(
  '/dashboard',
  requireAuth,
  asyncHandler(async (req, res) => {
    await assertExecutive(req.user!.sub);
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const [workspaces, monthLogs, userDepartments, tasks, overdueTasks] = await Promise.all([
      prisma.workspace.findMany({ select: { id: true, name: true, stage: true } }),
      prisma.timeLog.findMany({
        where: { date: { startsWith: month } },
        select: { userId: true, hours: true },
      }),
      prisma.userDepartment.findMany({
        where: { department: { archivedAt: null } },
        select: { userId: true, isPrimary: true, department: { select: { id: true, name: true } } },
      }),
      prisma.task.findMany({
        where: { archived: false },
        select: {
          workspaceId: true, status: true, deadline: true, milestone: true,
          estimatedHours: true, spentHours: true,
        },
      }),
      prisma.task.findMany({
        where: { archived: false, deadline: { lt: now }, status: { not: '已完成' } },
        orderBy: { deadline: 'asc' },
        take: 10,
        select: {
          id: true, number: true, title: true, deadline: true, status: true,
          assignee: { select: { name: true } },
          workspace: { select: { name: true } },
        },
      }),
    ]);

    // ---- 经营盘：阶段漏斗 ----
    const byStage = new Map<string, number>();
    for (const w of workspaces) byStage.set(w.stage, (byStage.get(w.stage) ?? 0) + 1);
    const closedCount = byStage.get('关闭') ?? 0;

    // ---- 资源盘：部门工时归集（成员属多部门时计入每个部门，与工时审批口径一致）----
    const hoursByUser = new Map<string, number>();
    for (const l of monthLogs) hoursByUser.set(l.userId, (hoursByUser.get(l.userId) ?? 0) + l.hours);
    const deptHours = new Map<string, { name: string; hours: number; members: Set<string> }>();
    let unassignedHours = 0;
    for (const [userId, hours] of hoursByUser) {
      const depts = userDepartments.filter((ud) => ud.userId === userId);
      if (depts.length === 0) {
        unassignedHours += hours;
        continue;
      }
      for (const ud of depts) {
        const entry = deptHours.get(ud.department.id) ?? { name: ud.department.name, hours: 0, members: new Set<string>() };
        entry.hours += hours;
        entry.members.add(userId);
        deptHours.set(ud.department.id, entry);
      }
    }
    const topMembers = [...hoursByUser.entries()]
      .map(([userId, hours]) => {
        const ud = userDepartments.find((x) => x.userId === userId && x.isPrimary) ?? userDepartments.find((x) => x.userId === userId);
        return { userId, hours: Math.round(hours * 10) / 10, department: ud?.department.name ?? '未分配部门' };
      })
      .sort((a, b) => b.hours - a.hours)
      .slice(0, 10);
    // 补姓名
    const nameRows = await prisma.user.findMany({
      where: { id: { in: topMembers.map((m) => m.userId) } },
      select: { id: true, name: true, avatar: true },
    });
    const nameById = new Map(nameRows.map((u) => [u.id, u]));

    // ---- 交付盘：项目健康度 ----
    const health = workspaces.map((w) => {
      const ts = tasks.filter((t) => t.workspaceId === w.id);
      const total = ts.length;
      const completed = ts.filter((t) => t.status === '已完成').length;
      const overdue = ts.filter((t) => t.deadline && t.deadline < now && t.status !== '已完成').length;
      const milestones = ts.filter((t) => t.milestone);
      const milestonesOverdue = milestones.filter((t) => t.deadline && t.deadline < now && t.status !== '已完成').length;
      const estimated = ts.reduce((s, t) => s + (t.estimatedHours ?? 0), 0);
      const spent = ts.reduce((s, t) => s + t.spentHours, 0);
      return {
        workspaceId: w.id,
        name: w.name,
        stage: w.stage,
        total,
        completed,
        completionRate: total ? Math.round((completed / total) * 100) : 0,
        overdue,
        milestonesTotal: milestones.length,
        milestonesOverdue,
        estimatedHours: Math.round(estimated * 10) / 10,
        spentHours: Math.round(spent * 10) / 10,
        // 进度偏差：无预估记 null；>100% 表示实际消耗超预算
        effortDeviation: estimated > 0 ? Math.round((spent / estimated) * 100) : null,
      };
    });
    const closedStages = new Set(['关闭']);
    const activeHealth = health.filter((h) => !closedStages.has(h.stage));
    const atRisk = activeHealth.filter((h) => h.overdue > 0 || (h.effortDeviation ?? 0) > 100 || h.milestonesOverdue > 0).length;

    res.json({
      generatedAt: now.toISOString(),
      month,
      business: {
        totalProjects: workspaces.length,
        activeProjects: workspaces.length - closedCount,
        closedProjects: closedCount,
        byStage: [...byStage.entries()].map(([stage, count]) => ({ stage, count })),
      },
      resource: {
        monthTotalHours: Math.round(monthLogs.reduce((s, l) => s + l.hours, 0) * 10) / 10,
        departmentCount: deptHours.size,
        unassignedHours: Math.round(unassignedHours * 10) / 10,
        departments: [...deptHours.entries()]
          .map(([id, d]) => ({ id, name: d.name, hours: Math.round(d.hours * 10) / 10, members: d.members.size }))
          .sort((a, b) => b.hours - a.hours),
        topMembers: topMembers.map((m) => ({
          ...m,
          name: nameById.get(m.userId)?.name ?? '未知',
          avatar: nameById.get(m.userId)?.avatar ?? null,
        })),
      },
      delivery: {
        projectCount: activeHealth.length,
        atRiskCount: atRisk,
        projects: health.sort((a, b) => b.overdue - a.overdue || b.effortDeviation! - a.effortDeviation!),
        overdueTasks: overdueTasks.map((t) => ({
          id: t.id,
          label: t.number ? `T-${t.number}` : '',
          title: t.title,
          deadline: t.deadline,
          status: t.status,
          assignee: t.assignee?.name ?? '未指派',
          workspace: t.workspace?.name ?? '',
        })),
      },
    });
  }),
);

export default router;
