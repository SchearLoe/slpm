import express from 'express';
import http from 'node:http';
import os from 'node:os';
import { Server as SocketServer } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import authRoutes from './routes/auth.routes.js';
import taskRoutes from './routes/task.routes.js';
import scheduleRoutes from './routes/schedule.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import workspaceRoutes from './routes/workspace.routes.js';
import articleRoutes from './routes/article.routes.js';
import fileRoutes from './routes/file.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import aiRoutes from './routes/ai.routes.js';
import productRoutes from './routes/product.routes.js';
import productVersionRoutes from './routes/product-version.routes.js';
import productDashboardRoutes from './routes/product-dashboard.routes.js';
import tagRoutes from './routes/tag.routes.js';
import auditRoutes from './routes/audit.routes.js';
import timeLogRoutes from './routes/timelog.routes.js';
import holidayRoutes from './routes/holiday.routes.js';
import departmentRoutes from './routes/department.routes.js';
import usersRoutes from './routes/users.routes.js';
import executiveRoutes from './routes/executive.routes.js';
import contractRoutes from './routes/contract.routes.js';
import reportRoutes from './routes/report.routes.js';
import portalRoutes, { portalPublicRoutes } from './routes/portal.routes.js';
import { setupSocket } from './lib/ws.js';
import { ensureSystemAdmin } from './lib/seed.js';
import { errorHandler, notFound } from './middleware/error.js';
import { apiLimiter } from './middleware/rateLimit.js';

const app = express();

// 局域网访问支持：判定来源是否放行。
//  - 生产：仅 CLIENT_ORIGIN 列表（逗号分隔，严格精确匹配）；
//  - 开发：额外放行 localhost 与私网 IP 来源（如 http://192.168.x.x:3000），
//    便于团队局域网演示。REST 走 vite 同源代理本不受 CORS 约束，
//    此处主要服务浏览器直连后端的 WebSocket 握手。
function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // curl / 同源 / 服务间调用无 Origin
  if (env.clientOrigins.includes(origin)) return true;
  if (env.nodeEnv !== 'production') {
    try {
      const { hostname } = new URL(origin);
      if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '::1' || hostname === '[::1]') {
        return true;
      }
      const m = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
      if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])];
        const isPrivate =
          a === 10 ||
          a === 127 ||
          a === 0 ||
          (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && b === 168) ||
          (a === 169 && b === 254);
        if (isPrivate) return true;
      }
    } catch {
      return false; // 非法 origin 一律拒绝
    }
  }
  return false;
}

// P7 安全修复：trust proxy 配置（部署在 nginx/CDN/负载均衡后必须开启，
// 否则 req.ip 永远是反代 IP，导致 express-rate-limit 全站共享配额失效、审计 IP 失真）
if (env.trustProxy) {
  app.set('trust proxy', 1);
}

// P1-3：启动时确保上传根目录存在
fs.mkdirSync(env.uploadDir, { recursive: true });

// ---- 中间件 ----
app.use(
  cors({
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin)),
    credentials: true,
  }),
);
// P8 安全修复（M2）：安全响应头。API 服务器不返回 HTML，使用聚焦配置：
//  - nosniff：防 MIME 嗅探（直接缓解 H1 头像 XSS 的浏览器侧风险）
//  - X-Frame-Options DENY：防点击劫持
//  - 隐藏 X-Powered-By
//  - 关闭 CSP（API 无需；前端 SPA 由 nginx 单独下发 CSP）
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' }, // 头像/文件需跨域被前端 <img> 加载
  }),
);
// P7 安全修复：限制请求体大小，防超大 JSON DoS
app.use(express.json({ limit: '2mb' }));
// P5-1：通用 API 速率限制（认证类路由在各自 router 内加更严格限制）
app.use('/api/', apiLimiter);

// 健康检查（无需认证，供前端探活/容器健康检查）
// P5-2：探活数据库连接（真实 liveness，而非仅进程存活）
app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, service: 'slpm-server', db: 'ok', time: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, service: 'slpm-server', db: 'unavailable', time: new Date().toISOString() });
  }
});

