import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { writeAudit } from '../lib/audit.js';
import { emitToUser } from '../lib/ws.js';

/**
 * R3.4：客户门户 —— 免登录只读分享链接 + 阶段交付物 + 验收单在线确认（姓名回传）。
 *
 * 两个路由器：
 *  - default（管理端，挂 /api/workspaces）：分享链接 CRUD/吊销、验收单 CRUD/作废、
 *    文件客户可见性标记。权限口径与工作区 admin | pm（同 R3.2 contract.routes）。
 *  - portalPublicRoutes（客户端，挂 /api/portal）：token 寻址、无 JWT。
 *    token 为 32 位随机 hex（不可枚举）；独立限流（每 IP 120/min）。
 *
 * 客户端可见面（最小披露）：项目名/阶段/客户名/计划日期、任务与里程碑完成统计、
 * portalVisible 交付物（下载）、验收单（确认回传签署人姓名 + 备注）。
 * 不含：成本、工时、成员、审计、内部备注。
 */

const router = Router();

/** 客户端免登录限流：每 IP 每分钟 120 次（门户页加载 ≈ 2~3 个请求） */
export const portalPublicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '访问过于频繁，请稍后再试' },
  handler: (req, res) => {
    console.warn(`[rateLimit] portal ${req.ip} ${req.method} ${req.path}`);
    res.status(429).json({ error: '访问过于频繁，请稍后再试' });
  },
});

/** 校验用户在工作区内的角色是否满足要求（同 contract.routes 口径） */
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

/** best-effort 客户端 IP（同 audit.extractIp 口径，不额外导出） */
function clientIp(req: { ip?: string; headers: Record<string, unknown> }): string | null {
  const fwd = req.headers['x-forwarded-for'];
  const first = typeof fwd === 'string' ? fwd.split(',')[0]?.trim() : undefined;
  return first || req.ip || null;
}

// ============================================================================
// 客户端（公开，token 寻址）—— portalPublicRoutes，挂 /api/portal
// ============================================================================

export const portalPublicRoutes = Router();
portalPublicRoutes.use(portalPublicLimiter);

type ShareRow = {
  id: string;
  workspaceId: string;
  token: string;
  label: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

/** token 解析 + 有效性判定：404 不存在；403 已吊销 / 已过期（前端按 message 降级） */
async function resolveShare(token: string): Promise<ShareRow> {
  const share = await prisma.portalShare.findUnique({
    where: { token },
    select: { id: true, workspaceId: true, token: true, label: true, expiresAt: true, revokedAt: true },
  });
  if (!share) throw new ApiError(404, '分享链接不存在或已被删除');
  if (share.revokedAt) throw new ApiError(403, '分享链接已被吊销');
  if (share.expiresAt && share.expiresAt.getTime() < Date.now()) throw new ApiError(403, '分享链接已过期');
  return share;
}

/** 门户快照聚合（项目概况 + 交付物 + 验收单） */
async function buildPortalPayload(workspaceId: string) {
  const [workspace, tasks, files, acceptances] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        name: true,
        stage: true,
        clientName: true,
        contractNo: true,
        planStart: true,
        planEnd: true,
        stageChangedAt: true,
        projectManager: true,
      },
    }),
    prisma.task.findMany({
      where: { workspaceId },
      select: { id: true, status: true, milestone: true },
    }),
    prisma.fileRecord.findMany({
      where: { workspaceId, portalVisible: true, archivedAt: null },
      orderBy: [{ stage: 'asc' }, { createdAt: 'desc' }],
      select: { id: true, title: true, originalName: true, mimeType: true, size: true, stage: true, createdAt: true },
    }),
    prisma.acceptanceRecord.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        stage: true,
        description: true,
        status: true,
        fileIds: true,
        signerName: true,
        comment: true,
        confirmedAt: true,
      },
    }),
  ]);
  if (!workspace) throw new ApiError(404, '项目不存在');

  const total = tasks.length;
  const done = tasks.filter((t) => t.status === '已完成').length;
  const msTotal = tasks.filter((t) => t.milestone).length;
  const msDone = tasks.filter((t) => t.milestone && t.status === '已完成').length;
  const fileTitleById = new Map(files.map((f) => [f.id, f.title]));

  return {
    project: {
      ...workspace,
      // 客户侧不暴露内部阶段变更人
      stageChangedAt: workspace.stageChangedAt,
    },
    stats: {
      tasks: { total, done },
      milestones: { total: msTotal, done: msDone },
      progress: total > 0 ? Math.round((done / total) * 100) : 0,
    },
    files,
    acceptances: acceptances.map((a) => ({
      ...a,
      // 验收单关联的文件若后来被取消可见，仅保留标题位（下载走可见性校验）
      files: a.fileIds.map((fid) => ({ id: fid, title: fileTitleById.get(fid) ?? '交付物' })),
    })),
  };
}

