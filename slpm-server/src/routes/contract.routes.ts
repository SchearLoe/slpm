import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';
import { emitToUser } from '../lib/ws.js';

/**
 * R3.2：轻量财务 —— 合同额 + 回款节点 + 项目人力成本。
 *
 * 权限口径：
 *  - 读（GET contract）：工作区成员任意角色；executive / system_admin 全局只读（驾驶舱口径）。
 *  - 写（合同额 / 节点 CRUD / 到账登记）：工作区 admin | pm。
 *  - 人力成本（GET cost）：工作区 admin | pm（成本属经营敏感数据，普通成员不开放；
 *    executive 经驾驶舱聚合查看全局口径）。
 *
 * 回款节点状态为派生值：paid（已到账）/ overdue（到期未回）/ pending（待回款）。
 * 到期提醒：GET contract 时 best-effort 扫描 7 天内到期（或已逾期）未回款节点，
 * 给工作区 admin/pm 发站内信（同节点 3 天内去重，通知失败不影响主流程）。
 */

const router = Router();

/** 校验用户在工作区内的角色是否满足要求，返回成员记录 */
async function assertWsRole(
  userId: string,
  workspaceId: string,
  roles: string[],
): Promise<{ role: string }> {
  const m = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  if (!m) throw new ApiError(403, '你不是该工作区的成员，无权访问');
  if (!roles.includes(m.role)) throw new ApiError(403, `仅${roles.map((r) => (r === 'admin' ? '管理员' : '项目经理')).join('或')}可执行此操作`);
  return m;
}

/** executive / system_admin 判定（全局只读口径） */
async function isGlobalReader(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  return u?.role === 'executive' || u?.role === 'system_admin';
}

/** 回款节点派生状态 */
function nodeStatus(node: { amount: number; paidAt: Date | null; dueDate: Date | null }, now: Date): 'paid' | 'overdue' | 'pending' {
  if (node.paidAt) return 'paid';
  if (node.dueDate && node.dueDate.getTime() < now.getTime()) return 'overdue';
  return 'pending';
}

/** 到期提醒（best-effort）：7 天内到期或已逾期未回款 → 通知工作区 admin/pm，同节点 3 天去重 */
async function remindDuePayments(workspaceId: string): Promise<void> {
  try {
    const now = new Date();
    const in7 = new Date(now.getTime() + 7 * 86400000);
    const dueNodes = await prisma.paymentNode.findMany({
      where: {
        workspaceId,
        paidAt: null,
        OR: [{ dueDate: { lte: in7 } }, { dueDate: { not: null, lt: now } }],
      },
      select: { id: true, name: true, amount: true, dueDate: true },
    });
    if (dueNodes.length === 0) return;

    const managers = await prisma.workspaceMember.findMany({
      where: { workspaceId, role: { in: ['admin', 'pm'] } },
      select: { userId: true },
    });
    if (managers.length === 0) return;

    const since = new Date(now.getTime() - 3 * 86400000);
    for (const node of dueNodes) {
      const marker = `[回款节点:${node.id}]`;
      const recent = await prisma.notification.findFirst({
        where: { workspaceId, type: 'system', body: { contains: marker }, createdAt: { gte: since } },
        select: { id: true },
      });
      if (recent) continue;

      const overdue = node.dueDate && node.dueDate.getTime() < now.getTime();
      const title = overdue ? `回款逾期提醒：${node.name}` : `回款到期提醒：${node.name}`;
      const body = `「${node.name}」${Number(node.amount).toLocaleString('zh-CN')} 元${overdue ? '已逾期未到账' : '将于 7 天内到期'} ${marker}`;
      await prisma.notification.createMany({
        data: managers.map((m) => ({ userId: m.userId, workspaceId, type: 'system', title, body })),
      });
      for (const m of managers) emitToUser(m.userId, 'notification', { type: 'system', snippet: title });
    }
  } catch {
    /* 提醒失败不影响主流程 */
  }
}

// ============ 合同额 ============

const contractSchema = z.object({
  contractAmount: z.number().nonnegative('合同额不能为负').max(1e12).nullable(),
});

