import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { requireAdmin, requireWorkspace } from '../middleware/workspace.js';
import { getOnlineUsersList } from '../lib/ws.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';
import { WORKSPACE_STAGE } from '../lib/constants.js';
import { notifyWorkspaceStageChanged } from '../lib/notify.js';

const router = Router();

// P2-1：职能角色枚举（P3 新增 po=产品经理）
const WS_ROLES = ['admin', 'pm', 'dev', 'qa', 'po'] as const;
type WsRole = (typeof WS_ROLES)[number];

// 辅助：生成 URL 友好的 slug（cuid 兜底保证唯一）
function makeSlug(name: string): string {
  const base = name.trim().toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '');
  return base || `ws_${Date.now()}`;
}

// ============ 工作区 ============

// GET /api/workspaces —— 当前用户的所有工作区（含每条的 role 与产品线归属）
router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const memberships = await prisma.workspaceMember.findMany({
      where: { userId: req.user!.sub },
      include: { workspace: { select: { id: true, name: true, slug: true, productId: true, stage: true, stageChangedAt: true, clientName: true, contractNo: true, budgetPersonDays: true, planStart: true, planEnd: true, projectManager: true, preSales: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const workspaces = memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      productId: m.workspace.productId, // P3：产品线归属（可空）
      // R2.2：项目生命周期阶段（「关闭」= 只读归档）
      stage: m.workspace.stage,
      stageChangedAt: m.workspace.stageChangedAt,
      // R2.3：项目档案（合同要素）
      clientName: m.workspace.clientName,
      contractNo: m.workspace.contractNo,
      budgetPersonDays: m.workspace.budgetPersonDays,
      planStart: m.workspace.planStart,
      planEnd: m.workspace.planEnd,
      projectManager: m.workspace.projectManager,
      preSales: m.workspace.preSales,
      role: m.role as WsRole,
    }));
    res.json({ workspaces });
  }),
);

// POST /api/workspaces —— 新建工作区，创建者自动 admin
const createWsSchema = z.object({
  name: z.string().min(1, '工作区名称必填').max(60),
  productId: z.string().optional().nullable(), // P3：可选归属产品线
});
router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createWsSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    // P9 安全（H1）：若指定 productId，必须校验调用者对该产品线有写权限，
    // 否则任意用户可把工作区挂到他人产品线下、自身变 admin，进而通过产品级
    // 视图越权读取/修改该产品所有项目的数据（租户隔离被绕过）。
    // 合法路径：system_admin，或产品负责人，或该产品下某项目的 po/admin。
    let productId: string | null = parsed.data.productId ?? null;
    if (productId) {
      const product = await prisma.product.findUnique({
        where: { id: productId },
        select: {
          ownerId: true,
          workspaces: { select: { id: true } },
        },
      });
      if (!product) throw new ApiError(404, '指定的产品线不存在');

      // role 不在 JWT 里，单独取一次（requireAuth 已确认用户存在）
      const me = await prisma.user.findUnique({
        where: { id: req.user!.sub },
        select: { role: true },
      });
      const isSystemAdmin = me?.role === 'system_admin';
      const isOwner = product.ownerId === req.user!.sub;
      let canManage = isSystemAdmin || isOwner;
      if (!canManage && product.workspaces.length > 0) {
        const myMembership = await prisma.workspaceMember.findFirst({
          where: {
            userId: req.user!.sub,
            workspaceId: { in: product.workspaces.map((w) => w.id) },
            role: { in: ['po', 'admin'] },
          },
          select: { id: true },
        });
        canManage = !!myMembership;
      }
      if (!canManage) {
        throw new ApiError(403, '无权将工作区挂到该产品线下（需产品负责人或产品下项目的 PO/管理员）');
      }
    }

    const slug = `${makeSlug(parsed.data.name)}_${Date.now().toString(36)}`;
    const workspace = await prisma.workspace.create({
      data: {
        name: parsed.data.name,
        slug,
        productId,
        members: {
          create: { userId: req.user!.sub, role: 'admin' },
        },
      },
      select: { id: true, name: true, slug: true, productId: true },
    });
    res.status(201).json({
      workspace: { ...workspace, stage: '立项', stageChangedAt: new Date().toISOString(), role: 'admin' as WsRole },
    });
  }),
);