// GET /api/portal/:token —— 门户页数据（访问计数 best-effort +1）
portalPublicRoutes.get(
  '/:token',
  asyncHandler(async (req, res) => {
    const share = await resolveShare(req.params.token);
    const payload = await buildPortalPayload(share.workspaceId);

    // 访问计数（失败不影响响应）
    void prisma.portalShare
      .update({
        where: { id: share.id },
        data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
      })
      .catch(() => {});

    res.json({
      portal: {
        share: { label: share.label, expiresAt: share.expiresAt },
        ...payload,
      },
    });
  }),
);

// GET /api/portal/:token/files/:fileId/download —— 交付物下载（须 portalVisible）
portalPublicRoutes.get(
  '/:token/files/:fileId/download',
  asyncHandler(async (req, res) => {
    const share = await resolveShare(req.params.token);
    const record = await prisma.fileRecord.findFirst({
      where: {
        id: req.params.fileId,
        workspaceId: share.workspaceId,
        portalVisible: true,
        archivedAt: null,
      },
      select: { originalName: true, mimeType: true, size: true, storagePath: true },
    });
    if (!record) throw new ApiError(404, '文件不存在或未对客户开放');

    // 防路径穿越：storagePath 只取文件名部分，目录一律用分享归属的工作区 id
    const absPath = path.join(env.uploadDir, share.workspaceId, path.basename(record.storagePath));
    if (!fs.existsSync(absPath)) throw new ApiError(404, '文件已被移除');
    res.download(absPath, record.originalName, {
      headers: { 'Content-Type': record.mimeType, 'X-Content-Type-Options': 'nosniff' },
    });
  }),
);

// POST /api/portal/:token/acceptances/:accId/confirm —— 客户在线确认（姓名回传）
const confirmSchema = z.object({
  signerName: z.string().trim().min(1, '签署人姓名必填').max(40),
  comment: z.string().trim().max(200).optional(),
});

portalPublicRoutes.post(
  '/:token/acceptances/:accId/confirm',
  asyncHandler(async (req, res) => {
    const share = await resolveShare(req.params.token);
    const parsed = confirmSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const acc = await prisma.acceptanceRecord.findFirst({
      where: { id: req.params.accId, workspaceId: share.workspaceId },
    });
    if (!acc) throw new ApiError(404, '验收单不存在');
    if (acc.status === 'confirmed') throw new ApiError(409, '该验收单已确认，无需重复确认');
    if (acc.status === 'void') throw new ApiError(409, '该验收单已作废');

    const updated = await prisma.acceptanceRecord.update({
      where: { id: acc.id },
      data: {
        status: 'confirmed',
        signerName: d.signerName,
        comment: d.comment ?? '',
        confirmedAt: new Date(),
        confirmedIp: clientIp(req),
      },
    });

    // 审计：操作者为客户（外部），actorId 记链接创建者所属工作区上下文 + metadata 存签署人
    writeAudit(
      {
        action: 'portal_acceptance_confirm',
        target: `客户确认验收单「${acc.title}」（签署人：${d.signerName}）`,
        workspaceId: share.workspaceId,
        metadata: { via: 'portal', acceptanceId: acc.id, signerName: d.signerName, comment: d.comment ?? '' },
      },
      req,
    ).catch(() => {});

    // 通知工作区 admin/pm（best-effort）
    try {
      const managers = await prisma.workspaceMember.findMany({
        where: { workspaceId: share.workspaceId, role: { in: ['admin', 'pm'] } },
        select: { userId: true },
      });
      if (managers.length > 0) {
        const title = `验收确认：${acc.title}`;
        const body = `客户 ${d.signerName} 已在线确认验收单「${acc.title}」${d.comment ? `：${d.comment}` : ''}`;
        await prisma.notification.createMany({
          data: managers.map((m) => ({ userId: m.userId, workspaceId: share.workspaceId, type: 'system', title, body })),
        });
        for (const m of managers) emitToUser(m.userId, 'notification', { type: 'system', snippet: title });
      }
    } catch {
      /* 通知失败不影响确认结果 */
    }

    res.json({ acceptance: updated });
  }),
);

