# SLPM 全功能测试报告与问题记录

> 测试时间：2026-09-04 · 测试方式：四角色 GUI 实测 + Playwright 全量回归
> 测试账号：chen_po@slpm.test（产品/PO）、wang_pm@slpm.test（项目经理/PM）、li_dev@slpm.test（研发/Dev）、zhao_qa@slpm.test（测试/QA），口令 Test1234（仅本地测试库）
> 范围：除「设置中心」「智能分析」外全部页面与按钮（含 ⌘K、快捷键、亮色模式、忘记密码入口等全局功能）

## 一、主流程验证（全部走通 ✅）

产品线创建 → 版本管理（v1.0.0 + Release Notes）→ 项目（工作区）创建 → 成员邀请与角色分配（PO/PM/Dev/QA）→ 项目关联到产品线 → 产品经理创建需求并跨项目指派 → 开发拖拽推进（需求评审→开发实现）→ 任务清单勾选 → 评论 @提及 → QA 提 Bug（测试验证阶段）→ 开发修复回复 → QA 回归关闭 Bug → 通知全链路（指派/提及/站内信）。

## 二、发现并已修复的问题

| # | 严重度 | 模块 | 问题 | 修复 |
|---|--------|------|------|------|
| 1 | P0 严重 | 产品线 | **新建产品线刷新后彻底不可达**：GET /api/products 仅按「工作区成员关系」推导产品列表，漏掉 `ownedProducts`。新产品线（0 关联项目）创建成功后刷新即消失，且 UI 无任何入口可再触达（产品页空态 → 无法关联项目 → 死循环） | product.routes.ts：列表合并 ownedProducts，负责人视作 admin；与 requireProductAccess 授权对齐 |
| 3 | P1 高 | 任务详情页 | 「所属项目」永远显示「我的工作区」：`AISmartDetailPanel` 渲染旧 demo 字段 `task.project`，后端 GET /tasks/:id 也不返回 workspace | 后端 include workspace；前端渲染 `task.workspace?.name` |
| 4 | P1 高 | 工作区上下文 | **刷新后工作区永远回到第一个**：AppContext 同步 effect 在启动时（user 尚未从 /auth/me 恢复）以 `user=null` 先跑一遍，执行 `workspaceStore.clear()` 把持久化选择抹掉 | 增加 prevUserIdRef 区分「真实登出」与「启动未恢复」，仅真实登出时清除 |
| 6 | P1 高 | 日程/任务时间 | **时区漂移**：编辑回显直接对 ISO 字符串 `slice(0,16)`（UTC 时刻），保存再按本地时区解析 → UTC+8 下每次「编辑-保存」时间偏移 8 小时；新增任务默认截止时间同样偏移。涉及 ScheduleManagementPage / EditTaskModal / NewTaskModal | 新增 `lib/datetime.ts` 的 `isoToLocalInput()` 统一转换 |
| 7 | P2 中 | 文件版本历史 | `FileVersionHistory` 用 `versions.length <= 1` 判断空态：仅 1 个归档版本时误显示「当前为首个版本(v2)」并隐藏回滚入口 | 条件改为 `length === 0`，文案修正 |
| 8 | P1 高 | 任务看板布局 | **1280px 视口下右侧详情面板（z-index:2）覆盖工具栏**，「批量/状态/优先级」按钮真实点击被拦截（elementFromPoint 验证） | ≤1280px 断点改 1279px；单列模式行高按内容撑开、右侧面板 z-index:auto |
| 9 | P1 高 | 任务看板布局 | **甘特图时间线盖住看板卡片**：`.board-body` 的 `height:100%` 阻止 flex 收缩，任务多时甘特自然高度侵占看板区域，720p 下卡片不可点（E2E 捕获） | board-body 改 `flex:1 1 0 + min-height:220px`；timeline-slot 限高 38% + 内部滚动 |

## 三、确认的非问题（测试环境伪影）

- 自动化浏览器隐藏页签中 rAF/WAAPI 时钟冻结 → framer-motion 退出动画不完成、DOM 残留。真实前台浏览器不受影响。已用仓库 Playwright（真实 Chromium）建立稳定回归替代。

## 四、记录为演进项的功能缺口

> **2026-09-08 更新**：以下 4 项已在 R1 阶段（执行层补全）全部落地，详见 `CHANGELOG.md`。

| # | 严重度 | 模块 | 缺口 | 状态 |
|---|--------|------|------|------|
| 2 | P2 中 | 需求指派 | 新增任务时无法指定负责人（硬编码当前用户），编辑弹窗负责人只读；改派只能去「产品管理页 → 跨项目需求 → 任务详情」。建议：NewTaskModal 增加成员选择器 + 任务详情页支持改派 | ✅ R1.2 已修复：New/Edit 弹窗成员选择器 + 详情面板直接改派 |
| 5 | P3 低 | 任务详情页 | 详情页向用户展示 cuid 原文，建议改为业务编号（T-0001）或移除 | ✅ R1.3 已修复：全局 T-x 业务编号（发号器 + 回填） |
| 10 | P3 低 | 协作页 | 「发消息」对自己卡片也可点击，提交时提示「不能给自己发送站内信」；建议直接禁用自己的发消息按钮 | ✅ R1.2 已修复：自发消息按钮禁用 |
| 11 | P3 低 | 批量操作 | 批量删除为「归档进回收站」语义，但按钮文案为「删除」，易造成误解；建议文案改为「移入回收站」 | ✅ R1.2 已修复：批量按钮改「回收站」，行为真实软删除 |

## 五、安全扫描遗留 advisory（人工确认，接受为设计内风险）

提交门禁（Mimosa）对以下 3 处报 static advisory（污点链：HTTP 请求输入 → AI fetch sink），经人工确认**不构成可利用路径**，接受为设计内风险：

- `ai.routes.ts` 的 `callChatCompletion` / `callChatCompletionStream`（3 处调用点）：AI 代理功能本身要求 fetch「管理员配置的 baseURL」。既有防线（P7，已在产线运行）：baseURL 仅为 `system_admin` 可写、写入时 `validateAiBaseUrl` 校验协议白名单（http/https）+ 拒绝私网/保留段/localhost、API Key AES-256-GCM 加密存储、上游错误脱敏、30s/60s 超时、AI 接口按用户限流。DNS rebinding 二次校验按原设计留给生产网关。
- 封印扫描产物：scan-2026-09-07T01-45-25-8e5aed68（verdictEffect: none，advisory 注明「需人工确认真实数据流和可利用性」）。
- 本轮实际完成的整改：文件存储路径改用 `basename` 清洗 + 鉴权工作区目录拼接（防穿越）；`parseMentions`/IP 解析弃用 `regex.exec`；演示种子口令环境变量化。

## 五、回归测试

- `e2e/full-sweep.spec.ts`：15 个用例覆盖登录校验/忘记密码、⌘K + N 快捷键、亮色模式持久化、任务编辑/评论/回收站/甘特、日程冲突 + ICS、知识库全 CRUD、产品页签/新建版本/跨项目改派、角色导航差异、站内信、项目总览。**连续两轮 15/15 通过**。
- 原有 `e2e/smoke.spec.ts` 3/3 通过。
- 前后端 `tsc --noEmit` 零错误。