// ============ 成员管理 ============

// GET /api/workspaces/:id/members —— 成员列表（R2.1：附带部门归属）
router.get(
  '/:id/members',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: req.workspace!.id },
      include: {
        user: {
          select: {
            id: true, name: true, avatar: true, email: true,
            departments: {
              where: { department: { archivedAt: null } },
              select: { isPrimary: true, department: { select: { id: true, name: true } } },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json({
      members: members.map((m) => ({
        id: m.id,
        userId: m.userId,
        name: m.user.name,
        avatar: m.user.avatar,
        email: m.user.email,
        role: m.role as WsRole,
        // R2.1：部门归属（主属在前；无部门为空数组）
        departments: m.user.departments
          .sort((a, b) => (a.isPrimary === b.isPrimary ? 0 : a.isPrimary ? -1 : 1))
          .map((d) => ({ id: d.department.id, name: d.department.name, isPrimary: d.isPrimary })),
      })),
    });
  }),
);

// PATCH /api/workspaces/:id/stage —— R2.2 项目生命周期阶段流转（PM/Admin）
// 流转写审计（workspace_stage_change，含 from→to）并通知全体现存成员；「关闭」为只读归档态。
const stageSchema = z.object({ stage: z.enum(WORKSPACE_STAGE) });

router.patch(
  '/:id/stage',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    if (req.workspace!.role !== 'admin' && req.workspace!.role !== 'pm') {
      throw new ApiError(403, '仅管理员或项目经理可流转项目阶段');
    }
    // :id 必须与工作区上下文一致
    if (req.params.id !== req.workspace!.id) {
      throw new ApiError(400, '工作区上下文与路由不一致');
    }
    const parsed = stageSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const nextStage = parsed.data.stage;

    const before = await prisma.workspace.findUnique({
      where: { id: req.workspace!.id },
      select: { id: true, name: true, stage: true },
    });
    if (!before) throw new ApiError(404, '工作区不存在');
    if (before.stage === nextStage) {
      return res.json({ workspace: { id: before.id, stage: before.stage, stageChangedAt: null }, changed: false });
    }

    const updated = await prisma.workspace.update({
      where: { id: before.id },
      data: { stage: nextStage, stageChangedAt: new Date(), stageChangedBy: req.user!.sub },
      select: { id: true, stage: true, stageChangedAt: true },
    });

    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'workspace_stage_change',
        target: `项目「${before.name}」阶段 ${before.stage} → ${nextStage}`,
        workspaceId: req.workspace!.id,
        metadata: { from: before.stage, to: nextStage },
      },
      req,
    ).catch(() => {});

    // 工作区通知：全体现存成员（操作者除外）
    notifyWorkspaceStageChanged(before.id, before.name, before.stage, nextStage, req.user!.sub).catch(() => {});

    res.json({ workspace: updated, changed: true });
  }),
);

// PATCH /api/workspaces/:id/profile —— R2.3 项目档案（合同要素，PM/Admin）
// 关闭态工作区由 requireWorkspace 门禁统一拒绝（只读归档）。
const profileSchema = z.object({
  clientName: z.string().max(120).optional(),
  contractNo: z.string().max(120).optional(),
  budgetPersonDays: z.number().min(0).max(100000).optional().nullable(),
  planStart: z.string().datetime().optional().nullable(),
  planEnd: z.string().datetime().optional().nullable(),
  projectManager: z.string().max(60).optional(),
  preSales: z.string().max(60).optional(),
});