// ============================================================================
// 管理端（requireAuth + admin/pm）—— default，挂 /api/workspaces
// ============================================================================

// GET /api/workspaces/:id/portal —— 管理台聚合：分享链接 + 验收单 + 可见交付物数
router.get(
  '/:id/portal',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);

    const [shares, acceptanceRows, wsFiles, visibleFileCount] = await Promise.all([
      prisma.portalShare.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          token: true,
          label: true,
          expiresAt: true,
          revokedAt: true,
          viewCount: true,
          lastViewedAt: true,
          createdAt: true,
          creator: { select: { id: true, name: true } },
        },
      }),
      prisma.acceptanceRecord.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          stage: true,
          description: true,
          status: true,
          fileIds: true,
          signerName: true,
          comment: true,
          confirmedAt: true,
          createdAt: true,
          creator: { select: { id: true, name: true } },
        },
      }),
      // 验收单关联交付物的标题位（与公开快照同构，前端行渲染依赖 files[]）
      prisma.fileRecord.findMany({ where: { workspaceId }, select: { id: true, title: true } }),
      prisma.fileRecord.count({ where: { workspaceId, portalVisible: true, archivedAt: null } }),
    ]);
    const fileTitleById = new Map(wsFiles.map((f) => [f.id, f.title]));
    const acceptances = acceptanceRows.map((a) => ({
      ...a,
      files: a.fileIds.map((fid) => ({ id: fid, title: fileTitleById.get(fid) ?? '交付物' })),
    }));

    res.json({ portal: { shares, acceptances, visibleFileCount } });
  }),
);

// ---- 分享链接 ----

const shareCreateSchema = z.object({
  label: z.string().trim().max(40).optional(),
  expiresDays: z.number().int().min(1).max(365).nullable().optional(), // null = 永久
});

// POST /api/workspaces/:id/portal/shares —— 创建分享链接
router.post(
  '/:id/portal/shares',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const parsed = shareCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    // 32 位随机 hex token；极小概率碰撞时重试
    let token = '';
    for (let i = 0; i < 3; i++) {
      token = crypto.randomBytes(16).toString('hex');
      const exists = await prisma.portalShare.findUnique({ where: { token }, select: { id: true } });
      if (!exists) break;
    }

    const share = await prisma.portalShare.create({
      data: {
        workspaceId,
        token,
        label: d.label ?? '',
        expiresAt: d.expiresDays ? new Date(Date.now() + d.expiresDays * 86400000) : null,
        createdBy: req.user!.sub,
      },
      select: { id: true, token: true, label: true, expiresAt: true, createdAt: true },
    });
    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'portal_share_create',
        target: `创建门户分享链接「${share.label || '未命名'}」${d.expiresDays ? `（${d.expiresDays} 天有效）` : '（永久）'}`,
        workspaceId,
        metadata: { shareId: share.id, expiresDays: d.expiresDays ?? null },
      },
      req,
    ).catch(() => {});
    res.status(201).json({ share });
  }),
);

const shareUpdateSchema = z.object({
  label: z.string().trim().max(40).optional(),
  expiresDays: z.number().int().min(1).max(365).nullable().optional(),
  revoked: z.boolean().optional(), // true 吊销 / false 恢复
});

