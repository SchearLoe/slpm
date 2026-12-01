import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';

/**
 * R2.1：组织架构（部门/分组）。
 *
 * - 部门是组织级概念（不挂工作区），接口只挂 requireAuth（无 X-Workspace-Id 依赖）；
 * - 读：任何登录用户（协作页/选择器/档案展示都需要）；
 * - 写：仅 system_admin（组织架构属全局治理配置）；
 * - 删除为软删除（archivedAt），归属关联保留 —— 工时按「当时部门」归集的历史快照留路。
 * - 部门主管（leaderId）可看本部门成员工时（权限扩展在 timelog.routes.ts）。
 */

const router = Router();

// 所有实体 id 恒为 prisma cuid（小写字母数字 ~25 位），入口白名单校验
const CUID_RE = /^[a-z0-9]{20,40}$/;

async function assertSystemAdmin(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user || user.role !== 'system_admin') {
    throw new ApiError(403, '组织架构仅系统管理员可维护');
  }
}

// 部门统一返回 shape（含主管 + 成员摘要；成员按 isPrimary/姓名排序由前端处理）
const DEPT_INCLUDE = {
  leader: { select: { id: true, name: true, avatar: true } },
  members: {
    select: { userId: true, isPrimary: true, user: { select: { id: true, name: true, avatar: true } } },
  },
} as const;

type DeptRow = {
  id: string;
  name: string;
  parentId: string | null;
  costRate: number | null;
  leader: { id: string; name: string; avatar: string | null } | null;
  members: { userId: string; isPrimary: boolean; user: { id: string; name: string; avatar: string | null } }[];
};

function publicDept(d: DeptRow) {
  return {
    id: d.id,
    name: d.name,
    parentId: d.parentId,
    // R3.2：成本单价下发给 system_admin（组织架构可编辑）；普通成员仅展示用途
    costRate: d.costRate,
    leader: d.leader,
    members: d.members.map((m) => ({ userId: m.userId, name: m.user.name, avatar: m.user.avatar, isPrimary: m.isPrimary })),
    memberCount: d.members.length,
  };
}

// ---- GET /api/departments —— 在职部门列表（前端组树）----
router.get(
  '/',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const depts = await prisma.department.findMany({
      where: { archivedAt: null },
      orderBy: [{ name: 'asc' }],
      select: { id: true, name: true, parentId: true, costRate: true, ...DEPT_INCLUDE },
    });
    res.json({ departments: depts.map(publicDept) });
  }),
);

// ---- POST /api/departments —— 新建部门（system_admin）----
const createSchema = z.object({
  name: z.string().min(1, '部门名称必填').max(60),
  parentId: z.string().optional().nullable(),
  leaderId: z.string().optional().nullable(),
  memberIds: z.array(z.string()).optional().default([]),
});

router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;
    await assertSystemAdmin(req.user!.sub);

    for (const id of [d.parentId, d.leaderId, ...d.memberIds]) {
      if (id && !CUID_RE.test(id)) throw new ApiError(400, '参数校验失败：非法 id');
    }
    if (d.parentId) {
      const parent = await prisma.department.findFirst({ where: { id: d.parentId, archivedAt: null }, select: { id: true } });
      if (!parent) throw new ApiError(400, '上级部门不存在或已归档');
    }
    if (d.leaderId) {
      const leader = await prisma.user.findUnique({ where: { id: d.leaderId }, select: { id: true } });
      if (!leader) throw new ApiError(400, '部门主管用户不存在');
    }
    if (d.memberIds.length > 0) {
      const found = await prisma.user.count({ where: { id: { in: d.memberIds } } });
      if (found !== new Set(d.memberIds).size) throw new ApiError(400, '部分成员用户不存在');
    }

    const dept = await prisma.$transaction(async (tx) => {
      const created = await tx.department.create({
        data: { name: d.name, parentId: d.parentId ?? null, leaderId: d.leaderId ?? null },
        select: { id: true, name: true, parentId: true, costRate: true, ...DEPT_INCLUDE },
      });
      if (d.memberIds.length > 0) {
        await tx.userDepartment.createMany({
          data: d.memberIds.map((userId) => ({ userId, departmentId: created.id })),
          skipDuplicates: true,
        });
      }
      return tx.department.findUniqueOrThrow({ where: { id: created.id }, select: { id: true, name: true, parentId: true, costRate: true, ...DEPT_INCLUDE } });
    });

    writeAudit(
      { actorId: req.user!.sub, action: 'department_create', target: `新建部门「${dept.name}」（成员 ${d.memberIds.length} 人）` },
      req,
    ).catch(() => {});

    res.status(201).json({ department: publicDept(dept) });
  }),
);

