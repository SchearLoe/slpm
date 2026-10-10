import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../middleware/workspace.js';
import { ApiError } from '../middleware/error.js';

const router = Router();

// 标准化分类（与前端 KnowledgeBasePage 一致）
const CATEGORIES = ['UI/UX 规范', '技术架构', '团队流程', '质量保障'] as const;

// 脱敏后的文章对象（含收藏状态：当前用户是否在 starredByIds 内）
function publicArticle(
  a: {
    id: string;
    title: string;
    body?: string; // P5-1：列表不返回 body（节省传输），详情页才有
    category: string;
    starredByIds: string[];
    views: number;
    pinned: boolean;
    authorId: string;
    workspaceId: string;
    createdAt: Date;
    updatedAt: Date;
    author?: { id: string; name: string; avatar: string | null } | null;
  },
  currentUserId: string,
) {
  return {
    id: a.id,
    title: a.title,
    body: a.body ?? '', // 列表为空串，详情页有完整正文
    category: a.category,
    views: a.views,
    pinned: a.pinned,
    starred: a.starredByIds.includes(currentUserId),
    author: a.author
      ? { id: a.author.id, name: a.author.name, avatar: a.author.avatar ?? a.author.name.slice(0, 2).toUpperCase() }
      : { id: a.authorId, name: '未知', avatar: 'U' },
    authorId: a.authorId,
    workspaceId: a.workspaceId,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

// ---- GET /api/articles ----
// 可选 query: category（精确分类）、starred=true（仅收藏）、trash=true（回收站，R2.0）、page/pageSize（P5-1 分页）
import { MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE } from '../lib/constants.js';
import { writeAudit } from '../lib/audit.js';

router.get(
  '/',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const onlyStarred = req.query.starred === 'true';
    // R2.0：软删除 —— 默认只看回收站外；trash=true 只看回收站内
    const inTrash = req.query.trash === 'true';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(req.query.pageSize) || DEFAULT_PAGE_SIZE));

    const where: Record<string, unknown> = {
      workspaceId: req.workspace!.id,
      ...(inTrash ? { archivedAt: { not: null } } : { archivedAt: null }),
    };
    if (category && CATEGORIES.includes(category as (typeof CATEGORIES)[number])) {
      where.category = category;
    }
    if (onlyStarred) {
      where.starredByIds = { has: req.user!.sub };
    }

    const [articles, total] = await Promise.all([
      prisma.knowledgeArticle.findMany({
        where,
        orderBy: inTrash ? { archivedAt: 'desc' } : [{ pinned: 'desc' }, { createdAt: 'desc' }],
        take: pageSize,
        skip: (page - 1) * pageSize,
        // P5-1：列表不返回完整 body（避免传输浪费），详情页才取 body
        select: {
          id: true, title: true, category: true, views: true, pinned: true,
          starredByIds: true, authorId: true, workspaceId: true, archivedAt: true,
          createdAt: true, updatedAt: true,
          author: { select: { id: true, name: true, avatar: true } },
        },
      }),
      prisma.knowledgeArticle.count({ where }),
    ]);

    res.json({ articles: articles.map((a) => publicArticle(a, req.user!.sub)), total, page, pageSize, hasMore: page * pageSize < total });
  }),
);

// ---- POST /api/articles ----
const createSchema = z.object({
  title: z.string().min(1, '标题必填').max(200),
  body: z.string().max(20000).optional().default(''),
  category: z.enum(CATEGORIES).optional().default('UI/UX 规范'),
});

router.post(
  '/',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const article = await prisma.knowledgeArticle.create({
      data: {
        title: d.title,
        body: d.body,
        category: d.category,
        views: 1, // 发布即 1 次浏览
        authorId: req.user!.sub,
        workspaceId: req.workspace!.id,
      },
      include: { author: { select: { id: true, name: true, avatar: true } } },
    });

    res.status(201).json({ article: publicArticle(article, req.user!.sub) });
  }),
);

// ---- GET /api/articles/:id ----
// 打开详情：浏览量 +1（确保事务内 increment，避免并发丢失）。回收站内文章不返回（R2.0）。
router.get(
  '/:id',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const article = await prisma.knowledgeArticle.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id, archivedAt: null },
      include: { author: { select: { id: true, name: true, avatar: true } } },
    });
    if (!article) throw new ApiError(404, '文章不存在或无权访问');

    // 浏览量自增（独立查询，失败不影响返回）
    const updated = await prisma.knowledgeArticle
      .update({
        where: { id: article.id },
        data: { views: { increment: 1 } },
        include: { author: { select: { id: true, name: true, avatar: true } } },
      })
      .catch(() => article);

    res.json({ article: publicArticle(updated, req.user!.sub) });
  }),
);

