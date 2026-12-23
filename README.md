<div align="center">

<h1>SLPM · 智能液态项目管理</h1>

<p><b>产品线 → 项目 → 任务三层建模 · 看板 / 甘特 / 工时 / 驾驶舱一体 · AI 与实时协同内置</b></p>

<p>
<img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white">
<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white">
<img alt="Vite" src="https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white">
<img alt="Node.js" src="https://img.shields.io/badge/Node.js-%E2%89%A5%2020-339933?logo=node.js&logoColor=white">
<img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white">
<img alt="Prisma" src="https://img.shields.io/badge/Prisma-5-2D3748?logo=prisma&logoColor=white">
<img alt="License" src="https://img.shields.io/badge/License-ISC-blue">
</p>

<p>
<a href="#快速启动">快速开始</a> ·
<a href="#界面一览">界面一览</a> ·
<a href="#核心能力">核心能力</a> ·
<a href="#技术栈">技术栈</a> ·
<a href="#api-端点">API 文档</a>
</p>

<a href="docs/screenshots/tasks.webp"><img src="docs/screenshots/tasks.webp" alt="SLPM 任务管理：KPI 卡片 + 任务看板 + 项目甘特图 + 智能详情面板" width="100%"></a>

<sub>任务看板 · KPI 概览 · 项目甘特图 · 智能详情面板　——　真实运行截图，数据来自内置演示种子（6 人团队 / 28 个任务 / 3 个版本）</sub>

</div>

SLPM 是一个开箱即用的全栈项目管理系统：前端是高保真的 Liquid Glass 交互界面，后端基于 Node.js + Express + Prisma + PostgreSQL。它把「产品线 → 项目 → 任务」三层建模、看板 / 甘特 / 日历多视图、工时闭环、成本回款、报表中心与领导驾驶舱串成一条完整链路，并内置 RBAC 职能角色、AI 任务建议（流式 SSE）、WebSocket 实时协同等生产能力。仓库自带演示数据种子，clone 下来几分钟就能看到截图里的全部界面。

---

## 核心能力

| 能力 | 说明 |
|------|------|
| **三层建模** | 产品线 → 项目（工作区）→ 任务；跨项目需求池、版本规划与 Release Notes |
| **多维视图** | 看板拖拽改阶段 · 甘特图（关键路径 / 自动跳过周末与节假日）· 燃尽图 · 月/周/日日历 |
| **工时闭环** | 按任务登记 → 月度确认 → 预估偏差分析 → 一键导出 xlsx 月报 |
| **经营视角** | 领导驾驶舱三张盘（经营 / 资源 / 交付）+ 合同额与回款节点进度 |
| **报表中心** | 周报 / 月报自动生成（阶段进展 / 工时 / 里程碑 / 风险 / 回款）· 项目 × 部门 × 人三维工时透视 · 一键导出 xlsx / pdf |
| **AI 增强** | 任务建议流式输出（SSE）、Token 用量计量、AI 效能推演与风险矩阵 |
| **生产级安全** | JWT 会话可吊销 · AES-256-GCM 加密存 Key · 接口限流 · 审计日志 · IDOR 防护 |

---

## 界面一览