// ---- 路由 ----
app.use('/api/auth', authRoutes);
app.use('/api/workspaces', workspaceRoutes);
// R3.2：合同额 / 回款节点 / 人力成本（挂载在 workspaceRoutes 之后，路径不冲突）
app.use('/api/workspaces', contractRoutes);
// R3.4：客户门户（管理端分享链接/验收单/交付物可见性 + 客户端 token 寻址免登录）
app.use('/api/workspaces', portalRoutes);
app.use('/api/portal', portalPublicRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/schedules', scheduleRoutes);
app.use('/api/articles', articleRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/settings', settingsRoutes);
// P1-4：通知按收件人维度，不走 requireWorkspace
app.use('/api/notifications', notificationRoutes);
app.use('/api/ai', aiRoutes);
// P3：产品线 / 版本 / 跨工作区聚合
app.use('/api/products', productRoutes);
app.use('/api/products', productVersionRoutes);
app.use('/api/products', productDashboardRoutes);
// P6-A：工作区标签库
app.use('/api/tags', tagRoutes);
// R1.1：工时记录与统计
app.use('/api/timelogs', timeLogRoutes);
// R2.0：工作日历（节假日）
app.use('/api/holidays', holidayRoutes);
// R2.1：组织架构（部门）+ 用户目录
app.use('/api/departments', departmentRoutes);
app.use('/api/users', usersRoutes);
// R3.1：领导驾驶舱（executive/system_admin 只读聚合）
app.use('/api/executive', executiveRoutes);
// R3.3：报表中心（周报/月报/三维工时透视 + xlsx/pdf 导出）
app.use('/api/reports', reportRoutes);
// P6-C：审计日志（登录/成员变更/角色变更等）
app.use('/api/audit', auditRoutes);

// ---- 错误兜底 ----
app.use(notFound);
app.use(errorHandler);

// P1-6：Socket.IO 实时推送（需 http.Server，不能直接用 app.listen）
const server = http.createServer(app);
const io = new SocketServer(server, {
  cors: { origin: (origin, cb) => cb(null, isAllowedOrigin(origin)), credentials: true },
});
setupSocket(io);

// P4-1：启动引导（超级管理员初始化）→ 监听端口
// P8 安全修复（H2）：ensureSystemAdmin 失败不再静默吞掉。
//  原实现 try/catch 后继续启动，会导致"无管理员启动" → 首位注册者静默获得 system_admin（提权后门）。
//  现改为：失败即拒绝启动（fail-fast），确保数据库就绪且管理员存在后才对外提供服务。
async function bootstrap() {
  try {
    await ensureSystemAdmin();
  } catch (e) {
    console.error('❌ 超级管理员初始化失败，拒绝启动（fail-fast）:', e instanceof Error ? e.message : e);
    console.error('   请检查 DATABASE_URL / 数据库连接是否就绪后重试。');
    process.exit(1);
  }
  server.listen(env.port, () => {
    console.log(`🟢 slpm-server 运行中: http://localhost:${env.port}`);
    // 局域网访问提示：枚举非内部 IPv4 网卡地址
    const lanAddrs = Object.values(os.networkInterfaces())
      .flat()
      .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
      .map((i) => `http://${i.address}:${env.port}`);
    if (lanAddrs.length > 0) {
      console.log(`   局域网: ${lanAddrs.join('  ')}`);
    }
    console.log(`   环境: ${env.nodeEnv} · 前端: ${env.clientOrigin} · WebSocket ✓ · Helmet ✓`);
  });
}

// P5-2：优雅关闭（SIGTERM/SIGINT → 停止接受新连接 → 等 in-flight 完成 → 断开 Prisma）
function gracefulShutdown(signal: string) {
  console.log(`\n📤 收到 ${signal}，正在优雅关闭…`);
  server.close(async () => {
    console.log('   HTTP 服务已停止');
    try {
      await prisma.$disconnect();
      console.log('   数据库连接已断开');
    } catch {
      console.error('   数据库断开失败（忽略）');
    }
    process.exit(0);
  });
  // 5 秒后强制退出（防卡死）
  setTimeout(() => {
    console.error('⚠️ 5 秒内未能完成优雅关闭，强制退出');
    process.exit(1);
  }, 5000);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('⚠️ 未处理的 Promise rejection:', reason);
});

bootstrap();