// PATCH /api/workspaces/:id/portal/shares/:shareId —— 改名/改有效期/吊销/恢复
router.patch(
  '/:id/portal/shares/:shareId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const share = await prisma.portalShare.findFirst({ where: { id: req.params.shareId, workspaceId } });
    if (!share) throw new ApiError(404, '分享链接不存在');
    const parsed = shareUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const updated = await prisma.portalShare.update({
      where: { id: share.id },
      data: {
        ...(d.label !== undefined ? { label: d.label } : {}),
        ...(d.expiresDays !== undefined
          ? { expiresAt: d.expiresDays === null ? null : new Date(Date.now() + d.expiresDays * 86400000) }
          : {}),
        ...(d.revoked !== undefined
          ? { revokedAt: d.revoked ? new Date() : null, revokedBy: d.revoked ? req.user!.sub : null }
          : {}),
      },
      select: { id: true, token: true, label: true, expiresAt: true, revokedAt: true },
    });

    const action =
      d.revoked === true ? 'portal_share_revoke' : d.revoked === false ? 'portal_share_restore' : 'portal_share_update';
    const target =
      d.revoked === true
        ? `吊销门户分享链接「${updated.label || '未命名'}」`
        : d.revoked === false
          ? `恢复门户分享链接「${updated.label || '未命名'}」`
          : `更新门户分享链接「${updated.label || '未命名'}」`;
    writeAudit({ actorId: req.user!.sub, action, target, workspaceId, metadata: { shareId: share.id } }, req).catch(() => {});
    res.json({ share: updated });
  }),
);

// DELETE /api/workspaces/:id/portal/shares/:shareId —— 删除链接（验收单不受影响）
router.delete(
  '/:id/portal/shares/:shareId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const share = await prisma.portalShare.findFirst({ where: { id: req.params.shareId, workspaceId } });
    if (!share) throw new ApiError(404, '分享链接不存在');
    await prisma.portalShare.delete({ where: { id: share.id } });
    writeAudit(
      { actorId: req.user!.sub, action: 'portal_share_delete', target: `删除门户分享链接「${share.label || '未命名'}」`, workspaceId },
      req,
    ).catch(() => {});
    res.json({ ok: true });
  }),
);

// ---- 验收单 ----

const accCreateSchema = z.object({
  title: z.string().trim().min(1, '验收单标题必填').max(80),
  stage: z.string().trim().max(20).optional(),
  description: z.string().trim().max(2000).optional(),
  fileIds: z.array(z.string().min(1)).max(20).optional(),
});

const accUpdateSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  stage: z.string().trim().max(20).optional(),
  description: z.string().trim().max(2000).optional(),
  fileIds: z.array(z.string().min(1)).max(20).optional(),
  status: z.enum(['pending', 'void']).optional(), // pending ↔ void（confirmed 由客户侧产生，管理端可作废）
});

/** fileIds 校验：全部属于该工作区（可见性在门户展示/下载侧过滤） */
async function assertFileIds(workspaceId: string, fileIds: string[]): Promise<void> {
  if (fileIds.length === 0) return;
  const count = await prisma.fileRecord.count({ where: { id: { in: fileIds }, workspaceId } });
  if (count !== fileIds.length) throw new ApiError(400, '关联文件包含无效项（不属于该工作区）');
}

// POST /api/workspaces/:id/portal/acceptances —— 新建验收单
router.post(
  '/:id/portal/acceptances',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const parsed = accCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;
    await assertFileIds(workspaceId, d.fileIds ?? []);

    const acc = await prisma.acceptanceRecord.create({
      data: {
        workspaceId,
        title: d.title,
        stage: d.stage ?? '',
        description: d.description ?? '',
        fileIds: d.fileIds ?? [],
        createdBy: req.user!.sub,
      },
    });
    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'portal_acceptance_create',
        target: `新建验收单「${acc.title}」`,
        workspaceId,
        metadata: { acceptanceId: acc.id, fileCount: acc.fileIds.length },
      },
      req,
    ).catch(() => {});
    res.status(201).json({ acceptance: acc });
  }),
);

