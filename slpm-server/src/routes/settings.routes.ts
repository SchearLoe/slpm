import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, requireAuth } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';

const router = Router();

// 与 schema.prisma / auth.routes.ts 保持一致的默认值
const DEFAULT_SETTINGS = {
  accentColor: 'emerald',
  glassBlur: 'ultra',
  colorMode: 'dark',
  enableConfetti: true,
  // P4-2：通知偏好
  notifyMention: true,
  notifyAssign: true,
  notifyDeadline: true,
  // R2.0：关注动态
  notifyWatch: true,
};

// PUT 校验：三个字段均校验枚举/类型，防注入与脏数据
const updateSchema = z.object({
  accentColor: z.enum(['emerald', 'cyan', 'purple']).optional(),
  glassBlur: z.enum(['standard', 'ultra', 'max']).optional(),
  // P12：色彩模式（深色 / 亮色）
  colorMode: z.enum(['dark', 'light']).optional(),
  enableConfetti: z.boolean().optional(),
  // P4-2：通知偏好（@提及 / 任务指派 / 截止提醒）
  notifyMention: z.boolean().optional(),
  notifyAssign: z.boolean().optional(),
  notifyDeadline: z.boolean().optional(),
  // R2.0：关注动态
  notifyWatch: z.boolean().optional(),
});

// ---- GET /api/settings ----
// 读取当前用户设置；记录缺失时返回默认值（兜底旧用户）
router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const record = await prisma.userSettings.findUnique({
      where: { userId: req.user!.sub },
    });
    res.json({
      settings: record
        ? {
            accentColor: record.accentColor as 'emerald' | 'cyan' | 'purple',
            glassBlur: record.glassBlur as 'standard' | 'ultra' | 'max',
            colorMode: (record.colorMode as 'dark' | 'light') ?? 'dark',
            enableConfetti: record.enableConfetti,
            notifyMention: record.notifyMention,
            notifyAssign: record.notifyAssign,
            notifyDeadline: record.notifyDeadline,
            notifyWatch: record.notifyWatch,
          }
        : { ...DEFAULT_SETTINGS },
    });
  }),
);

// ---- PUT /api/settings ----
// 部分更新；用 upsert 兜底用户尚未有设置记录的情况
router.put(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, '参数校验失败', parsed.error.flatten());

    const data = parsed.data;
    const record = await prisma.userSettings.upsert({
      where: { userId: req.user!.sub },
      // 合并默认值，确保新记录字段完整
      create: {
        userId: req.user!.sub,
        accentColor: data.accentColor ?? DEFAULT_SETTINGS.accentColor,
        glassBlur: data.glassBlur ?? DEFAULT_SETTINGS.glassBlur,
        colorMode: data.colorMode ?? DEFAULT_SETTINGS.colorMode,
        enableConfetti: data.enableConfetti ?? DEFAULT_SETTINGS.enableConfetti,
        notifyMention: data.notifyMention ?? DEFAULT_SETTINGS.notifyMention,
        notifyAssign: data.notifyAssign ?? DEFAULT_SETTINGS.notifyAssign,
        notifyDeadline: data.notifyDeadline ?? DEFAULT_SETTINGS.notifyDeadline,
        notifyWatch: data.notifyWatch ?? DEFAULT_SETTINGS.notifyWatch,
      },
      update: data,
    });

    res.json({
      settings: {
        accentColor: record.accentColor as 'emerald' | 'cyan' | 'purple',
        glassBlur: record.glassBlur as 'standard' | 'ultra' | 'max',
        colorMode: (record.colorMode as 'dark' | 'light') ?? 'dark',
        enableConfetti: record.enableConfetti,
        notifyMention: record.notifyMention,
        notifyAssign: record.notifyAssign,
        notifyDeadline: record.notifyDeadline,
        notifyWatch: record.notifyWatch,
      },
    });
  }),
);

export default router;
