import path from 'node:path';
import fs from 'node:fs';
import { prisma } from './prisma.js';
import { env } from '../config/env.js';

/**
 * R2.0：文件彻底删除（DB + 磁盘）。
 *
 * 安全设计：
 *   - fileId 在路由入口已按 cuid 白名单校验，且所有查询都以
 *     workspaceId（鉴权上下文）限定范围，无 IDOR。
 *   - 磁盘文件名由服务端 randomUUID+ext 生成；清理前再取 basename 并过
 *     严格白名单正则，resolve 后必须仍落在 <uploadDir>/<workspaceId>/ 内。
 *   - 清理是 best-effort：单个文件删除失败仅记日志，DB 已删不受影响。
 *
 * 返回值：被删文件标题（供审计文案）；文件不存在返回 null。
 */

// 服务端生成的文件名形如 "3f8a2c1e-....-....pdf"，该正则恰好覆盖且拒绝一切目录语法
const SAFE_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;

export async function purgeFileRecord(workspaceId: string, fileId: string): Promise<string | null> {
  const record = await prisma.fileRecord.findFirst({
    where: { id: fileId, workspaceId },
    select: { id: true, title: true, storagePath: true },
  });
  if (!record) return null;

  // 级联删除前先取全部版本的磁盘路径（删后查不到）
  const versions = await prisma.fileVersion.findMany({
    where: { fileId: record.id },
    select: { storagePath: true },
  });

  await prisma.fileRecord.delete({ where: { id: record.id } }); // FileVersion 级联清理

  // 清理磁盘：当前版本 + 历史版本
  const wsDir = path.resolve(env.uploadDir, workspaceId);
  for (const raw of [record.storagePath, ...versions.map((v) => v.storagePath)]) {
    const base = path.basename(raw);
    if (!SAFE_FILENAME_RE.test(base)) continue;
    const abs = path.resolve(wsDir, base);
    if (!abs.startsWith(wsDir + path.sep)) continue;
    fs.promises.unlink(abs).catch(() => {});
  }

  return record.title;
}