// GET /api/workspaces/:id/contract —— 合同额 + 回款节点（成员可读；高管/超管全局只读）
router.get(
  '/:id/contract',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    const isReader = await isGlobalReader(req.user!.sub);
    if (!isReader) await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm', 'dev', 'qa', 'po']);

    const [workspace, nodes] = await Promise.all([
      prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, name: true, contractAmount: true, clientName: true, contractNo: true },
      }),
      prisma.paymentNode.findMany({ where: { workspaceId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    if (!workspace) throw new ApiError(404, '项目不存在');

    const now = new Date();
    const withStatus = nodes.map((n) => ({ ...n, status: nodeStatus(n, now) }));
    const planned = nodes.reduce((s, n) => s + n.amount, 0);
    const received = nodes.filter((n) => n.paidAt).reduce((s, n) => s + n.amount, 0);

    // 到期提醒（异步触发，不阻塞响应）
    void remindDuePayments(workspaceId);

    res.json({
      contract: {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        clientName: workspace.clientName,
        contractNo: workspace.contractNo,
        contractAmount: workspace.contractAmount,
        nodes: withStatus,
        summary: {
          planned: Math.round(planned * 100) / 100,
          received: Math.round(received * 100) / 100,
          progress: planned > 0 ? Math.round((received / planned) * 100) : null,
        },
      },
    });
  }),
);

// PATCH /api/workspaces/:id/contract —— 维护合同额（PM/Admin）
router.patch(
  '/:id/contract',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const parsed = contractSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const workspace = await prisma.workspace.update({
      where: { id: workspaceId },
      data: { contractAmount: parsed.data.contractAmount },
      select: { id: true, contractAmount: true },
    });
    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'contract_update',
        target: `合同额更新为 ${parsed.data.contractAmount === null ? '（清空）' : `${parsed.data.contractAmount} 元`}`,
        workspaceId,
      },
      req,
    ).catch(() => {});
    res.json({ workspace });
  }),
);

// ============ 回款节点 ============

const nodeCreateSchema = z.object({
  name: z.string().min(1, '节点名称必填').max(60),
  amount: z.number().positive('回款金额必须大于 0').max(1e12),
  dueDate: z.string().datetime().nullable().optional(),
  note: z.string().max(200).optional(),
  order: z.number().int().min(0).max(9999).optional(),
});

const nodeUpdateSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  amount: z.number().positive().max(1e12).optional(),
  dueDate: z.string().datetime().nullable().optional(),
  note: z.string().max(200).optional(),
  order: z.number().int().min(0).max(9999).optional(),
});

const paidSchema = z.object({
  paidAt: z.string().datetime().nullable(), // null = 撤销到账登记
});

router.post(
  '/:id/payments',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const parsed = nodeCreateSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const node = await prisma.paymentNode.create({
      data: {
        workspaceId,
        name: d.name,
        amount: d.amount,
        dueDate: d.dueDate ? new Date(d.dueDate) : null,
        note: d.note ?? '',
        order: d.order ?? 0,
      },
    });
    writeAudit({ actorId: req.user!.sub, action: 'payment_node_create', target: `新增回款节点「${d.name}」${d.amount} 元`, workspaceId }, req).catch(() => {});
    res.status(201).json({ node: { ...node, status: nodeStatus(node, new Date()) } });
  }),
);

router.patch(
  '/:id/payments/:nodeId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const node = await prisma.paymentNode.findFirst({ where: { id: req.params.nodeId, workspaceId } });
    if (!node) throw new ApiError(404, '回款节点不存在');
    const parsed = nodeUpdateSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const updated = await prisma.paymentNode.update({
      where: { id: node.id },
      data: {
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.amount !== undefined ? { amount: d.amount } : {}),
        ...(d.dueDate !== undefined ? { dueDate: d.dueDate ? new Date(d.dueDate) : null } : {}),
        ...(d.note !== undefined ? { note: d.note } : {}),
        ...(d.order !== undefined ? { order: d.order } : {}),
      },
    });
    writeAudit({ actorId: req.user!.sub, action: 'payment_node_update', target: `更新回款节点「${updated.name}」`, workspaceId }, req).catch(() => {});
    res.json({ node: { ...updated, status: nodeStatus(updated, new Date()) } });
  }),
);

