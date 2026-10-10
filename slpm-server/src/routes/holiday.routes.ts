import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../middleware/workspace.js';
import { ApiError } from '../middleware/error.js';

/**
 * R2.0：工作日历（节假日）。
 *
 * - date 存 "YYYY-MM-DD" 本地日历日字符串（同 TimeLog，规避时区漂移）。
 * - 全局假期（workspaceId=null，如法定节假日）仅 system_admin 可维护；
 *   工作区假期（如调休/项目特殊休息日）admin/pm 可维护，同名日期覆盖全局口径。
 * - 消费方：前端甘特图（工作日口径拖拽/时长计算）与工作日相关统计。
 */

const router = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 所有实体 id 恒为 prisma cuid（小写字母数字 ~25 位），入口白名单校验
const CUID_RE = /^[a-z0-9]{20,40}$/;

// ---- GET /api/holidays —— 全局 + 当前工作区假期（按日期升序）----
router.get(
  '/',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const holidays = await prisma.holiday.findMany({
      where: { OR: [{ workspaceId: null }, { workspaceId: req.workspace!.id }] },
      orderBy: { date: 'asc' },
      select: { id: true, date: true, name: true, workspaceId: true },
    });
    res.json({ holidays });
  }),
);

// ---- POST /api/holidays —— 新增/覆盖假期 ----
const createSchema = z.object({
  date: z.string().regex(DATE_RE, '日期格式应为 YYYY-MM-DD'),
  name: z.string().max(60).optional().default(''),
  scope: z.enum(['workspace', 'global']).optional().default('workspace'),
});

router.post(
  '/',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const { date, name, scope } = parsed.data;

    // 全局假期需 system_admin（查 DB 取最新角色，同 requireSystemAdmin 口径）
    if (scope === 'global') {
      const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { role: true } });
      if (!user || user.role !== 'system_admin') {
        throw new ApiError(403, '全局节假日仅系统管理员可维护（工作区假期需管理员/PM）');
      }
    } else if (req.workspace!.role !== 'admin' && req.workspace!.role !== 'pm') {
      throw new ApiError(403, '仅管理员或项目经理可维护工作区节假日');
    }

    const workspaceId = scope === 'global' ? null : req.workspace!.id;
    // 同一 (workspaceId, date) 幂等覆盖（全局行 workspaceId 为 null，不能用复合唯一 upsert）
    const existing = await prisma.holiday.findFirst({ where: { workspaceId, date }, select: { id: true } });
    const holiday = existing
      ? await prisma.holiday.update({
          where: { id: existing.id },
          data: { name },
          select: { id: true, date: true, name: true, workspaceId: true },
        })
      : await prisma.holiday.create({
          data: { date, name, workspaceId, createdBy: req.user!.sub },
          select: { id: true, date: true, name: true, workspaceId: true },
        });

    res.status(201).json({ holiday });
  }),
);

// ---- DELETE /api/holidays/:id —— 删除假期（工作区行：admin/pm；全局行：system_admin）----
router.delete(
  '/:id',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const holidayId = String(req.params.id ?? '');
    if (!CUID_RE.test(holidayId)) throw new ApiError(404, '节假日不存在');

    const holiday = await prisma.holiday.findFirst({
      where: { id: holidayId, OR: [{ workspaceId: null }, { workspaceId: req.workspace!.id }] },
      select: { id: true, workspaceId: true },
    });
    if (!holiday) throw new ApiError(404, '节假日不存在');

    if (holiday.workspaceId === null) {
      const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { role: true } });
      if (!user || user.role !== 'system_admin') {
        throw new ApiError(403, '全局节假日仅系统管理员可维护');
      }
    } else if (req.workspace!.role !== 'admin' && req.workspace!.role !== 'pm') {
      throw new ApiError(403, '仅管理员或项目经理可维护工作区节假日');
    }

    await prisma.holiday.delete({ where: { id: holiday.id } });
    res.json({ ok: true });
  }),
);

export default router;
