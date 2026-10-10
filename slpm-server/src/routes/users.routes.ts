import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';

/**
 * R2.1：用户目录（组织架构分配成员的选择器数据源）。
 * 仅 system_admin 可读 —— 全量用户列表属组织治理数据，普通用户不可枚举。
 */

const router = Router();

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { role: true } });
    if (!me || me.role !== 'system_admin') {
      throw new ApiError(403, '用户目录仅系统管理员可查看');
    }
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        avatar: true,
        email: true,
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
        departments: u.departments.map((d) => ({ id: d.department.id, name: d.department.name, isPrimary: d.isPrimary })),
      })),
    });
  }),
);

export default router;