// PATCH /api/workspaces/:id/portal/acceptances/:accId —— 编辑 / 作废 / 重开
router.patch(
  '/:id/portal/acceptances/:accId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const acc = await prisma.acceptanceRecord.findFirst({ where: { id: req.params.accId, workspaceId } });
    if (!acc) throw new ApiError(404, '验收单不存在');
    const parsed = accUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;
    if (d.fileIds) await assertFileIds(workspaceId, d.fileIds);

    const statusChanged = d.status !== undefined && d.status !== acc.status;
    const updated = await prisma.acceptanceRecord.update({
      where: { id: acc.id },
      data: {
        ...(d.title !== undefined ? { title: d.title } : {}),
        ...(d.stage !== undefined ? { stage: d.stage } : {}),
        ...(d.description !== undefined ? { description: d.description } : {}),
        ...(d.fileIds !== undefined ? { fileIds: d.fileIds } : {}),
        ...(d.status !== undefined ? { status: d.status } : {}),
        // 作废 → 重开时清空客户回传（重新走确认流程）
        ...(statusChanged && d.status === 'pending' && acc.status === 'void'
          ? { signerName: '', comment: '', confirmedAt: null, confirmedIp: null }
          : {}),
      },
    });

    const action = statusChanged ? (d.status === 'void' ? 'portal_acceptance_void' : 'portal_acceptance_reopen') : 'portal_acceptance_update';
    const target = statusChanged
      ? `${d.status === 'void' ? '作废' : '重开'}验收单「${updated.title}」`
      : `更新验收单「${updated.title}」`;
    writeAudit({ actorId: req.user!.sub, action, target, workspaceId, metadata: { acceptanceId: acc.id } }, req).catch(() => {});
    res.json({ acceptance: updated });
  }),
);

// DELETE /api/workspaces/:id/portal/acceptances/:accId —— 删除验收单
router.delete(
  '/:id/portal/acceptances/:accId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const acc = await prisma.acceptanceRecord.findFirst({ where: { id: req.params.accId, workspaceId } });
    if (!acc) throw new ApiError(404, '验收单不存在');
    await prisma.acceptanceRecord.delete({ where: { id: acc.id } });
    writeAudit(
      { actorId: req.user!.sub, action: 'portal_acceptance_delete', target: `删除验收单「${acc.title}」`, workspaceId },
      req,
    ).catch(() => {});
    res.json({ ok: true });
  }),
);

// ---- 交付物客户可见性 ----

const fileVisSchema = z.object({
  portalVisible: z.boolean().optional(),
  stage: z.string().trim().max(20).optional(),
});

// PATCH /api/workspaces/:id/portal/files/:fileId —— 标记/取消客户可见 + 阶段归属
router.patch(
  '/:id/portal/files/:fileId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = req.params.id;
    await assertWsRole(req.user!.sub, workspaceId, ['admin', 'pm']);
    const file = await prisma.fileRecord.findFirst({ where: { id: req.params.fileId, workspaceId } });
    if (!file) throw new ApiError(404, '文件不存在');
    const parsed = fileVisSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const updated = await prisma.fileRecord.update({
      where: { id: file.id },
      data: {
        ...(d.portalVisible !== undefined ? { portalVisible: d.portalVisible } : {}),
        ...(d.stage !== undefined ? { stage: d.stage } : {}),
      },
      select: { id: true, title: true, portalVisible: true, stage: true },
    });
    writeAudit(
      {
        actorId: req.user!.sub,
        action: 'portal_file_visible',
        target: `文件「${updated.title}」客户可见性 → ${updated.portalVisible ? '开' : '关'}${updated.stage ? `（阶段：${updated.stage}）` : ''}`,
        workspaceId,
        metadata: { fileId: updated.id, portalVisible: updated.portalVisible, stage: updated.stage },
      },
      req,
    ).catch(() => {});
    res.json({ file: updated });
  }),
);

export default router;