> 全部截图取自真实运行的系统。按下文 [快速启动](#快速启动) 灌入演示数据并用演示账号登录，即可复现同样的界面。

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/overview.webp"><img src="docs/screenshots/overview.webp" alt="项目总览" width="100%"></a>
      <p><b>项目总览</b><br>28 个任务完成 71%，里程碑进度、团队负荷、潜在阻塞点与截止日预警一屏聚合。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/product.webp"><img src="docs/screenshots/product.webp" alt="产品管理" width="100%"></a>
      <p><b>产品管理</b><br>一条产品线聚合 28 条需求，按 v1.0 / v1.5 / v2.0 版本与四阶段状态筛选。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/analytics.webp"><img src="docs/screenshots/analytics.webp" alt="智能分析" width="100%"></a>
      <p><b>智能分析</b><br>交付漏斗（需求评审 75% → 测试验证 43%）、任务吞吐、成员效能矩阵与风险扫描。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/schedule.webp"><img src="docs/screenshots/schedule.webp" alt="日程管理" width="100%"></a>
      <p><b>日程管理</b><br>月 / 周 / 日三视图，迭代回顾、每日站会、发布评审一目了然，支持冲突预警与 ICS 导出。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/collaboration.webp"><img src="docs/screenshots/collaboration.webp" alt="团队协作" width="100%"></a>
      <p><b>团队协作</b><br>成员矩阵展示在办 / 已完成任务数与角色徽章，配合在线状态与一键指派。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/knowledge.webp"><img src="docs/screenshots/knowledge.webp" alt="知识库" width="100%"></a>
      <p><b>知识库</b><br>分类目录 + Markdown 正文，支持置顶、阅读量统计、收藏与回收站恢复。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/settings.webp"><img src="docs/screenshots/settings.webp" alt="设置中心" width="100%"></a>
      <p><b>设置中心</b><br>深色 / 亮色双模式、3 套主题色、玻璃模糊强度与字体缩放，偏好随账号持久化。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/login.webp"><img src="docs/screenshots/login.webp" alt="登录页" width="100%"></a>
      <p><b>登录与安全</b><br>液态玻璃登录卡片，注册 / 登录 / 忘记密码一体；JWT 会话可随时吊销。</p>
    </td>
  </tr>
</table>

### 亮色主题

> 在设置中心切到「亮色 · 晨雾液态玻璃」，全站即时换肤——强调色、玻璃模糊强度独立可调，偏好随账号持久化，无需刷新。

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/light-tasks.webp"><img src="docs/screenshots/light-tasks.webp" alt="任务管理（亮色）" width="100%"></a>
      <p><b>任务管理 · 亮色</b><br>同一张看板换上浅色底，四张 KPI 卡、分组任务与右侧智能详情面板的层次依然清晰。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/light-overview.webp"><img src="docs/screenshots/light-overview.webp" alt="项目总览（亮色）" width="100%"></a>
      <p><b>项目总览 · 亮色</b><br>浅色下的数据看板：71% 总进度、阶段完成率、成员负荷条与截止日预警对比依旧分明。</p>
    </td>
  </tr>
</table>

---

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 | React 19 · TypeScript · Vite 6 · Tailwind CSS v4 · Framer Motion |
| 前端数据 | TanStack Query + axios · socket.io-client |
| 前端路由 | React Router v6 |
| 后端 | Node.js · Express · TypeScript · socket.io |
| ORM | Prisma 5 · PostgreSQL 16（27 个迁移） |
| 认证 | 邮箱密码 + bcrypt + JWT · 忘记密码（一次性重置 token）· 会话可吊销（tokenVersion） |
| AI | OpenAI 兼容 chat/completions（流式 SSE） |
| 文件存储 | multer 本地磁盘 · workspace 隔离 · 头像上传 |
| 实时推送 | socket.io（JWT 认证 + workspace 房间 + 在线状态） |
| 测试 | Playwright E2E 冒烟（3 用例） |

---

## 功能矩阵

<details>
<summary><b>完整功能演进（P0 → R3.3，点击展开）</b></summary>

### 第一期：地基 + 核心闭环
- 用户注册/登录（邮箱密码 + JWT）· 登录态持久化
- 路由守卫 + URL 持久化（React Router）
- 任务 CRUD · 真实持久化（刷新不丢）
- 日程 CRUD · 任意月份导航 · 月/周/日三视图
- 主题三件套持久化（accentColor / glassBlur / enableConfetti）

### 第二期：P0 → P1-6
| 期数 | 内容 |
|------|------|
| P0 | 设置持久化 · 总览/分析页真实数据聚合 · 演示数据标注 |
| P1-1 | 任务评论 + 活动流 · @提及解析 · 级联删除 |
| P1-2 | 多工作区 + RBAC（管理员/成员） · 工作区隔离 |
| P1-3 | 真实文件上传（multer + 本地磁盘） · 下载鉴权 |
| P1-4 | 真实 AI · system_admin 全局配置 · OpenAI 代理 |
| P1-5 | 文件预览（图片/PDF） · AI 流式 SSE · Token 统计 |
| P1-6 | 甘特图（数据驱动） · 任务依赖（父子/阻塞） · WebSocket 实时推送 · 文件版本历史 |
| P2-1 | 职能角色（PM/Dev/QA） · 角色化导航与着陆页 · 默认任务筛选 |
| P2-2 | 角色只读行为 · PM 截止日预警 + 成员负荷真实化 |
| P3 | 产品线（Product→Workspace→Task 三层） · 产品版本管理 · 产品经理跨项目需求/人力视图 · PO 角色 |
| P4-1 | 演示残留清理（假数据全部真实化） · 超级管理员初始化 · 演示数据种子 · 成员站内信 · 跨模块搜索+⌘K · 真实头像上传 |
| P4-2 | 看板拖拽改阶段 · 任务预估工时 + 进度燃尽图 · 日程冲突预警 · 通知偏好 · 产品路线图/需求池/跨项目指派/Release Notes · 忘记密码 · 在线状态绿点 · Playwright E2E |
| P5-1 | 安全与健壮性增强：限流/上传校验/错误边界/分页/共享枚举 |
| P6 | 标签库（CRUD+颜色+筛选）· 任务清单 Checklist（完成度汇总）· 审计日志（系统级操作记录）· 任务批量操作 · 任务详情独立路由 · 评论编辑删除 · 筛选 URL 持久化 · 通知排序+类型筛选 · 日程导出 ICS · 知识库 Markdown 渲染 · 文件视图切换 · 看板 WIP 限制 · 统一头像组件 |
| P8 | 安全加固（头像XSS/Helmet/审计IDOR/WS鉴权/AI限流/JWT算法钉/fail-fast 启动）· 全局命令面板 ⌘K · 键盘快捷键（N/Esc/?/）· UI 基础设施（ConfirmDialog/Toast多变体/Skeleton/EmptyState/LiquidModal焦点陷阱/GlassCard键盘可达）· 交互修复（Hooks崩溃/看板测试验证阶段/删除二次确认/通知数字徽章+抖动/操作高亮/密码可见性+强度）· 视觉打磨（StatusBadge枚举判色/燃尽图拉伸/Q2动态/暗色控件/range滑块）|
| P9 | 深度安全加固（工作区→产品线提权/依赖跨区IDOR/指派校验/销毁鉴权/审计覆盖/AI错误脱敏/WS presence隔离/文件nosniff+事务）· 会话可吊销（tokenVersion，重置密码即失效）+ 重置 token 一次性 · 三态体验全面接入（Skeleton/EmptyState/QueryError 铺满 9 页）· ConfirmDialog 全站迁移（清零原生 confirm）· 交互诚实化（分享/搜索死按钮/TOC跳转/创建菜单直达/批量指派）· 表单校验 + 设置未接入项标记 |
| R1 | 执行层补全：工时闭环（登记/锁定/月度确认/统计/导出）· 任务业务编号 T-x · 指派体验（新建/编辑可选负责人、详情改派）· 甘特关键路径 + 拖拽调期 |
| R2 | 组织与项目治理：任务关注 · 文件/知识库回收站 · 工作日历（甘特跳过节假日 + 批量导入）· 部门架构（树/主管/多部门归属）· 项目生命周期 11 阶段状态机（关闭态只读）· 项目档案（客户/合同/预算/计划起止）· 工时三级可见性 + 审计项目筛选 |
| R3.1 | **领导驾驶舱（Executive Dashboard）**：新角色 `executive`（system_admin 组织架构授予/撤销 + 审计）· `/executive` 三张盘（经营：项目阶段漏斗 / 资源：部门工时 + 成员 Top10 / 交付：项目健康度 + 逾期 Top10）· 实时聚合 + 统计时点标注 · 侧边栏/⌘K 入口 · executive 默认着陆 · 非高管 403 友好降级。顺带修复：演示种子死代码、关联产品线缓存失效缺失、工作区切换缓存缺失、减弱动效开关、prisma seed 死配置 |
| R3.2 | **成本与回款（轻量财务）**：项目合同额 + 回款节点（到账登记/撤销、paid/overdue/pending 三态、进度条、到期站内信提醒 3 天去重）· 部门成本单价（元/工时）→ 项目人力成本合计/按月曲线/成员成本表（PM/Admin）· 驾驶舱经营盘补合同总额/回款进度、交付盘补全局与项目级人力成本 |
| R3.3 | **报表中心**：周报 / 月报自动生成（阶段进展 / 任务与工时汇总 / 里程碑达成 / 风险逾期 / 回款与人力成本）· 「项目 × 部门 × 人」三维工时透视表（主属部门归集，一人一行合计可加总）· 一键导出 xlsx（exceljs 多 sheet）/ pdf（pdfkit + 系统中文字体）· 权限：高管/超管全局、项目 PM/Admin 本项目 · 侧边栏/⌘K 入口 · 导出写审计。顺带修复：透视表多列布局压扁固定列 |

</details>

---

## 快速启动

### 前提

- Node.js ≥ 20 · PostgreSQL 16（运行中）
- 创建数据库 `slpm`

### 后端

```bash
cd slpm-server
cp .env.example .env          # 编辑 .env 填入数据库密码 + AI_ENCRYPTION_KEY
npm install
npx prisma migrate deploy
npm run seed:projects         # 可选：灌入截图中的演示数据（6 人团队 / 28 任务 / 3 版本）
npm run dev                   # → http://localhost:8080
```

### 前端

```bash
cd slpm-src
cp .env.example .env          # VITE_API_BASE_URL=/api（开发走 vite proxy）
npm install
npm run dev                   # → http://localhost:3000
```

浏览器打开 `http://localhost:3000`，用下面的演示账号登录，即可看到 [界面一览](#界面一览) 中的全部页面。

### 演示账号

| 账号 | 姓名 · 角色 | 密码 |
|------|-------------|------|
| `zhangsan@slpm.local` | 张三 · 产品负责人 / 系统管理员 | `demo1234` |
| `lisi@slpm.local` | 李四 · 前端工程师 | `demo1234` |
| `wangwu@slpm.local` | 王五 · 后端工程师 | `demo1234` |
| `zhaoliu@slpm.local` | 赵六 · UI/UX 设计师 | `demo1234` |
| `sunqi@slpm.local` | 孙七 · 测试工程师 | `demo1234` |
| `zhouba@slpm.local` | 周八 · DevOps 工程师 | `demo1234` |
| `demo@slpm.local` | 演示账号 | `demo1234` |

> 演示数据由 `npm run seed:projects` 生成，统一口令可用环境变量 `DEMO_PASSWORD` 覆盖。**生产环境请勿保留演示账号。**

#### 局域网访问（团队演示）

前后端开发服务均监听 `0.0.0.0`。启动后按提示放行 Windows 防火墙（或手动放行 Node.js 3000/8080 端口），局域网同事即可通过 `http://<你的IP>:3000` 访问（后端启动日志会打印局域网地址）。页面用局域网 IP 打开时，WebSocket 自动连到同一主机的 8080，无需额外配置；跨主机直连后端受 CORS 白名单约束——开发模式放行私网 IP 来源，生产环境严格限定 `CLIENT_ORIGIN`（支持逗号分隔多来源）。

> **超级管理员自动初始化**：后端启动时若不存在 system_admin 会自动创建（默认 `admin@slpm.local` + 随机密码打印在控制台；可在 `.env` 预设 `INITIAL_ADMIN_EMAIL/INITIAL_ADMIN_PASSWORD`）。
>
> **首个注册用户**自动成为系统管理员，并自动获得「演示项目」教程数据（四阶段示例任务/里程碑/日程/知识库文章/欢迎通知）。存量库补演示数据：`cd slpm-server && npm run seed:demo`。

### E2E 测试（可选）

```bash
cd 项目根目录
npm install                 # 首次
npx playwright install chromium   # 首次：下载浏览器
npm run test:e2e            # 3 个冒烟用例（需前后端已启动）
```

---

## 项目结构

```
slpm/
├── docs/screenshots/       # README 界面截图（WebP）
├── slpm-src/               # 前端 SPA
│   ├── src/
│   │   ├── components/     # 布局 · 看板 · 甘特图 · 弹窗 · UI 组件
│   │   ├── context/        # Auth · App 全局状态
│   │   ├── lib/            # api · queries · socket · aggregations · roleConfig · seed
│   │   ├── pages/          # 10 页面路由（任务/总览/日程/文件/协作/AI/知识库/设置/产品管理/重置密码）
│   │   └── types/          # TypeScript 类型定义
│   ├── vite.config.ts
│   └── package.json
├── slpm-server/            # 后端 API
│   ├── src/
│   │   ├── config/         # 环境变量
│   │   ├── middleware/     # auth · workspace · product · admin · error
│   │   ├── routes/         # auth · task · schedule · file · ai · workspace ·
│   │   │                   # notification · settings · article · product ·
│   │   │                   # product-version · product-dashboard
│   │   └── lib/            # prisma · jwt · crypto · notify · ws · seed
│   ├── prisma/
│   │   ├── schema.prisma   # 数据模型
│   │   ├── migrations/     # 27 个迁移
│   │   └── db_scripts/
│   └── package.json
├── e2e/                    # Playwright 冒烟测试
├── playwright.config.ts
├── 全栈项目启动指南.md
└── README.md
```


## API 端点

| 方法 | 路径 | 鉴权 | 说明 |
|------|------|------|------|
| POST | `/api/auth/register` | 否 | 注册（首个用户自动 system_admin + 演示项目种子） |
| POST | `/api/auth/login` | 否 | 登录 |
| GET | `/api/auth/me` | JWT | 取当前用户 |
| PATCH | `/api/auth/me` | JWT | 更新资料（名称/职位） |
| POST | `/api/auth/avatar` | JWT | 上传头像（2MB，PNG/JPEG/WebP/GIF） |
| GET | `/api/auth/avatar/:file` | 否 | 头像静态访问（防路径穿越） |
| POST | `/api/auth/forgot-password` | 否 | 忘记密码（15 分钟重置 token，防枚举） |
| POST | `/api/auth/reset-password` | 否 | 重置密码 |
| GET | `/api/workspaces` | JWT | 工作区列表（含 role 与产品线归属） |
| POST | `/api/workspaces` | JWT | 新建工作区（可指定产品线） |
| GET | `/api/workspaces/:id/members` | JWT+WS | 工作区成员 |
| POST | `/api/workspaces/:id/members` | JWT+WS+admin | 邀请成员 |
| PATCH | `/api/workspaces/:id/members/:userId` | JWT+WS+admin | 改角色（admin/pm/dev/qa/po） |
| DELETE | `/api/workspaces/:id/members/:userId` | JWT+WS+admin | 移除成员 |
| GET | `/api/workspaces/:id/online` | JWT+WS | 在线成员 userId 列表 |
| GET | `/api/tasks` | JWT+WS | 任务列表（status/phase/assignedToMe/withDeps 筛选） |
| POST | `/api/tasks` | JWT+WS | 新建任务（含版本/预估工时） |
| PATCH | `/api/tasks/:id` | JWT+WS | 编辑任务 |
| PATCH | `/api/tasks/:id/complete` | JWT+WS | 完成任务 |
| DELETE | `/api/tasks/:id` | JWT+WS | 删除任务 |
| GET | `/api/tasks/:taskId/comments` | JWT+WS | 评论列表 |
| POST | `/api/tasks/:taskId/comments` | JWT+WS | 发表评论（@姓名 解析 + 通知） |
| GET | `/api/tasks/:taskId/activity` | JWT+WS | 活动流 |
| GET | `/api/schedules?month=YYYY-MM` | JWT+WS | 日程列表 |
| POST | `/api/schedules` | JWT+WS | 新建日程（响应含冲突预警） |
| PUT | `/api/schedules/:id` | JWT+WS | 编辑日程（响应含冲突预警） |
| DELETE | `/api/schedules/:id` | JWT+WS | 删除日程 |
| GET | `/api/files` | JWT+WS | 文件列表 |
| POST | `/api/files` | JWT+WS | 上传文件（20MB，同名自动归档版本） |
| GET | `/api/files/:id/download` | JWT+WS | 下载文件 |
| GET | `/api/files/:id/preview` | JWT+WS | 内联预览（图片/PDF） |
| PATCH | `/api/files/:id` | JWT+WS | 重命名 |
| GET | `/api/files/:id/versions` | JWT+WS | 版本历史 |
| POST | `/api/files/:id/restore/:versionId` | JWT+WS | 恢复版本 |
| DELETE | `/api/files/:id` | JWT+WS | 删除文件（DB + 磁盘） |
| GET | `/api/ai/config` | JWT+admin | AI 配置（Key 掩码） |
| PUT | `/api/ai/config` | JWT+admin | 更新 AI 配置（AES-256-GCM 加密） |
| POST | `/api/ai/test` | JWT+admin | AI 连通性测试 |
| POST | `/api/ai/suggest` | JWT+WS | 任务建议 |
| POST | `/api/ai/suggest/stream` | JWT+WS | 流式任务建议（SSE） |
| GET | `/api/ai/usage` | JWT+admin | Token 用量统计（近 30 天） |
| GET | `/api/settings` | JWT | 取设置（主题 + 通知偏好） |
| PUT | `/api/settings` | JWT | 更新设置 |
| GET | `/api/notifications` | JWT | 通知列表（最近 50 条） |
| GET | `/api/notifications/unread-count` | JWT | 未读数 |
| PATCH | `/api/notifications/:id/read` | JWT | 已读 |
| POST | `/api/notifications/read-all` | JWT | 全部已读 |
| DELETE | `/api/notifications/read` | JWT | 清除已读 |
| POST | `/api/notifications/send` | JWT+WS | 成员站内信（WebSocket 推送） |
| GET | `/api/products` | JWT | 产品线列表（含计数与最高角色） |
| POST | `/api/products` | JWT+admin | 新建产品线 |
| GET | `/api/products/:id` | JWT+PROD | 产品详情（含关联项目） |
| PATCH | `/api/products/:id` | JWT+PROD+po/admin | 更新产品 |
| POST | `/api/products/:id/workspaces` | JWT+PROD+po/admin | 关联项目到产品线 |
| DELETE | `/api/products/:id/workspaces/:wsId` | JWT+PROD+po/admin | 取消关联 |
| GET | `/api/products/:id/versions` | JWT+PROD | 版本列表（含 Release Notes） |
| POST | `/api/products/:id/versions` | JWT+PROD+po/admin | 创建版本 |
| PATCH | `/api/products/:id/versions/:vid` | JWT+PROD+po/admin | 更新版本 |
| DELETE | `/api/products/:id/versions/:vid` | JWT+PROD+po/admin | 删除版本 |
| GET | `/api/products/:id/tasks` | JWT+PROD | 跨项目任务（项目/版本/状态/阶段筛选） |
| GET | `/api/products/:id/members` | JWT+PROD | 跨项目成员负荷 |
| GET | `/api/products/:id/stats` | JWT+PROD | 跨项目 KPI（按项目/版本分列） |
| PATCH | `/api/products/:id/tasks/:taskId` | JWT+PROD | 产品级任务更新（跨项目指派/版本/状态） |
| GET | `/api/tasks/:id` | JWT+WS | 单个任务详情（含依赖关系，P6-E1） |
| POST | `/api/tasks/batch` | JWT+WS | 批量操作（改状态/优先级/指派/阶段/删除，P6-D） |
| GET | `/api/tasks/:taskId/checklist` | JWT+WS | 任务清单子项（P6-B） |
| POST | `/api/tasks/:taskId/checklist` | JWT+WS | 添加清单项 |
| PATCH | `/api/tasks/:taskId/checklist/:itemId` | JWT+WS | 更新清单项（内容/完成/排序） |
| DELETE | `/api/tasks/:taskId/checklist/:itemId` | JWT+WS | 删除清单项 |
| PATCH | `/api/tasks/:taskId/comments/:commentId` | JWT+WS | 编辑评论（仅作者，P6-E2） |
| DELETE | `/api/tasks/:taskId/comments/:commentId` | JWT+WS | 删除评论（作者或 admin/pm） |
| GET | `/api/tags` | JWT+WS | 工作区标签库（P6-A） |
| POST | `/api/tags` | JWT+WS | 新建标签（名称+颜色） |
| PATCH | `/api/tags/:id` | JWT+WS | 重命名/改色（级联更新任务 tags） |
| DELETE | `/api/tags/:id` | JWT+WS | 删除标签（级联移除任务 tags） |
| GET | `/api/audit?scope=global\|workspace` | JWT | 审计日志（全局仅 system_admin，工作区需 admin/pm，P6-C） |
| GET | `/api/timelogs?taskId=` | JWT+WS | 任务工时列表（R1.1） |
| POST | `/api/timelogs` | JWT+WS | 登记工时（日粒度，PM/Admin 可代登记） |
| PATCH | `/api/timelogs/:id` | JWT+WS | 修改工时（本人或 PM/Admin，已确认不可改） |
| DELETE | `/api/timelogs/:id` | JWT+WS | 删除工时（同上） |
| POST | `/api/timelogs/approve` | JWT+WS | 月度确认/驳回（PM/Admin） |
| GET | `/api/timelogs/summary?month=` | JWT+WS | 月度工时汇总 |
| GET | `/api/timelogs/export?month=` | JWT+WS | 导出工时月报 xlsx |
| POST | `/api/tasks/:id/watch` | JWT+WS | 关注任务（幂等，R2.0） |
| DELETE | `/api/tasks/:id/watch` | JWT+WS | 取消关注（R2.0） |
| GET | `/api/files?trash=true` | JWT+WS | 文件回收站列表（R2.0） |
| POST | `/api/files/:id/restore` | JWT+WS | 从回收站恢复文件（R2.0） |
| DELETE | `/api/files/:id/purge` | JWT+WS | 彻底删除文件（admin/pm，R2.0） |
| GET | `/api/articles?trash=true` | JWT+WS | 知识库回收站列表（R2.0） |
| POST | `/api/articles/:id/restore` | JWT+WS | 从回收站恢复文章（R2.0） |
| DELETE | `/api/articles/:id/purge` | JWT+WS | 彻底删除文章（admin/pm，R2.0） |
| GET | `/api/holidays` | JWT+WS | 节假日列表（全局+当前工作区，R2.0） |
| POST | `/api/holidays` | JWT+WS | 新增/覆盖节假日（工作区 admin/pm；全局仅 system_admin） |
| DELETE | `/api/holidays/:id` | JWT+WS | 删除节假日（行归属判权） |
| POST | `/api/holidays/bulk` | JWT+WS | 批量导入节假日（≤100 条/次，同日期覆盖） |
| GET | `/api/departments` | JWT | 在职部门列表（全员可读，前端组树，R2.1） |
| POST | `/api/departments` | JWT | 新建部门（system_admin，R2.1） |
| PATCH | `/api/departments/:id` | JWT | 编辑部门（改名/移动/换主管/调整成员，system_admin） |
| DELETE | `/api/departments/:id` | JWT | 归档部门（软删除，归属保留，system_admin） |
| GET | `/api/users` | JWT | 用户目录（仅 system_admin，组织架构分配成员用） |
| PATCH | `/api/workspaces/:id/stage` | JWT+WS | 项目生命周期阶段流转（PM/Admin；关闭态只读，R2.2） |
| PATCH | `/api/workspaces/:id/profile` | JWT+WS | 项目档案维护（客户/合同/预算/计划起止，PM/Admin，R2.3） |

> JWT = Bearer token · WS = X-Workspace-Id header · PROD = 产品级访问（用户至少是产品下任一项目成员） · admin = 系统管理员 · po/admin = 产品负责人或产品下任一项目 po/admin


## 数据库 Schema

```
User ────────── 用户（邮箱/密码/角色 system_admin|成员/头像 avatar）
  ├─ UserSettings    主题偏好 + 通知偏好（mention/assign/deadline）
  ├─ WorkspaceMember 工作区成员关系（admin|pm|dev|qa|po）
  ├─ ownedProducts   创建的产品线（产品负责人）
  ├─ Task            创建/被指派的任务
  ├─ ScheduleEvent   日程
  ├─ TaskComment     评论
  ├─ TaskActivity    活动记录
  ├─ FileRecord      上传的文件
  ├─ Notification    站内通知
  └─ AiUsageRecord   Token 用量

Workspace ──── 工作区（名称/slug，可选归属产品线）
  ├─ WorkspaceMember  成员
  ├─ Task             任务（含 parentId / milestone / startDate / productVersionId / estimatedHours）
  ├─ TaskDependency   阻塞依赖
  ├─ TaskChecklistItem 任务清单子项（P6-B）
  ├─ ScheduleEvent    日程
  ├─ FileRecord       文件（含 currentVersion + FileVersion）
  └─ Tag              工作区标签库（P6-A：name + color）

AuditLog ────── 审计日志（P6-C：actorId + action + target + ip + metadata，系统级操作可空 workspaceId）

Product ──── 产品线（P3：多项目同属一条产品线）
  ├─ ownerId          产品负责人（自动拥有产品级管理权）
  ├─ Workspace[]      关联的项目（工作区）
  └─ ProductVersion[] 版本（planning→in_progress→released→archived + releaseNotes 发布说明）

SystemConfig ── 全局单例（AI baseURL/加密Key/model/temperature）
```


## 架构决策

| 决策 | 方案 |
|------|------|
| 工作区隔离 | `X-Workspace-Id` HTTP header（不进 JWT，切换无需重登录） |
| RBAC | WorkspaceMember.role = admin\|pm\|dev\|qa\|po；全局 system_admin 管理 AI 配置 |
| 产品层级 | Product（产品线）→ Workspace（项目）→ Task；产品级视图按"产品负责人/任一项目 po-admin"授权 |
| API 密钥安全 | AES-256-GCM 加密存储，前端只返回掩码 `••••abcd` |
| 文件存储 | multer diskStorage → `uploads/<workspaceId>/<uuid>.<ext>`，可平滑迁移 S3 |
| 实时推送 | socket.io · JWT 握手认证 · workspace 房间 · 通知创建即推送 · 在线状态 presence 广播 |
| AI 代理 | 前端 → 后端 `/api/ai/*` → 外部 LLM，支持流式 SSE |
| 看板交互 | HTML5 drag & drop 拖拽改阶段（无第三方库） |
| 通知过滤 | notify.ts 按收件人 UserSettings 偏好过滤（@提及/指派/截止） |
| 初始化 | 启动时 ensureSystemAdmin（.env 配置或随机密码打印）；首用户注册自动播种演示项目 |


## 环境变量

### 后端（slpm-server/.env）

```
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/slpm?schema=public"
JWT_SECRET="change-me-to-a-long-random-string"
JWT_EXPIRES_IN="7d"
PORT=8080
NODE_ENV=development
CLIENT_ORIGIN="http://localhost:3000"
AI_ENCRYPTION_KEY="change-me-to-another-random-string"
UPLOAD_DIR=uploads                    # 文件存储根目录（可选）
INITIAL_ADMIN_EMAIL=admin@slpm.local  # 超级管理员初始化（可选，未配置则随机密码打印到控制台）
INITIAL_ADMIN_PASSWORD=your-password  # 同上（可选）
```

### 前端（slpm-src/.env）

```
VITE_API_BASE_URL=/api        # 开发走 vite proxy；生产可指向后端域名
VITE_WS_URL=                  # WebSocket 地址（可选；开发直连 :8080，生产同源）
```


## 常用命令

### 后端

```bash
npm run dev               # 开发模式（tsx watch 热重载）
npm run build             # 编译到 dist/
npx prisma studio         # 可视化数据库
npx prisma migrate dev    # 改 schema 后生成迁移
npx prisma migrate deploy # 应用未执行的迁移（部署用）
npm run seed:demo         # 手动播种演示数据（demo@slpm.local / demo1234）
```

### 前端

```bash
npm run dev               # 开发模式（:3000）
npm run build             # 生产构建
```

### E2E（项目根目录）

```bash
npm run test:e2e          # Playwright 冒烟测试（需前后端已启动）
npm run test:e2e:headed   # 有头模式（可视化调试）
```

---

## 鸣谢

本项目的前端设计系统与交互原型衍生自以下两个优秀的开源项目，在此致以诚挚感谢：

- [cuberfry68-coder/slpm](https://github.com/cuberfry68-coder/slpm) — 原始 SLPM 设计灵感与概念原型
- [lllll081926i/wxbuddy](https://github.com/lllll081926i/wxbuddy) — Liquid Glass 高保真交互原型

SLPM 在这些基础上实现了完整的后端数据持久化、多工作区租户隔离、RBAC 权限、真实 AI 集成、WebSocket 实时推送和项目管理核心功能。