// ---- PATCH /api/articles/:id ----
const updateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  body: z.string().max(20000).optional(),
  category: z.enum(CATEGORIES).optional(),
  pinned: z.boolean().optional(),
});

router.patch(
  '/:id',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());
    const d = parsed.data;

    const data: Record<string, unknown> = {};
    if (d.title !== undefined) data.title = d.title;
    if (d.body !== undefined) data.body = d.body;
    if (d.category !== undefined) data.category = d.category;
    // P8 安全修复（L2）：置顶是工作区级管理动作，限 admin/pm（普通成员可改标题/正文/分类）。
    if (d.pinned !== undefined) {
      const role = req.workspace!.role;
      if (role !== 'admin' && role !== 'pm') {
        throw new ApiError(403, '仅管理员/PM 可置顶文章');
      }
      data.pinned = d.pinned;
    }

    // 工作区内文章（非成员访问会被 findFirst 拦截在 update 报错前）
    const article = await prisma.knowledgeArticle.update({
      where: { id: req.params.id, workspaceId: req.workspace!.id },
      data,
      include: { author: { select: { id: true, name: true, avatar: true } } },
    });

    res.json({ article: publicArticle(article, req.user!.sub) });
  }),
);

// ---- PATCH /api/articles/:id/star ----
// 切换当前用户的收藏状态：已收藏 → 取消；未收藏 → 加入
router.patch(
  '/:id/star',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const article = await prisma.knowledgeArticle.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id },
      select: { id: true, starredByIds: true },
    });
    if (!article) throw new ApiError(404, '文章不存在或无权访问');

    const uid = req.user!.sub;
    const starred = article.starredByIds.includes(uid);
    const nextStarred = !starred;

    await prisma.knowledgeArticle.update({
      where: { id: article.id },
      data: nextStarred
        ? { starredByIds: { push: uid } }
        : { starredByIds: article.starredByIds.filter((x) => x !== uid) },
    });

    res.json({ id: article.id, starred: nextStarred });
  }),
);

// ---- DELETE /api/articles/:id ---- 移入回收站（R2.0：软删除，可恢复）
// 沿用原删除权限口径：仅作者本人或 admin/pm。
router.delete(
  '/:id',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const role = req.workspace!.role;
    const existing = await prisma.knowledgeArticle.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id, archivedAt: null },
      select: { authorId: true, title: true },
    });
    if (!existing) throw new ApiError(404, '文章不存在');
    if (existing.authorId !== req.user!.sub && role !== 'admin' && role !== 'pm') {
      throw new ApiError(403, '仅作者本人或管理员/PM 可删除文章');
    }
    await prisma.knowledgeArticle.update({
      where: { id: req.params.id },
      data: { archivedAt: new Date(), archivedBy: req.user!.sub },
    });
    res.json({ ok: true });
  }),
);

// ---- POST /api/articles/:id/restore —— 从回收站恢复（R2.0：作者或 admin/pm）----
router.post(
  '/:id/restore',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    const role = req.workspace!.role;
    const existing = await prisma.knowledgeArticle.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id, archivedAt: { not: null } },
      select: { authorId: true, title: true },
    });
    if (!existing) throw new ApiError(404, '回收站中不存在该文章');
    if (existing.authorId !== req.user!.sub && role !== 'admin' && role !== 'pm') {
      throw new ApiError(403, '仅作者本人或管理员/PM 可恢复文章');
    }
    const restored = await prisma.knowledgeArticle.update({
      where: { id: req.params.id },
      data: { archivedAt: null, archivedBy: null },
      include: { author: { select: { id: true, name: true, avatar: true } } },
    });
    res.json({ article: publicArticle(restored, req.user!.sub) });
  }),
);

// ---- DELETE /api/articles/:id/purge —— 彻底删除（R2.0：高危不可逆，仅 admin/pm）----
router.delete(
  '/:id/purge',
  requireAuth,
  requireWorkspace,
  asyncHandler(async (req, res) => {
    if (req.workspace!.role !== 'admin' && req.workspace!.role !== 'pm') {
      throw new ApiError(403, '彻底删除文章需管理员或项目经理权限');
    }
    const existing = await prisma.knowledgeArticle.findFirst({
      where: { id: req.params.id, workspaceId: req.workspace!.id },
      select: { id: true, title: true },
    });
    if (!existing) throw new ApiError(404, '文章不存在');
    await prisma.knowledgeArticle.delete({ where: { id: existing.id } });
    writeAudit(
      { actorId: req.user!.sub, action: 'article_purge', target: `彻底删除文章「${existing.title}」`, workspaceId: req.workspace!.id },
      req,
    ).catch(() => {});
    res.json({ ok: true });
  }),
);

export default router;
