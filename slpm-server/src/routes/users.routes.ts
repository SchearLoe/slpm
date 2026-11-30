import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';

/**
 * R2.1：用户目录（组织架构分配成员的选择器数据源）。
 * R3.1：高管（executive）授权 —— 仅 system_admin 可授予/撤销。
 */

const router = Router();

async function assertSystemAdmin(userId: string): Promise<void> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!me || me.role !== 'system_admin') throw new ApiError(403, '仅系统管理员可执行此操作');
}

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    await assertSystemAdmin(req.user!.sub);
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        avatar: true,
        email: true,
        role: true,
        departments: {
          where: { department: { archivedAt: null } },
          select: { isPrimary: true, department: { select: { id: true, name: true } } },
        },
      },
    });
    res.json({
      users: users.map((u) => ({
        id: u.id,
        name: u.name,
        avatar: u.avatar,
        email: u.email,
        // R3.1：role 下发（前端展示高管徽标/开关）
        role: u.role,
        departments: u.departments.map((d) => ({ id: d.department.id, name: d.department.name, isPrimary: d.isPrimary })),
      })),
    });
  }),
);

// ---- PATCH /api/users/:id/role —— 授予/撤销高管（R3.1，仅 system_admin）----
// 白名单只有 executive | 成员：授予/撤销领导驾驶舱访问权；system_admin 的授予仍走既有
// 受信路径（启动初始化/DB），此接口不提供，避免角色管理面扩散。
const roleSchema = z.object({ role: z.enum(['executive', '成员']) });

router.patch(
  '/:id/role',
  requireAuth,
  asyncHandler(async (req, res) => {
    await assertSystemAdmin(req.user!.sub);
    const targetId = req.params.id;
    if (!/^[a-z0-9]{20,40}$/i.test(targetId)) throw new ApiError(404, '用户不存在');
    const parsed = roleSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, name: true, role: true } });
    if (!target) throw new ApiError(404, '用户不存在');
    if (target.role === 'system_admin') throw new ApiError(400, '不能修改系统管理员的成员角色');

    const user = await prisma.user.update({
      where: { id: targetId },
      data: { role: parsed.data.role },
      select: { id: true, name: true, role: true },
    });

    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'executive_grant',
        target: `${user.name} ${parsed.data.role === 'executive' ? '获得' : '撤销'}高管（领导驾驶舱）权限`,
        metadata: { userId: targetId, role: parsed.data.role },
      },
      req,
    ).catch(() => {});

    res.json({ user });
  }),
);

export default router;