// POST /api/workspaces/:id/payments/:nodeId/paid —— 到账登记 / 撤销（PM/Admin）
router.post(
  '/:id/payments/:nodeId/paid',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const node = await prisma.paymentNode.findFirst({ where: { id: req.params.nodeId, workspaceId } });
    if (!node) throw new ApiError(404, '回款节点不存在');
    const parsed = paidSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const paidAt = parsed.data.paidAt ? new Date(parsed.data.paidAt) : null;
    const updated = await prisma.paymentNode.update({
      where: { id: node.id },
      data: { paidAt },
    });
    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'payment_received',
        target: paidAt ? `回款到账登记：「${node.name}」${Number(node.amount)} 元` : `撤销到账登记：「${node.name}」`,
        workspaceId,
      },
      req,
    ).catch(() => {});
    res.json({ node: { ...updated, status: nodeStatus(updated, new Date()) } });
  }),
);

router.delete(
  '/:id/payments/:nodeId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const node = await prisma.paymentNode.findFirst({ where: { id: req.params.nodeId, workspaceId } });
    if (!node) throw new ApiError(404, '回款节点不存在');
    await prisma.paymentNode.delete({ where: { id: node.id } });
    writeAudit({ actorId: req.user!.sub, action: 'payment_node_delete', target: `删除回款节点「${node.name}」`, workspaceId }, req).catch(() => {});
    res.json({ ok: true });
  }),
);

// ============ 项目人力成本（R3.2） ============

// GET /api/workspaces/:id/cost —— 人力成本聚合（PM/Admin）
// 口径：工时 × 成员主属部门成本单价（元/工时）；多部门取主属；无部门或部门未设单价 → 计时不计费（unpricedHours 单列）。
router.get(
  '/:id/cost',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);

    const logs = await prisma.timeLog.findMany({
      where: { workspaceId },
      select: { userId: true, hours: true, date: true },
    });
    const uds = await prisma.userDepartment.findMany({
      where: { department: { archivedAt: null } },
      select: { userId: true, isPrimary: true, department: { select: { id: true, name: true, costRate: true } } },
    });
    const rateByUser = new Map<string, { rate: number | null; deptName: string | null }>();
    for (const [uid, list] of uds.reduce((m, ud) => m.set(ud.userId, [...(m.get(ud.userId) ?? []), ud]), new Map<string, typeof uds>())) {
      const primary = list.find((x) => x.isPrimary) ?? list[0];
      rateByUser.set(uid, { rate: primary.department.costRate ?? null, deptName: primary.department.name });
    }

    const byMonth = new Map<string, { hours: number; cost: number }>();
    const byMember = new Map<string, { userId: string; hours: number; cost: number; priced: boolean }>();
    let unpricedHours = 0;
    let totalHours = 0;
    let totalCost = 0;
    for (const log of logs) {
      totalHours += log.hours;
      const month = log.date.slice(0, 7);
      const info = rateByUser.get(log.userId);
      const rate = info?.rate ?? null;
      const cost = rate !== null ? Math.round(log.hours * rate * 100) / 100 : 0;
      if (rate === null) unpricedHours += log.hours;
      totalCost += cost;

      const mrow = byMonth.get(month) ?? { hours: 0, cost: 0 };
      mrow.hours = Math.round((mrow.hours + log.hours) * 100) / 100;
      mrow.cost = Math.round((mrow.cost + cost) * 100) / 100;
      byMonth.set(month, mrow);

      const urow = byMember.get(log.userId) ?? { userId: log.userId, hours: 0, cost: 0, priced: rate !== null };
      urow.hours = Math.round((urow.hours + log.hours) * 100) / 100;
      urow.cost = Math.round((urow.cost + cost) * 100) / 100;
      byMember.set(log.userId, urow);
    }

    // 补姓名
    const ids = [...byMember.keys()];
    const users = ids.length
      ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, avatar: true } })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u]));

    res.json({
      cost: {
        totalHours: Math.round(totalHours * 100) / 100,
        totalCost: Math.round(totalCost * 100) / 100,
        unpricedHours: Math.round(unpricedHours * 100) / 100,
        byMonth: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
        byMember: [...byMember.values()]
          .sort((a, b) => b.cost - a.cost || b.hours - a.hours)
          .map((m) => ({
            ...m,
            name: nameById.get(m.userId)?.name ?? '未知',
            avatar: nameById.get(m.userId)?.avatar ?? null,
            department: rateByUser.get(m.userId)?.deptName ?? '未分配部门',
            rate: rateByUser.get(m.userId)?.rate ?? null,
          })),
      },
    });
  }),
);

export default router;
