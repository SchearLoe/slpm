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

    const [workspaces, monthLogs, userDepartments, tasks, overdueTasks, paymentNodes, allLogs] = await Promise.all([
      prisma.workspace.findMany({ select: { id: true, name: true, stage: true, contractAmount: true } }),
      prisma.timeLog.findMany({
        where: { date: { startsWith: month } },
        select: { userId: true, hours: true },
      }),
      prisma.userDepartment.findMany({
        where: { department: { archivedAt: null } },
        select: { userId: true, isPrimary: true, department: { select: { id: true, name: true, costRate: true } } },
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
      // R3.2：经营盘 —— 回款计划/到账聚合（全量节点，按工作区归属）
      prisma.paymentNode.findMany({
        select: { workspaceId: true, amount: true, paidAt: true, dueDate: true },
      }),
      // R3.2：项目人力成本 = 全部工时 × 成员主属部门单价
      prisma.timeLog.findMany({ select: { workspaceId: true, userId: true, hours: true } }),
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
        // R3.2：人力成本（下方按工时×部门单价回填）
        laborCost: 0,
      };
    });
    const closedStages = new Set(['关闭']);
    const activeHealth = health.filter((h) => !closedStages.has(h.stage));
    const atRisk = activeHealth.filter((h) => h.overdue > 0 || (h.effortDeviation ?? 0) > 100 || h.milestonesOverdue > 0).length;

    // ---- R3.2 经营盘：合同额与回款 ----
    // 合同额：已录入合同的在营项目合计（关闭项目不计入经营盘总额）
    const contractSummaries = workspaces.map((w) => {
      const nodes = paymentNodes.filter((n) => n.workspaceId === w.id);
      const planned = nodes.reduce((s, n) => s + n.amount, 0);
      const received = nodes.filter((n) => n.paidAt).reduce((s, n) => s + n.amount, 0);
      const overdue = nodes.filter((n) => !n.paidAt && n.dueDate && n.dueDate.getTime() < now.getTime()).length;
      return { workspaceId: w.id, name: w.name, closed: closedStages.has(w.stage), contractAmount: w.contractAmount, planned, received, overdueNodes: overdue };
    });
    const contractTotal = contractSummaries.filter((c) => !c.closed).reduce((s, c) => s + (c.contractAmount ?? 0), 0);
    const paymentPlanned = contractSummaries.filter((c) => !c.closed).reduce((s, c) => s + c.planned, 0);
    const paymentReceived = contractSummaries.reduce((s, c) => s + c.received, 0);
    const round2 = (v: number) => Math.round(v * 100) / 100;

    // ---- R3.2 交付盘：项目人力成本（全部工时 × 主属部门单价） ----
    const primaryDeptByUser = new Map<string, { rate: number | null }>();
    for (const [uid, list] of userDepartments.reduce((m, ud) => m.set(ud.userId, [...(m.get(ud.userId) ?? []), ud]), new Map<string, typeof userDepartments>())) {
      const primary = list.find((x) => x.isPrimary) ?? list[0];
      primaryDeptByUser.set(uid, { rate: primary.department.costRate ?? null });
    }
    const costByWs = new Map<string, number>();
    for (const log of allLogs) {
      const rate = primaryDeptByUser.get(log.userId)?.rate ?? null;
      if (rate === null) continue;
      costByWs.set(log.workspaceId, (costByWs.get(log.workspaceId) ?? 0) + log.hours * rate);
    }
    for (const h of health) {
      h.laborCost = round2(costByWs.get(h.workspaceId) ?? 0);
    }
    const totalLaborCost = round2([...costByWs.values()].reduce((s, v) => s + v, 0));

    res.json({
      generatedAt: now.toISOString(),
      month,
      business: {
        totalProjects: workspaces.length,
        activeProjects: workspaces.length - closedCount,
        closedProjects: closedCount,
        byStage: [...byStage.entries()].map(([stage, count]) => ({ stage, count })),
        // R3.2：合同额 / 回款进度（关闭项目不计总额；到账含历史关闭项目）
        contractTotal: round2(contractTotal),
        contractCount: contractSummaries.filter((c) => !c.closed && c.contractAmount !== null).length,
        paymentPlanned: round2(paymentPlanned),
        paymentReceived: round2(paymentReceived),
        paymentProgress: paymentPlanned > 0 ? Math.round((paymentReceived / paymentPlanned) * 100) : null,
        overduePaymentCount: contractSummaries.reduce((s, c) => s + c.overdueNodes, 0),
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
        // R3.2：全局人力成本（工时 × 主属部门单价合计；部门未设单价工时不计费）
        totalLaborCost,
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