// ---- PATCH /api/departments/:id —— 编辑（改名/移动/换主管/调整成员；system_admin）----
const updateSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  parentId: z.string().optional().nullable(),
  leaderId: z.string().optional().nullable(),
  memberIds: z.array(z.string()).optional(),
  // R3.2：人力成本单价（元/工时，部门均值）；null = 清除（该部门工时不计成本）
  costRate: z.number().min(0).max(100000).nullable().optional(),
});

router.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;
    await assertSystemAdmin(req.user!.sub);

    const deptId = req.params.id;
    if (!CUID_RE.test(deptId)) throw new ApiError(404, '部门不存在');
    const dept = await prisma.department.findFirst({ where: { id: deptId, archivedAt: null }, select: { id: true, name: true } });
    if (!dept) throw new ApiError(404, '部门不存在');

    for (const id of [d.parentId, d.leaderId, ...(d.memberIds ?? [])]) {
      if (id && !CUID_RE.test(id)) throw new ApiError(400, '参数校验失败：非法 id');
    }

    // 移动父级：防环 + 目标必须存在且未归档（不能把自己挂到自己的子孙上）
    if (d.parentId !== undefined && d.parentId !== null) {
      if (d.parentId === deptId) throw new ApiError(400, '上级部门不能是自己');
      let cursor: string | null = d.parentId;
      const guard = new Set<string>();
      while (cursor) {
        if (cursor === deptId) throw new ApiError(400, '不能把部门移动到自己的下级');
        if (guard.has(cursor)) break;
        guard.add(cursor);
        const row: { parentId: string | null; archivedAt: Date | null } | null = await prisma.department.findUnique({
          where: { id: cursor },
          select: { parentId: true, archivedAt: true },
        });
        if (!row || row.archivedAt) throw new ApiError(400, '上级部门不存在或已归档');
        cursor = row.parentId;
      }
    }
    if (d.leaderId !== undefined && d.leaderId !== null) {
      const leader = await prisma.user.findUnique({ where: { id: d.leaderId }, select: { id: true } });
      if (!leader) throw new ApiError(400, '部门主管用户不存在');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      if (d.name !== undefined) data.name = d.name;
      if (d.parentId !== undefined) data.parentId = d.parentId;
      if (d.leaderId !== undefined) data.leaderId = d.leaderId;
      if (d.costRate !== undefined) data.costRate = d.costRate;
      if (Object.keys(data).length > 0) {
        await tx.department.update({ where: { id: deptId }, data });
      }
      // memberIds 全量替换（集合差量落地）
      if (d.memberIds !== undefined) {
        const keep = [...new Set(d.memberIds)];
        await tx.userDepartment.deleteMany({
          where: { departmentId: deptId, userId: { notIn: keep } },
        });
        if (keep.length > 0) {
          const found = await tx.user.count({ where: { id: { in: keep } } });
          if (found !== keep.length) throw new ApiError(400, '部分成员用户不存在');
          await tx.userDepartment.createMany({
            data: keep.map((userId) => ({ userId, departmentId: deptId })),
            skipDuplicates: true,
          });
        }
      }
      return tx.department.findUniqueOrThrow({ where: { id: deptId }, select: { id: true, name: true, parentId: true, costRate: true, ...DEPT_INCLUDE } });
    });

    writeAudit(
      { actorId: req.user!.sub, action: 'department_update', target: `更新部门「${updated.name}」` },
      req,
    ).catch(() => {});

    res.json({ department: publicDept(updated) });
  }),
);

// ---- DELETE /api/departments/:id —— 归档部门（软删除；归属保留，system_admin）----
router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await assertSystemAdmin(req.user!.sub);
    const deptId = req.params.id;
    if (!CUID_RE.test(deptId)) throw new ApiError(404, '部门不存在');

    const dept = await prisma.department.findFirst({ where: { id: deptId, archivedAt: null }, select: { id: true, name: true } });
    if (!dept) throw new ApiError(404, '部门不存在');

    await prisma.department.update({ where: { id: deptId }, data: { archivedAt: new Date() } });
    writeAudit(
      { actorId: req.user!.sub, action: 'department_archive', target: `归档部门「${dept.name}」（成员归属保留）` },
      req,
    ).catch(() => {});

    res.json({ ok: true });
  }),
);

export default router;