router.patch(
  '/:id/profile',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    if (req.workspace!.role !== 'admin' && req.workspace!.role !== 'pm') {
      throw new ApiError(403, '仅管理员或项目经理可维护项目档案');
    }
    if (req.params.id !== req.workspace!.id) {
      throw new ApiError(400, '工作区上下文与路由不一致');
    }
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const data: Record<string, unknown> = {};
    if (d.clientName !== undefined) data.clientName = d.clientName;
    if (d.contractNo !== undefined) data.contractNo = d.contractNo;
    if (d.budgetPersonDays !== undefined) data.budgetPersonDays = d.budgetPersonDays;
    if (d.planStart !== undefined) data.planStart = d.planStart ? new Date(d.planStart) : null;
    if (d.planEnd !== undefined) data.planEnd = d.planEnd ? new Date(d.planEnd) : null;
    if (d.projectManager !== undefined) data.projectManager = d.projectManager;
    if (d.preSales !== undefined) data.preSales = d.preSales;

    const workspace = await prisma.workspace.update({
      where: { id: req.workspace!.id },
      data,
      select: {
        id: true, stage: true, clientName: true, contractNo: true,
        budgetPersonDays: true, planStart: true, planEnd: true,
        projectManager: true, preSales: true,
      },
    });
    res.json({ workspace });
  }),
);

// GET /api/workspaces/:id/online —— P4-2：当前在线成员 userId 列表（WebSocket presence）
router.get(
  '/:id/online',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const onlineIds = getOnlineUsersList();
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: req.workspace!.id, userId: { in: onlineIds } },
      select: { userId: true },
    });
    res.json({ online: members.map((m) => m.userId) });
  }),
);

// POST /api/workspaces/:id/members —— 邀请成员（按 email 查找已注册用户），仅 admin
const inviteSchema = z.object({
  email: z.string().email('邮箱格式不正确'),
  role: z.enum(WS_ROLES).optional().default('dev'),
});
router.post(
  '/:id/members',
  requireAuth,
  requireWorkspace,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const parsed = inviteSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const target = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (!target) throw new ApiError(404, '该邮箱用户未注册');

    const membership = await prisma.workspaceMember
      .create({
        data: {
          workspaceId: req.workspace!.id,
          userId: target.id,
          role: parsed.data.role,
        },
        include: { user: { select: { id: true, name: true, avatar: true, email: true } } },
      })
      .catch((e: { code?: string }) => {
        if (e.code === 'P2002') throw new ApiError(409, '该用户已是工作区成员');
        throw e;
      });

    res.status(201).json({
      member: {
        id: membership.id,
        userId: membership.userId,
        name: membership.user.name,
        avatar: membership.user.avatar,
        email: membership.user.email,
        role: membership.role as WsRole,
      },
    });

    // P6-C：审计（邀请成员）
    writeAudit(
      { actorId: req.user!.sub, action: 'member_invite', target: `邀请 ${parsed.data.email} 加入工作区（角色 ${parsed.data.role}）`, workspaceId: req.workspace!.id },
      req,
    ).catch(() => {});
  }),
);

// PATCH /api/workspaces/:id/members/:userId —— 改成员角色，仅 admin
const updateRoleSchema = z.object({
  role: z.enum(WS_ROLES),
});
router.patch(
  '/:id/members/:userId',
  requireAuth,
  requireWorkspace,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const parsed = updateRoleSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const membership = await prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId: req.workspace!.id, userId: req.params.userId } },
      data: { role: parsed.data.role },
    });
    res.json({ member: { userId: membership.userId, role: membership.role as WsRole } });

    // P6-C：审计（改成员角色）
    writeAudit(
      { actorId: req.user!.sub, action: 'role_change', target: `成员 ${req.params.userId} 角色改为 ${parsed.data.role}`, workspaceId: req.workspace!.id },
      req,
    ).catch(() => {});
  }),
);

// DELETE /api/workspaces/:id/members/:userId —— 移除成员，仅 admin
router.delete(
  '/:id/members/:userId',
  requireAuth,
  requireWorkspace,
  requireAdmin,
  asyncHandler(async (req, res) => {
    if (req.params.userId === req.user!.sub) {
      throw new ApiError(400, '不能移除自己，如需退出请使用「退出工作区」');
    }
    await prisma.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId: req.workspace!.id, userId: req.params.userId } },
    });
    res.json({ ok: true });

    // P6-C：审计（移除成员）
    writeAudit(
      { actorId: req.user!.sub, action: 'member_remove', target: `移除成员 ${req.params.userId}`, workspaceId: req.workspace!.id },
      req,
    ).catch(() => {});
  }),
);

export default router;
